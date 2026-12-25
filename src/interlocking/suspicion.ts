// Cross-checks on occupancy (milestone 5, T4; decision 0023): a section is believed clear only
// when its clearing is explained. Each check is a function of its own, named for what it checks,
// over the area's state, so a mutation in milestone 7 breaks one rule at a time. All of it is pure,
// like the fold (decision 0009): the actor hands it the trains' last reports, which it keeps per
// run, and persists the suspicion it returns.
import type { TrainHead, TrainId } from '../field/index.js';
import type { Direction, JointId, SectionId, Step } from '../layout/index.js';
import { standingUnderStop } from './emergency.js';
import { passable, reads, sameTrain, trainOver, type AreaModel, type Link } from './fold.js';
import type {
  AreaState,
  Authority,
  ClearedWhy,
  Entry,
  InterlockingEvent,
  SuspectWhy,
} from './protocol.js';

/** What the cross-checks need of a train's last report: where its head was, how fast, how long. */
export interface HeardReport {
  readonly head: TrainHead;
  readonly speed: number;
  readonly length: number;
  /** The version of the area's authority the train held, where the rule needs it. */
  readonly holds?: number;
  /** How old the report is, in ms, where the rule needs it: unknown counts as too old to judge by. */
  readonly ageMs?: number;
  /**
   * How far past its head the train may have run since, in metres, by `emergencyReach` (decision
   * 0025), where the rule needs it: unknown counts as anywhere.
   */
  readonly reach?: number;
}

/**
 * How far a report may be out by the time the area acts on it, in metres: 10 m, and as far as the
 * train runs at its speed in `slackMs`, the time a report may take to come. A report counts as
 * putting a train on a section, or off one, only by more than this.
 */
export const marginOf = (report: HeardReport, slackMs: number): number =>
  10 + report.speed * (slackMs / 1_000);

/** The authorities a train may be running on: its current one, and any a shortening replaced. */
const held = (state: AreaState, train: TrainId): Authority[] => {
  const t = state.trains[train];
  if (t === undefined) return [];
  return t.replaced === null ? [t] : [t, t.replaced];
};

/** Whether a section with an axle counter reads clear on both detectors. */
const bothClear = (state: AreaState, section: SectionId): boolean => {
  const r = state.sections[section]?.readings;
  return r !== undefined && r.trackCircuit === false && r.axleCounter === false;
};

/**
 * Whether the area would take a section in `state` going clear for nothing having come in, which
 * explains itself, as a failed track circuit's clearing does. Without an axle counter, an
 * occupation it saw come from known clear with no train able to come in, while no train it knows
 * holds authority over the section. With one, any the counter didn't count: both detectors then
 * read clear, and the counter would have counted a train in. So an obstruction, which no counting
 * head sees, is believed gone when its track circuit reads clear, lying or not (T8's hunt: seed 550
 * of `lies`, an obstruction on J_T12 with no train near, and seed 298 of `heavy`, one on L_T3 that
 * u1 was stopped short of). Rehearsal asks it, to mark that beyond (decision 0022).
 */
export function takenForNothing(model: AreaModel, state: AreaState, section: SectionId): boolean {
  if (model.counted.has(section)) return state.sections[section]?.readings?.axleCounter === false;
  return state.entered[section]?.nothing === true && trainOver(state, section) === null;
}

/**
 * Sequence: a train in `section` was seen to move on. A neighbour across one of its joints reads
 * occupied, and went occupied while `section` was, by the same train: the one the area knew
 * entered `section`, or one it doesn't know, or one whose authority covers `section` too. Not back
 * toward where it came from, unless it turned round at buffers. A train another way, the area
 * knowing it, explains nothing: it's a different train.
 */
export function seenToMoveOn(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  entry: Entry | undefined,
): boolean {
  if (entry?.movedOn === true) return true;
  const back = model.buffered.has(section) ? [] : (entry?.from ?? []);
  // Not as the points lie now: the neighbour's entry says it was entered from `section`, which the
  // points allowed then, and they can't have moved under the train since. Points under a train
  // can lose detection, in the railway's faults, without the train vanishing.
  return (model.links.get(section) ?? []).some((link) => {
    if (back.includes(link.to)) return false;
    const next = state.entered[link.to];
    if (reads(state, link.to) !== true || next?.from.includes(section) !== true) return false;
    return sameTrain(state, entry?.train ?? null, next.train, section);
  });
}

/**
 * Ran off the edge: a train that came in from inside the layout, or one the area knows whose
 * authority ends at the section's edge, left by that end. Unless a train's fresh report puts its
 * tail still in the section: a track circuit lying clear under a train standing at the edge would
 * otherwise look like the train running off it, with nothing to see it go (T8's hunt).
 */
export function ranOffTheEdge(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  entry: Entry | undefined,
  reports: ReadonlyMap<TrainId, HeardReport> = new Map(),
  slackMs = 0,
  seen: Seen = NOTHING_SEEN,
): boolean {
  if (!model.edges.has(section)) return false;
  if ([...reports.values()].some((r) => stillOnAtTheEdge(model, state, section, r, slackMs))) {
    return false;
  }
  if (tooSoonToLeave(model, state, section, entry, slackMs, seen)) return false;
  if ((entry?.from.length ?? 0) > 0) return true;
  const ends = trackOf(model, section)?.ends ?? [];
  return held(state, entry?.train ?? '').some(
    (a) => 'joint' in a.end && ends.includes(a.end.joint),
  );
}

/**
 * What the actor saw that the journal doesn't keep, for judging a section going clear: how long
 * each section read occupied up to the report, and each train's length, by any report it heard.
 */
export interface Seen {
  readonly occupiedMs: ReadonlyMap<SectionId, number>;
  /** The same, with a section the area found occupied for as long as since it found it. */
  readonly sinceMs?: ReadonlyMap<SectionId, number>;
  readonly lengths: ReadonlyMap<TrainId, number>;
}
const NOTHING_SEEN: Seen = { occupiedMs: new Map(), lengths: new Map() };

/**
 * Whether the train seen to move on from a section can't have left it yet: in the time each
 * section it moved into has read occupied, and `slackMs` more for the field's cycle, even at the
 * line's speed its tail couldn't have run its length less the 10 m margin. As for an edge, its
 * length is by any report the area heard, and with none, or no neighbour it moved into still
 * reading occupied, it may have (T8's last round: seed 1217 of chaos `heavy`, b1 80 m long, its
 * head just into J_T10, as a lie read J_T9 and the crossing's J_T8 clear 3.5 s before its tail
 * left).
 */
function tooSoonToMoveOn(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  entry: Entry | undefined,
  slackMs: number,
  seen: Seen,
): boolean {
  const train = entry?.train ?? null;
  const own = train === null ? undefined : seen.lengths.get(train);
  if (own === undefined) return false;
  const into = (model.links.get(section) ?? [])
    .map((l) => l.to)
    .filter(
      (n) =>
        reads(state, n) === true &&
        state.entered[n]?.from.includes(section) === true &&
        sameTrain(state, train, state.entered[n].train, section),
    );
  const need = ((own - 10) * 1_000) / model.layout.lineSpeed;
  return (
    into.length > 0 &&
    into.every((n) => {
      const ms = seen.occupiedMs.get(n);
      return ms !== undefined && ms + slackMs < need;
    })
  );
}

/**
 * Whether the train on an edge section can't have run off it yet: since the area saw the section
 * go occupied, and `slackMs` more for the field's cycle, even at the line's speed it couldn't have
 * run the section's length and its own, the 10 m margin allowed. A train's length doesn't change,
 * so it's known by any report the area heard, though the area has let the train go since. The
 * train is the one the area saw come in, or else each whose authority ends at the section's edge;
 * with no length heard, or no time known, it may have (T8's last round:
 * seed 1905 of chaos `heavy`, b1 on J_T10, 400 m, under a radio cut, 21.2 s after it ran onto
 * it, as a lie read it clear, and the junction took it for b1 running off the edge).
 */
function tooSoonToLeave(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  entry: Entry | undefined,
  slackMs: number,
  seen: Seen,
): boolean {
  const occupiedMs = seen.occupiedMs.get(section);
  const length = model.lengths.get(section);
  if (occupiedMs === undefined || length === undefined) return false;
  const ends = trackOf(model, section)?.ends ?? [];
  const trains =
    entry?.train !== null && entry?.train !== undefined
      ? [entry.train]
      : Object.keys(state.trains).filter((t) =>
          held(state, t).some((a) => 'joint' in a.end && ends.includes(a.end.joint)),
        );
  const ran = 10 + (model.layout.lineSpeed * (occupiedMs + slackMs)) / 1_000;
  return (
    trains.length > 0 &&
    trains.every((t) => {
      const own = seen.lengths.get(t);
      return own !== undefined && ran < length + own;
    })
  );
}

/**
 * Whether a report puts a train's tail on an edge section still. However old it is, while its head
 * is in the section facing the edge and even its reach leaves its tail short of the edge: a report
 * 2.6 s old, at 20 m/s and 32 m short, has a train that can't be gone, though its next comes 2.4 s
 * later, past `liesNoticed`'s 3 s (T8's hunt). And for a report no older than `slackMs`, by more
 * than its margin: its head in the section facing the edge, run off its end by less than its
 * length less the margin, or facing in; or its head further on with its tail back in the section.
 */
function stillOnAtTheEdge(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  report: HeardReport,
  slackMs: number,
): boolean {
  const { head } = report;
  const past = head.section === section ? pastTheEdge(model, report) : undefined;
  if (past !== undefined && past + (report.reach ?? Infinity) < report.length) return true;
  if (report.ageMs === undefined || report.ageMs > slackMs) return false;
  if (head.section !== section) return surelyOn(model, state, report, slackMs).has(section);
  return past === undefined || past + marginOf(report, slackMs) < report.length;
}

/**
 * The train a fresh report puts surely on a section its head has left: within the slack, its tail
 * further back than its margin. Its head's own section isn't one: a train seen to move on from the
 * section its head was in was heard from before it moved.
 */
function stillOnBy(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  reports: ReadonlyMap<TrainId, HeardReport>,
  slackMs: number,
): TrainId | undefined {
  for (const [train, report] of [...reports].sort(([a], [b]) => a.localeCompare(b))) {
    if (report.ageMs === undefined || report.ageMs > slackMs) continue;
    if (report.head.section === section) continue;
    if (surelyOn(model, state, report, slackMs).has(section)) return train;
  }
  return undefined;
}

/**
 * Whether a report puts a train's tail within its margin of the edge of the layout: its head in an
 * edge section facing the edge, run off its end by its length less the margin or more. The train
 * is gone from the section by the time the area could act on the report, so the report neither
 * puts it on the section nor keeps a suspicion of it there.
 */
export function runningOff(model: AreaModel, report: HeardReport, slackMs: number): boolean {
  const past = pastTheEdge(model, report);
  return past !== undefined && past + marginOf(report, slackMs) >= report.length;
}

/**
 * How far a report's head is past the edge of the layout, in metres, negative short of it: for a
 * head in an edge section facing the edge, and otherwise none.
 */
function pastTheEdge(model: AreaModel, report: HeardReport): number | undefined {
  const { head } = report;
  if (!model.edges.has(head.section)) return undefined;
  const track = trackOf(model, head.section);
  if (track === undefined) return undefined;
  // The edge is the end no link leaves by.
  const links = model.links.get(head.section) ?? [];
  const edge = track.ends.find((j) => !links.some((l) => l.joint === j));
  if (edge === undefined || frontOf(track.ends, head.direction) !== edge) return undefined;
  return head.offset - track.length;
}

/**
 * The sections behind a train's tail, along its authority's steps, that its report puts it clear
 * of by more than its margin: the train has left them.
 */
export function leftBehind(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  report: HeardReport,
  slackMs: number,
): Set<SectionId> {
  const left = new Set<SectionId>();
  const margin = marginOf(report, slackMs);
  for (const a of held(state, train)) {
    const at = headAt(a.steps, report.head, model, a);
    if (at === -1) continue;
    let reach = report.length - report.head.offset + margin;
    for (let i = at - 1; i >= 0; i--) {
      const step = a.steps[i] as Step;
      if (reach <= 0) left.add(step.section);
      else reach -= model.lengths.get(step.section) ?? Infinity;
    }
  }
  return left;
}

/** Each section's ends and length across the layout, since a train's tail may be in a neighbour's track. */
const tracks = new WeakMap<AreaModel, Map<SectionId, Track>>();
interface Track {
  readonly ends: readonly JointId[];
  readonly length: number;
}
function trackOf(model: AreaModel, section: SectionId): Track | undefined {
  let known = tracks.get(model);
  if (known === undefined) {
    known = new Map(model.layout.sections.map((s) => [s.id, { ends: s.ends, length: s.length }]));
    tracks.set(model, known);
  }
  return known.get(section);
}

/** The joint a train leaves a section by, running the way it faces. */
const frontOf = (ends: readonly JointId[], direction: Direction): JointId | undefined =>
  direction === 'up' ? ends[1] : ends[0];

/** The other end of a section from a joint. */
const otherEnd = (ends: readonly JointId[], joint: JointId | undefined): JointId | undefined =>
  ends[0] === joint ? ends[1] : ends[0];

/**
 * Every section a train may be on by its report: its head's, those within its length and margin
 * behind it, and within its margin ahead, over any joint, whichever way the points lie. Track,
 * not the authority, since sections released behind a train leave its authority while its tail
 * may still be in them. A report can come late, so with the sections still ahead of the train
 * in its authority, where it may have run to since, this is where the train may be now.
 */
export function possiblyUnder(
  model: AreaModel,
  report: HeardReport,
  slackMs: number,
): Set<SectionId> {
  const margin = marginOf(report, slackMs);
  const { head } = report;
  const under = new Set<SectionId>([head.section]);
  const at = trackOf(model, head.section);
  if (at === undefined) return under;
  const spread = (section: SectionId, joint: JointId | undefined, reach: number): void => {
    if (joint === undefined || reach <= 0) return;
    for (const link of model.links.get(section) ?? []) {
      const next = link.joint === joint ? trackOf(model, link.to) : undefined;
      if (next === undefined) continue;
      under.add(link.to);
      spread(link.to, otherEnd(next.ends, joint), reach - next.length);
    }
  };
  const front = frontOf(at.ends, head.direction);
  spread(head.section, otherEnd(at.ends, front), report.length - head.offset + margin);
  spread(head.section, front, head.offset + margin - at.length);
  return under;
}

/**
 * The sections of a train's authority, current or replaced, from its head's on: where it may
 * have run to since it sent a report from `head`, however late the report came. All of them, if
 * the head isn't on the authority.
 */
export function stillAhead(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  head: TrainHead,
): Set<SectionId> {
  const ahead = new Set<SectionId>();
  for (const a of held(state, train)) {
    const at = headAt(a.steps, head, model, a);
    for (const step of a.steps.slice(Math.max(at, 0))) ahead.add(step.section);
  }
  return ahead;
}

/**
 * The sections a train's report puts it on by more than its margin: its head's, and back from
 * there along the track as the points lie, as far as its length. Where the way back isn't known,
 * at points undetected, it stops there: the tail could be either way.
 */
export function surelyOn(
  model: AreaModel,
  state: AreaState,
  report: HeardReport,
  slackMs: number,
): Set<SectionId> {
  // The head's own section, wherever in it: a report that came late finds the train further on
  // in it, or past it, and the section then reads clear rightly, leaving a suspicion its next
  // report clears.
  const on = behind(model, state, report, marginOf(report, slackMs));
  if (trackOf(model, report.head.section) !== undefined) on.add(report.head.section);
  return on;
}

/**
 * The sections a report puts its train on now, whatever the report's age, by its reach: its
 * head's, while even the farthest the train could have run since leaves its head short of the
 * section's end, and those back along the track its tail lies over by more than that. A report
 * with no reach puts it on none (T8's hunt).
 */
export function reachedOn(model: AreaModel, state: AreaState, report: HeardReport): Set<SectionId> {
  const { reach, head } = report;
  const track = trackOf(model, head.section);
  if (reach === undefined || track === undefined) return new Set();
  const on = behind(model, state, report, reach);
  if (head.offset + reach < track.length) on.add(head.section);
  return on;
}

/**
 * The sections back from a report's head's that its train's tail lies over by more than `margin`,
 * along the track as the points lie. Where the way back isn't known, at points undetected, it
 * stops there: the tail could be either way.
 */
function behind(
  model: AreaModel,
  state: AreaState,
  report: HeardReport,
  margin: number,
): Set<SectionId> {
  const on = new Set<SectionId>();
  const { head } = report;
  let track = trackOf(model, head.section);
  if (track === undefined) return on;
  let section = head.section;
  let rear = otherEnd(track.ends, frontOf(track.ends, head.direction));
  let tail = report.length - head.offset;
  while (tail > margin && rear !== undefined) {
    const joint = rear;
    const back = (model.links.get(section) ?? []).filter(
      (l) => l.joint === joint && passable(state, l),
    );
    track = back.length === 1 ? trackOf(model, back[0]?.to ?? '') : undefined;
    if (track === undefined) break;
    section = back[0]?.to ?? section;
    on.add(section);
    rear = otherEnd(track.ends, joint);
    tail -= track.length;
  }
  return on;
}

/**
 * Where a head is in an authority's steps, facing the way they run, or -1. Given the area's model
 * and the authority, a head that has run on past the boundary the authority ends at, into the
 * next area's own track, is past every step: at the steps' length, as if just beyond the last.
 * Counting from there overstates how far back its tail may reach, which errs to the safe side.
 */
function headAt(
  steps: readonly Step[],
  head: TrainHead,
  model?: AreaModel,
  authority?: Authority,
): number {
  const at = steps.findIndex((s) => s.section === head.section && s.direction === head.direction);
  if (at !== -1 || model === undefined || authority === undefined) return at;
  const { end } = authority;
  const area = model.layout.sections.find((s) => s.id === head.section)?.area;
  return 'boundary' in end && area === end.next ? steps.length : -1;
}

/**
 * Report: a train the area knows, the one it saw enter the section or any whose authority covers
 * it if it saw none, last reported itself clear of the section behind it. Only by a report sent
 * since the area has seen the section occupied: a train that laps was past every section of its
 * loop before it came to it again (milestone 7, T1: seed 57 of `heavy` on Little Railway, b1 last
 * heard in BT3, on its way round to BT6, and a lie there taken for b1 having gone on to BT3).
 */
export function reportedPast(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  entry: Entry | undefined,
  reports: ReadonlyMap<TrainId, HeardReport>,
  slackMs: number,
  seen: Seen = NOTHING_SEEN,
): boolean {
  const entered = entry?.train ?? null;
  const since = seen.sinceMs?.get(section) ?? Infinity;
  return [...reports].some(
    ([train, report]) =>
      (entered === null || entered === train) &&
      (report.ageMs ?? 0) < since &&
      leftBehind(model, state, train, report, slackMs).has(section),
  );
}

/**
 * Why a section that went clear is believed: its two detectors agree; a train was seen to move
 * on, or ran off the edge; a train's report puts it past; or nothing came in. Null if nothing
 * explains it: a train vanished. `state` is after the indications that cleared it.
 */
export function explanation(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  entry: Entry | undefined,
  reports: ReadonlyMap<TrainId, HeardReport>,
  slackMs: number,
  seen: Seen = NOTHING_SEEN,
): ClearedWhy | 'nothing' | null {
  // Planted: no-sequence-check believes a section going clear, explained or not.
  if (model.planted === 'no-sequence-check') return 'sequence';
  if (model.counted.has(section)) return 'detectors';
  if (
    (seenToMoveOn(model, state, section, entry) &&
      !tooSoonToMoveOn(model, state, section, entry, slackMs, seen)) ||
    ranOffTheEdge(model, state, section, entry, reports, slackMs, seen)
  ) {
    return 'sequence';
  }
  if (reportedPast(model, state, section, entry, reports, slackMs, seen)) return 'report';
  return entry?.nothing === true && trainOver(state, section) === null ? 'nothing' : null;
}

/**
 * The sections a train that vanished from `section` could have run on to: along its authority,
 * current or replaced, if the area knew it, and if not, away from where it came from, as the points
 * lie, up to the next signal facing that way. Never into a section with an axle counter that reads
 * clear on both detectors, which would have counted it, nor beyond one; and only the area's own.
 */
export function reachableFrom(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  entry: Entry | undefined,
): SectionId[] {
  const own = new Set(model.sections);
  const open = (s: SectionId) => own.has(s) && !(model.counted.has(s) && bothClear(state, s));
  const train = entry?.train ?? null;
  const along = train === null ? [] : held(state, train);
  const onIt = along.filter((a) => a.steps.some((s) => s.section === section));
  if (onIt.length > 0) {
    const found = new Set<SectionId>();
    for (const a of onIt) {
      const at = a.steps.findIndex((s) => s.section === section);
      for (const step of a.steps.slice(at + 1)) {
        if (!open(step.section)) break;
        found.add(step.section);
      }
    }
    return [...found];
  }
  // A train the area knows, its authority past the section: it's somewhere on what's left of it.
  if (along.length > 0) {
    return [...new Set(along.flatMap((a) => a.steps.map((s) => s.section)))].filter(open);
  }
  return toNextSignal(model, state, section, entry?.from ?? [], open);
}

/** The direction a train runs in a section it leaves, or enters, by a joint. */
const leaving = (model: AreaModel, section: SectionId, joint: string): Step['direction'] =>
  model.layout.sections.find((s) => s.id === section)?.ends[1] === joint ? 'up' : 'down';

/** Away from `from`, as the points lie, through the area's sections up to the next signal. */
function toNextSignal(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  from: readonly SectionId[],
  open: (s: SectionId) => boolean,
): SectionId[] {
  const berths = new Set([...model.berths.values()].map((b) => `${b.section}:${b.direction}`));
  const isBerth = (s: SectionId, direction: Step['direction']) => berths.has(`${s}:${direction}`);
  const found = new Set<SectionId>();
  const out = (s: SectionId, link: Link) => isBerth(s, leaving(model, s, link.joint));
  const queue: { section: SectionId; link: Link }[] = (model.links.get(section) ?? [])
    .filter((l) => passable(state, l) && !from.includes(l.to) && !out(section, l))
    .map((link) => ({ section, link }));
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { link } = next;
    const at = link.to;
    if (found.has(at) || at === section || !open(at)) continue;
    found.add(at);
    // Entered by `link.joint`, so it leaves by its other end.
    const entering = leaving(model, at, link.joint) === 'up' ? 'down' : 'up';
    if (isBerth(at, entering)) continue;
    for (const l of model.links.get(at) ?? []) {
      if (l.joint !== link.joint && passable(state, l)) queue.push({ section: at, link: l });
    }
  }
  return [...found];
}

/**
 * The suspicion a change of indications brings about, to persist after it: each of the area's
 * sections that went clear, from occupied or from unknown with a train last seen in it, is
 * believed if something explains it, and clears any suspicion it had. If nothing does, it's
 * suspect, `vanished`, and so is every section the train could have run on to, `reachable`, with
 * each crossing's other half, which a train on one fouls (milestone 7, T1: seed 75 of `heavy` on
 * Little Railway, a1 run on to one half of the diamond under a lie, the other half believed clear).
 * A section whose two detectors have come to read clear together is believed again. `before` is the
 * state before the indications, `after` with them folded in.
 */
export function clearingEvents(
  model: AreaModel,
  before: AreaState,
  after: AreaState,
  reports: ReadonlyMap<TrainId, HeardReport>,
  slackMs: number,
  seen: Seen = NOTHING_SEEN,
): InterlockingEvent[] {
  const events: InterlockingEvent[] = [];
  let now = after;
  const apply = (event: InterlockingEvent) => {
    events.push(event);
    now = model.onEvent(now, event);
  };
  const suspect = (section: SectionId, why: SuspectWhy, train: TrainId | null) => {
    if (now.suspect[section] !== undefined) return;
    apply({ type: 'sectionSuspect', section, why, ...(train === null ? {} : { train }) });
  };
  const clearing = model.sections.filter((s) => wentClear(before, after, s));
  const vanished = (section: SectionId) => {
    const other = onOtherHalf(model, before, after, clearing, section);
    if (other !== undefined) {
      suspect(section, 'vanished', other);
      return;
    }
    const entry = before.entered[section];
    // The train it saw come in, or if it saw none it knew, one it has given authority over the
    // section since, as one registered after the area found it there.
    const train = entry?.train ?? trainOver(after, section);
    const known: Entry = { train, from: entry?.from ?? [], nothing: false };
    suspect(section, 'vanished', train);
    const own = new Set(model.sections);
    for (const s of withPartners(model, new Set(reachableFrom(model, after, section, known)))) {
      if (own.has(s)) suspect(s, 'reachable', train);
    }
  };
  const whys = new Map(
    clearing.map((s) => [
      s,
      explanation(model, after, s, before.entered[s], reports, slackMs, seen),
    ]),
  );
  const held = heldOn(model, after, clearing, whys, reports, slackMs);
  for (const [section, train] of held) suspect(section, 'report', train);
  for (const section of clearing) {
    if (held.has(section)) continue;
    const why = explainedWith(model, whys, section);
    if (why === 'nothing') continue;
    if (why !== null) {
      if (now.suspect[section] !== undefined) apply({ type: 'suspicionCleared', section, why });
      continue;
    }
    vanished(section);
  }
  for (const section of agreedClear(model, before, now)) {
    apply({ type: 'suspicionCleared', section, why: 'detectors' });
  }
  return events;
}

/**
 * The sections going clear that a train's report still holds it on, each with the train: under
 * its tail by a fresh report, by any report's reach, or standing under its stop.
 */
function heldOn(
  model: AreaModel,
  after: AreaState,
  clearing: readonly SectionId[],
  whys: ReadonlyMap<SectionId, ClearedWhy | 'nothing' | null>,
  reports: ReadonlyMap<TrainId, HeardReport>,
  slackMs: number,
): Map<SectionId, TrainId> {
  const underTail = clearUnderTail(model, after, clearing, whys, reports, slackMs);
  const held = new Map([...underTail, ...heldByReach(model, after, clearing, whys, reports)]);
  for (const [s, t] of heldStanding(model, after, clearing, whys, reports)) {
    if (!held.has(s)) held.set(s, t);
  }
  return held;
}

/**
 * A section's going clear explained, or else its crossing's other half's: the two halves share a
 * track circuit, so a train on one occupies both, and the other half going clear with it is
 * explained as that one is. Nothing came in only if nothing came into either half: a train that
 * came into one half came into the track circuit the other reads, so the other's 'nothing' doesn't
 * explain it (T8's hunt: b2 stood in J_T8 for 10 minutes, a lie read the crossing clear, and the
 * junction gave b1 authority over it).
 */
function explainedWith(
  model: AreaModel,
  whys: ReadonlyMap<SectionId, ClearedWhy | 'nothing' | null>,
  section: SectionId,
): ClearedWhy | 'nothing' | null {
  const own = whys.get(section) ?? null;
  const partner = crossingPartner(model, section);
  if (partner === undefined || !whys.has(partner)) return own;
  const other = whys.get(partner) ?? null;
  if (own !== null && own !== 'nothing') return own;
  if (other !== null && other !== 'nothing') return other;
  return own === 'nothing' && other === 'nothing' ? 'nothing' : null;
}

/**
 * The train that occupied a section going clear from its crossing's other half, going clear with
 * it, if the area knows a train there and none here, nor anywhere it came from. The two share a
 * track circuit, so the one train explains both: it vanished from both, and could have run on only
 * from its own half. Taken for a second train, one the area doesn't know, it would leave a whole
 * loop suspect of a train that was never there, which no report clears (milestone 7, T1: seeds 35
 * of chaos `network` and 30 of `heavy` on Little Railway, b1 on the diamond as the area lost its
 * indications, and so found AT2 occupied with no train it knew).
 */
function onOtherHalf(
  model: AreaModel,
  before: AreaState,
  after: AreaState,
  clearing: readonly SectionId[],
  section: SectionId,
): TrainId | undefined {
  const partner = crossingPartner(model, section);
  if (partner === undefined || !clearing.includes(partner)) return undefined;
  const entry = before.entered[section];
  const known = entry?.train ?? trainOver(after, section);
  if (known !== null || (entry?.from.length ?? 0) > 0) return undefined;
  return before.entered[partner]?.train ?? trainOver(after, partner) ?? undefined;
}

/**
 * The sections a report leaves a train possibly on: under it, as late as the report may be, and
 * ahead of it along its authority unless it stands under its emergency stop, which it runs no
 * further from until the area lifts it (decision 0025). Not its head's section if it's running off
 * the edge, gone from it whatever its authority says; and with each crossing's other half, since
 * the two share a track circuit and a train on one fouls the other (T8's hunt).
 */
function possiblyThere(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  report: HeardReport,
  slackMs: number,
  off: boolean,
): Set<SectionId> {
  const standing = standingUnderStop(state, {
    train,
    speed: report.speed,
    holds: report.holds ?? -1,
  });
  const there = new Set([
    ...possiblyUnder(model, report, slackMs),
    ...(standing ? [] : stillAhead(model, state, train, report.head)),
  ]);
  if (off) there.delete(report.head.section);
  return withPartners(model, there);
}

/**
 * The sections going clear that a report, whatever its age, puts a train on by its reach, with
 * each crossing's other half, and the train: a clearing no train could have made is no clearing,
 * however it looks. Not one whose two detectors agree. A train standing where the area found the
 * section occupied with nothing come in, as it does after losing its indications, is seen only by
 * its reports (T8's hunt).
 */
function heldByReach(
  model: AreaModel,
  state: AreaState,
  clearing: readonly SectionId[],
  whys: ReadonlyMap<SectionId, ClearedWhy | 'nothing' | null>,
  reports: ReadonlyMap<TrainId, HeardReport>,
): Map<SectionId, TrainId> {
  const held = new Map<SectionId, TrainId>();
  const trains = [...reports].sort(([a], [b]) => a.localeCompare(b));
  for (const section of clearing) {
    if (whys.get(section) === 'detectors') continue;
    const by = trains.find(([, r]) => reachedOn(model, state, r).has(section))?.[0];
    if (by === undefined) continue;
    for (const s of withPartners(model, new Set([section]))) held.set(s, by);
  }
  return held;
}

/**
 * Whether a report shows a train the area doesn't know standing in the area's own track with none
 * of its authority. Only the area could let it move there, and it knows of no authority it gave,
 * so the train stands where it was until the area registers it, which takes a report from it.
 */
const standingUnknown = (
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  report: HeardReport,
): boolean =>
  state.trains[train] === undefined &&
  report.speed === 0 &&
  report.holds === 0 &&
  model.sections.includes(report.head.section);

/**
 * The sections going clear that a train standing under its emergency stop is on by its report,
 * with each crossing's other half, and the train. It runs no further until the area lifts the stop
 * (decision 0025), so its report puts it exactly where it is, whatever the report's age and
 * however little of it is on the section. So does the report of a train the area doesn't know,
 * standing with no authority (milestone 7, T8: seed 725 of chaos `lies` on Little Railway, b1
 * standing in BT1 with its computer's node down, an obstruction on the diamond ahead, and a lie on
 * BT1 taken for b1 moving on). Not one whose two detectors agree (T8's hunt: seed 346
 * of `heavy`, shrunk, b2 standing with 1.3 m of its tail on the crossing, inside the margin, and a
 * lie there taken for its tail leaving).
 */
function heldStanding(
  model: AreaModel,
  state: AreaState,
  clearing: readonly SectionId[],
  whys: ReadonlyMap<SectionId, ClearedWhy | 'nothing' | null>,
  reports: ReadonlyMap<TrainId, HeardReport>,
): Map<SectionId, TrainId> {
  const held = new Map<SectionId, TrainId>();
  const standing = [...reports]
    .filter(
      ([train, r]) =>
        standingUnderStop(state, { train, speed: r.speed, holds: r.holds ?? -1 }) ||
        standingUnknown(model, state, train, r),
    )
    .sort(([a], [b]) => a.localeCompare(b));
  for (const section of clearing) {
    if (whys.get(section) === 'detectors') continue;
    const by = standing.find(([, r]) => reachedOn(model, state, { ...r, reach: 0 }).has(section));
    if (by === undefined) continue;
    for (const s of withPartners(model, new Set([section]))) held.set(s, by[0]);
  }
  return held;
}

/**
 * The sections going clear that a fresh report still puts a train on, though it was seen to move
 * on or run off the edge: its track circuit has gone clear under its tail. Each is suspected on the
 * report, with its crossing's other half, as a report puts a train on a section lying clear, until
 * a report puts it past (T8's hunt).
 */
function clearUnderTail(
  model: AreaModel,
  state: AreaState,
  clearing: readonly SectionId[],
  whys: ReadonlyMap<SectionId, ClearedWhy | 'nothing' | null>,
  reports: ReadonlyMap<TrainId, HeardReport>,
  slackMs: number,
): Map<SectionId, TrainId> {
  const under = new Map<SectionId, TrainId>();
  for (const section of clearing) {
    if (whys.get(section) !== 'sequence') continue;
    const still = stillOnBy(model, state, section, reports, slackMs);
    if (still === undefined) continue;
    for (const s of withPartners(model, new Set([section]))) under.set(s, still);
  }
  return under;
}

/** A set of sections with the other half of each crossing any of them is half of, added. */
function withPartners(model: AreaModel, sections: Set<SectionId>): Set<SectionId> {
  for (const s of [...sections]) {
    const partner = crossingPartner(model, s);
    if (partner !== undefined) sections.add(partner);
  }
  return sections;
}

/** The other half of the crossing a section is half of, if it is. */
const crossings = new WeakMap<AreaModel, Map<SectionId, SectionId>>();
function crossingPartner(model: AreaModel, section: SectionId): SectionId | undefined {
  let partners = crossings.get(model);
  if (partners === undefined) {
    partners = new Map();
    for (const { sections } of model.layout.crossings) {
      const [a, b] = sections;
      partners.set(a, b).set(b, a);
    }
    crossings.set(model, partners);
  }
  return partners.get(section);
}

/**
 * Whether a section went clear in this report, from occupied, or from unknown with what came into
 * it kept from before. One unknown with no entry wasn't occupied when the area last knew.
 */
const wentClear = (before: AreaState, after: AreaState, section: SectionId): boolean => {
  const was = reads(before, section);
  if (reads(after, section) !== false || was === false) return false;
  return was === true || before.entered[section] !== undefined;
};

/** The suspect sections with an axle counter whose two detectors have just come to agree clear. */
const agreedClear = (model: AreaModel, before: AreaState, now: AreaState): SectionId[] =>
  model.sections.filter(
    (s) =>
      now.suspect[s] !== undefined &&
      model.counted.has(s) &&
      bothClear(now, s) &&
      !bothClear(before, s),
  );

/**
 * The suspicion a train's report brings about: each section suspected for this train that the
 * report puts it clear of, behind its tail or ahead of its head, is believed again; and each of the
 * area's sections it puts the train on, that reads clear, is suspect, `report`. A train the area
 * doesn't know counts too, by a report no older than `slackMs`: one that came onto the railway into
 * a section already lying clear, or lost its authority there, says where it stands as a driver
 * would from a signal, and the area has no other word of it (T8's hunt).
 */
export function reportedEvents(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  report: HeardReport,
  slackMs: number,
): InterlockingEvent[] {
  const known = state.trains[train] !== undefined;
  const fresh = report.ageMs !== undefined && report.ageMs <= slackMs;
  if (!known && !fresh) return [];
  const events: InterlockingEvent[] = [];
  const off = runningOff(model, report, slackMs);
  const there = possiblyThere(model, state, train, report, slackMs, off);
  for (const [section, suspicion] of Object.entries(state.suspect)) {
    if (suspicion.train === train && !there.has(section)) {
      events.push({ type: 'suspicionCleared', section, why: 'report' });
    }
  }
  const own = new Set(model.sections);
  // Planted: ignores-reports never suspects a section a train's report puts it on.
  const on =
    model.planted === 'ignores-reports' || off
      ? []
      : withPartners(model, surelyOn(model, state, report, slackMs));
  for (const section of on) {
    if (own.has(section) && reads(state, section) === false && !(section in state.suspect)) {
      events.push({ type: 'sectionSuspect', section, why: 'report', train });
    }
  }
  return events;
}

/**
 * What a report from a train the area knows says of the section its head is in, if the area took
 * it for one nothing came into: the train did. A train can't be further than its authority lets it
 * (decision 0011), so the area takes a section past the end of one going occupied for a failure.
 * But a train braking late runs past the end, and says so. Only by a report sent since the section
 * went occupied, `sinceMs` ago: one from before says nothing of what's there now (milestone 7, T1:
 * seeds 34 of `heavy` and 24 of chaos `heavy` on Little Railway, b1 standing 2 m past S3 until its
 * authority lapsed, and a lie there then taken for a failed track circuit repaired).
 */
export function seenIn(
  state: AreaState,
  train: TrainId,
  report: HeardReport,
  sinceMs: number | undefined,
): InterlockingEvent[] {
  const { section } = report.head;
  if (state.trains[train] === undefined || state.entered[section]?.nothing !== true) return [];
  if (reads(state, section) !== true || sinceMs === undefined) return [];
  if (report.ageMs === undefined || report.ageMs >= sinceMs) return [];
  return [{ type: 'trainSeenIn', train, section }];
}

/**
 * The sections a report puts its train on at all, its head's and those its tail lies over by any
 * amount, that read occupied as the area hears it. Kept with the report, so the next one can tell
 * whether the train stood on them (`stoodOn`).
 */
export function occupiedUnder(
  model: AreaModel,
  state: AreaState,
  report: HeardReport,
): SectionId[] {
  const on = behind(model, state, report, 0);
  if (trackOf(model, report.head.section) !== undefined) on.add(report.head.section);
  return [...withPartners(model, on)].filter((s) => reads(state, s) === true).sort();
}

/**
 * A train whose report puts its head exactly where its last one did stood still between them: its
 * odometry ran no further. A section that last report put it on, and that read occupied then, is
 * one it's still on, however little of it, so one that reads clear now is suspect, `report`. Its
 * tail can't have left it, and no margin for where the report puts the train makes that doubtful:
 * the section read occupied under it (T8's hunt: seed 759 of `heavy` on tight timings, b1 standing
 * with 9.3 m of its tail on J_T1, inside the 10 m margin, as a lie read J_T1 clear between two of
 * its reports).
 */
export function stoodOn(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  report: HeardReport,
  before: { readonly head: TrainHead; readonly occupied: readonly SectionId[] } | undefined,
): InterlockingEvent[] {
  if (before === undefined || model.planted === 'ignores-reports') return [];
  const { head } = report;
  const same =
    before.head.section === head.section &&
    before.head.direction === head.direction &&
    before.head.offset === head.offset;
  if (!same) return [];
  const own = new Set(model.sections);
  const on = behind(model, state, report, 0);
  on.add(head.section);
  const still = withPartners(model, on);
  return before.occupied
    .filter((s) => own.has(s) && still.has(s) && reads(state, s) === false && !(s in state.suspect))
    .map((section) => ({ type: 'sectionSuspect', section, why: 'report', train }));
}

/**
 * The area's sections with an axle counter whose two detectors disagree now: one reads occupied
 * and the other clear, the counter not disturbed. The actor makes one suspect once it has
 * disagreed for longer than a train takes to pass a joint.
 */
export function detectorsDisagree(model: AreaModel, state: AreaState): SectionId[] {
  // Planted: trusts-either-detector takes a section clear on either, so it sees no disagreement.
  if (model.planted === 'trusts-either-detector') return [];
  return model.sections.filter((s) => {
    const r = state.sections[s]?.readings;
    if (r === undefined || r.disturbed) return false;
    return (
      (r.trackCircuit === true && r.axleCounter === false) ||
      (r.trackCircuit === false && r.axleCounter === true)
    );
  });
}

/**
 * The area's disturbed axle counters it may ask to reset now: the track circuit beside each reads
 * clear, and the section isn't suspect (decision 0024). The actor asks once the track circuit has
 * read clear for a field cycle.
 */
export function resetsAgreed(model: AreaModel, state: AreaState): SectionId[] {
  return model.sections.filter((s) => {
    const r = state.sections[s]?.readings;
    // Planted: resets-without-agreement resets a disturbed counter whatever else the area knows.
    if (model.planted === 'resets-without-agreement') return r?.disturbed === true;
    return r?.disturbed === true && r.trackCircuit === false && state.suspect[s] === undefined;
  });
}
