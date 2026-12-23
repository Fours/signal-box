// Milestone 1's outcome as a narrated run on the double junction, on virtual time: set a route,
// watch its points move and lock and its signal clear, see a conflicting route refused, run a
// train through and watch the sections release behind it, then set the route that was refused.
// With `restartAtMs`, the area restarts at that time and recovers from its journal.
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { createTestKit, seededRandom } from '@kylewillett/troupe/testkit';
import {
  areaModel,
  areaStreamId,
  createSim,
  loadLayout,
  type AreaState,
  type Incident,
  type InterlockingEvent,
  type PlantRecord,
  type Refusal,
  type RouteId,
  type RouteReply,
} from 'signal-box';

export interface OutcomeOptions {
  /** The layout, as JSON: the double junction's file. */
  readonly layoutJson: unknown;
  /** When to restart the area, in ms of virtual time. Default: never. */
  readonly restartAtMs?: number;
  /** Where each line of the narration goes. */
  readonly log: (line: string) => void;
}

export interface OutcomeResult {
  /** The incidents the plant recorded. None, if the interlocking did its job. */
  readonly incidents: readonly Incident[];
  /** How many times the area started again after its first start. */
  readonly restarts: number;
  /** The routes set at the end, which should be S3-S6 alone. */
  readonly routes: readonly RouteId[];
  /** Whether the train left the layout. */
  readonly trainGone: boolean;
}

const AREA = 'dj';
/** How far the narration moves virtual time between reports, in ms: one field cycle. */
const STEP_MS = 500;
/** How long the run may take before it gives up, in ms. */
const LIMIT_MS = 600_000;

/** Runs the outcome and narrates it. */
export async function runOutcome(options: OutcomeOptions): Promise<OutcomeResult> {
  const { log } = options;
  const kit = createTestKit({ seed: 1 });
  const layout = loadLayout(options.layoutJson);
  const persistence = inMemoryPersistence({ clock: () => kit.scheduler.now() });
  const sim = createSim({
    layout,
    system: kit.system,
    scheduler: kit.scheduler,
    random: seededRandom(1),
    persistence,
  });
  const model = areaModel(layout, AREA);
  const stream = areaStreamId(layout, AREA);
  let area: AreaState = model.initial;
  let recordAt = 0;
  let journalSeq = 1;
  let starts = 0;
  // Whether the area has started and not yet had the field's first report.
  let awaitingReport = false;

  const say = (at: number, who: string, text: string) => {
    log(`${(at / 1_000).toFixed(1).padStart(7)}s  ${who.padEnd(5)}  ${text}`);
  };

  /** Narrates what the plant recorded and the area journaled since the last report, in order. */
  const report = async (): Promise<void> => {
    const lines: { at: number; who: string; text: string }[] = [];
    for (const r of sim.plant.record.slice(recordAt)) {
      const text = plantLine(r);
      if (text !== null) lines.push({ at: r.at, who: 'plant', text });
    }
    recordAt = sim.plant.record.length;
    const stored = await persistence.journal.read(stream, journalSeq, 100_000);
    for (const s of stored) {
      const event = s.event as InterlockingEvent;
      const before = area;
      area = model.onEvent(area, event);
      if (event.type === 'started') starts++;
      let text = areaLine(event, before, starts);
      if (event.type === 'started') awaitingReport = true;
      else if (event.type === 'indicated' && awaitingReport) {
        awaitingReport = false;
        text = `fresh indications from the field: ${String(event.values.length)} objects known again`;
      }
      if (text !== null) lines.push({ at: s.timestamp, who: 'area', text });
      journalSeq = s.seq + 1;
    }
    // Stable, so at one time the plant's change comes before what the area made of it.
    lines.sort((a, b) => a.at - b.at);
    for (const line of lines) say(line.at, line.who, line.text);
  };

  const advance = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= STEP_MS) {
      await kit.advance(Math.min(STEP_MS, left));
      await report();
    }
  };

  /** Advances until `done`, or throws once the run has gone on too long. */
  const until = async (what: string, done: () => boolean): Promise<void> => {
    while (!done()) {
      if (kit.scheduler.now() >= LIMIT_MS) throw new Error(`Gave up waiting for ${what}`);
      await advance(STEP_MS);
    }
  };

  /** Asks the area to set or cancel a route, and narrates the answer. Waits out a recovery. */
  const request = async (type: 'setRoute' | 'cancelRoute', route: RouteId): Promise<RouteReply> => {
    for (;;) {
      say(kit.scheduler.now(), 'you', `${type === 'setRoute' ? 'set' : 'cancel'} ${route}`);
      const ref = sim.areas[AREA];
      if (ref === undefined) throw new Error(`No area ${AREA}`);
      const reply = ref.ask<RouteReply>((replyTo) => ({ type, route, replyTo }));
      await kit.settle();
      const answer = await reply;
      await report();
      say(kit.scheduler.now(), 'area', answer.ok ? 'accepted' : `refused: ${refusalText(answer)}`);
      if (answer.ok || answer.refusal.reason !== 'recovering') return answer;
      await advance(1_000);
    }
  };

  if (options.restartAtMs !== undefined) {
    kit.scheduler.setTimer(() => {
      say(kit.scheduler.now(), 'sim', `area ${AREA} restarts: its node dies, and comes back`);
      sim.restartArea(AREA);
    }, options.restartAtMs);
  }

  try {
    say(0, 'sim', `${layout.name}: ${String(layout.routeTable.length)} routes, one area`);
    sim.plant.placeTrain({
      id: 'A',
      headcode: '1A00',
      length: 50,
      maxSpeed: 30,
      acceleration: 1,
      braking: 1,
      head: { section: 'T1', offset: 100, direction: 'up' },
    });
    // The area knows nothing until the field's first full report.
    await advance(STEP_MS);

    await request('setRoute', 'S1-S4');
    await until('S1 to clear', () => lampOf('S1') === 'proceed');

    // S3-S6 crosses S1-S4 at the diamond, so it's refused while S1-S4 is set.
    await request('setRoute', 'S3-S6');
    await request('setRoute', 'S4-J15');

    await until('the train to leave the layout', () =>
      sim.plant.record.some((r) => r.type === 'trainGone'),
    );
    await advance(5_000);
    if (area.routes['S1-S4'] !== undefined) {
      // A section the train cleared while the area was down stays locked: nothing releases a lock
      // on a guess. Cancelling the route releases it after approach locking.
      say(kit.scheduler.now(), 'sim', 'S1-S4 still holds sections the train cleared unseen');
      await request('cancelRoute', 'S1-S4');
    }
    await until('S1-S4 to release', () => area.routes['S1-S4'] === undefined);

    // Now the route that was refused sets, and its signal clears.
    await request('setRoute', 'S3-S6');
    await until('S3 to clear', () => lampOf('S3') === 'proceed');
    await advance(STEP_MS);

    return {
      incidents: sim.plant.record.filter((r): r is PlantRecord & Incident => r.type === 'incident'),
      restarts: Math.max(0, starts - 1),
      routes: Object.keys(area.routes),
      trainGone: sim.plant.record.some((r) => r.type === 'trainGone'),
    };
  } finally {
    sim.plant.stop();
    await kit.shutdown();
  }

  function lampOf(signal: string) {
    return sim.plant.snapshot().signals[signal]?.lamp;
  }
}

function plantLine(r: PlantRecord): string | null {
  switch (r.type) {
    case 'occupancy':
      // Trains entering and leaving say it better.
      return null;
    case 'pointsMoving':
      return `points ${r.points} start moving to ${r.to}, ${(r.throwMs / 1_000).toFixed(1)} s to throw`;
    case 'pointsDetected':
      return `points ${r.points} detected ${r.position}`;
    case 'lamp':
      return r.cause === 'holdExpired'
        ? `signal ${r.signal} drops to ${r.lamp} on its own: nothing refreshed it`
        : `signal ${r.signal} shows ${r.lamp}`;
    case 'trainPlaced':
      return `train ${r.train} (${r.headcode}) placed on ${r.sections.join(', ')}`;
    case 'trainEntered':
      return `train ${r.train} enters ${r.section}`;
    case 'trainLeft':
      return `train ${r.train} has cleared ${r.section}`;
    case 'trainGone':
      return `train ${r.train} leaves the layout at ${r.joint}`;
    case 'cabDisplay':
      return `train ${r.train}'s cab shows ${r.display === null ? 'no authority' : `authority to ${'signal' in r.display.end ? r.display.end.signal : r.display.end.joint}`}`;
    case 'cabHeld':
      return r.held
        ? `train ${r.train}'s cab brakes on its own: nothing drove it`
        : `train ${r.train}'s cab is driven again`;
    case 'cabEmergency':
      return r.emergency
        ? `train ${r.train}'s cab brakes at its emergency rate`
        : `train ${r.train}'s cab no longer brakes at its emergency rate`;
    case 'endsChanged':
      return `train ${r.train} changes ends, its head now on ${r.head}`;
    case 'changeEndsIgnored':
      return `train ${r.train} can't change ends at ${r.speed.toFixed(1)} m/s`;
    case 'radioCut':
      return `train ${r.train}'s radio is ${r.cut ? 'cut' : 'restored'}`;
    case 'trackCircuit':
      return `${r.section}'s track circuit ${r.failed ? 'fails: it reads occupied' : 'is repaired'}`;
    case 'axleCount':
      // Trains entering and leaving say what it counted.
      if (r.cause === 'disturbed') return `${r.section}'s axle counter loses its count`;
      return r.cause === 'reset' ? `${r.section}'s axle counter is reset to zero` : null;
    case 'hiding':
      return `fault ${String(r.fault)} ${r.hiding ? 'hides something' : 'hides nothing now'}`;
    case 'fault':
      return `fault ${r.fault.kind} ${r.phase === 'begin' ? 'begins' : 'ends'}${r.train === undefined ? '' : ` on train ${r.train}`}${r.ignored === undefined ? '' : `, and does nothing: ${r.ignored}`}`;
    case 'incident':
      return `INCIDENT: ${JSON.stringify(r)}`;
  }
}

function areaLine(event: InterlockingEvent, before: AreaState, starts: number): string | null {
  switch (event.type) {
    case 'started': {
      if (starts === 1) return 'started: it knows nothing until the field reports';
      const kept = Object.keys(before.routes).join(', ') || 'none';
      return `started again from its journal, with routes ${kept}: every signal to danger, every section and points unknown`;
    }
    case 'indicated':
      // What the area learned: the plant's lines already say it.
      return null;
    case 'indicationsLost':
      return `hasn't heard of ${event.ids.join(', ')}: unknown now`;
    case 'routeSet':
      return `route ${event.route} set and locked`;
    case 'signalCleared':
      return `route ${event.route} proven clear: its signal may show proceed`;
    case 'routeCancelled':
      return event.approachLocked
        ? `route ${event.route} cancelled, approach locked until its timer runs out`
        : `route ${event.route} cancelled`;
    case 'sectionReleased':
      return `route ${event.route} releases ${event.section} behind the train`;
    case 'overlapReleased':
      return `route ${event.route} releases its overlap`;
    case 'routeReleased':
      return `route ${event.route} released: it holds nothing more`;
    case 'sectionSuspect':
      return `suspects ${event.section} (${event.why}${event.train === undefined ? '' : `, ${event.train}`}): it counts as occupied`;
    case 'suspicionCleared':
      return `believes ${event.section} again (${event.why})`;
    case 'trainSeenIn':
      return `hears ${event.train} in ${event.section}, which it had taken for one nothing came into`;
    case 'fringeLocked':
      return `locks ${event.by}'s overlap for route ${event.route}`;
    case 'fringeReleased':
      return `releases ${event.by}'s overlap for route ${event.route}`;
    case 'fringeHeld':
      return `hears ${event.by} holds the overlaps of ${event.routes.map((r) => r.route).join(', ') || 'none'}`;
    case 'fringeRefused':
      return `route ${event.route}'s overlap refused: it conflicts with ${event.with}`;
    case 'trainRegistered':
      return event.sections === undefined
        ? `registers train ${event.train} at signal ${event.berth}`
        : `registers train ${event.train} on signal ${event.berth}'s approach, locking ${event.sections.join(', ')}`;
    case 'trainResumed':
      return `takes train ${event.train} up again in route ${event.route}, from ${event.section}`;
    case 'trainLockReleased':
      return `releases ${event.section} behind train ${event.train}`;
    case 'trainAccepted':
      return `accepts train ${event.train} from ${event.from} at signal ${event.at}`;
    case 'authorityGranted':
      return `grants train ${event.train} authority over ${event.routes.map((r) => r.route).join(', ')}`;
    case 'authorityShortened':
      return `shortens train ${event.train}'s authority`;
    case 'shorteningRefused':
      return `train ${event.train} can't stop short: its authority stands`;
    case 'authorityAcknowledged':
      return `train ${event.train} holds its shortened authority`;
    case 'emergencyStopped': {
      const { cause } = event;
      const what = 'section' in cause ? cause.section : `points ${cause.points}`;
      return `stops train ${event.train} at once: ${what} ${cause.why} ahead of it`;
    }
    case 'emergencyLifted':
      return `lifts train ${event.train}'s emergency stop: its authority is clear again`;
    case 'trainStopped':
      return `train ${event.train} stands in ${event.route}`;
    case 'trainLeft':
      return `train ${event.train} has left`;
    case 'authorityLapsed':
      return `train ${event.train}'s authority lapses unrenewed`;
  }
}

function refusalText(reply: { readonly refusal: Refusal }): string {
  const r = reply.refusal;
  switch (r.reason) {
    case 'conflict':
      return `conflicts with ${r.with}`;
    case 'pointsLocked':
      return `points ${r.points} locked by ${r.by}`;
    case 'pointsOccupied':
      return `points ${r.points} occupied`;
    case 'pointsUnknown':
      return `points ${r.points} not detected`;
    default:
      return r.reason;
  }
}
