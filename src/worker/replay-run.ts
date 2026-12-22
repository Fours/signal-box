// A replayed Rehearsal run in the site's worker (milestone 4, "Replay on the panel", and decision
// 0020): a line run on the railway's scenario with samples on, or a recorded run fetched, then each
// moment the panel asks for drawn from its history by `replayOf`. It names no worker globals: the
// worker's shell hands it how to post and how to fetch, so it runs under Vitest as in the browser.
import { replay, scenario, type History } from '@kylewillett/troupe/rehearsal';
import {
  codeOf,
  railwayNamed,
  RUN_MS,
  railwayScenarioOptions,
  readLine,
  timingsOf,
  type LineSummary,
} from '../rehearsal/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import type { FromWorker, ReplayMark, Replayed, ToWorker } from './protocol.js';
import { recordedRunOf } from './recorded.js';
import { whereOf } from './where.js';
import { replayOf, rulesOf, violationsOf, type Replay, type RulesKept } from './replay.js';

/** How often a replay says how far it has run, in ms of simulation time. */
export const PROGRESS_EVERY_MS = 10_000;

export interface ReplayRunOptions {
  /**
   * The timetable the hunt rehearses on its layout: `network-rush` once through, or Little
   * Railway's, which goes round for as long as the run does. Only that railway's lines play.
   */
  readonly plan: TimetablePlan;
  readonly post: (message: FromWorker) => void;
  /** Fetches a recorded run's JSON. In the worker, `fetch(url).then((r) => r.json())`. */
  readonly fetchJson: (url: string) => Promise<unknown>;
  /** The site's commit, so a line from another says it may not reproduce. Default none. */
  readonly version?: string;
}

export interface ReplayRun {
  /** Takes `replay`, `recorded`, and `viewAt` while one is playing. Ignores anything else. */
  receive(message: ToWorker): void;
  /** Whether a replayed run is ready to draw, or on its way: `viewAt` is for it. */
  playing(): boolean;
  /** Stops playing: what's on its way is dropped, and `viewAt` is the live run's again. */
  end(): void;
}

/** The message for anything thrown, in words. */
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Each railway the site plays lines on: its name, and its page. */
const PAGES: Readonly<Record<string, { readonly name: string; readonly page: string }>> = {
  network: { name: 'the demo network', page: '/' },
  'little-railway': { name: 'Little Railway', page: '/little-railway/' },
};

/**
 * Refuses a line found on another railway than the plan's: its seed and its faults mean nothing
 * here (milestone 6, T8).
 * @throws RangeError saying which railway it's from, and where it plays.
 */
function onlyFrom(plan: TimetablePlan, line: LineSummary): void {
  const from = railwayNamed(line.scenarioVersion);
  if (from === plan.layout.id) return;
  const its = PAGES[from];
  throw new RangeError(
    its === undefined
      ? `It's from ${from}, a railway this site doesn't have.`
      : `It's from ${its.name}, so it plays at ${its.page}, not here.`,
  );
}

/**
 * What the panel plays a run with, from its history. A recorded run's own violation, the one it
 * was recorded for, stays a violation even where the site's invariants now mark it a stated limit,
 * keeping their why: a recording shows what failed then (milestone 4, T9). A recorded run's
 * journals are read with the `rules` its areas kept, its bug's; a line's, with the sound ones. Each
 * is judged on the timings its line was found on, as the hunt judged it (milestone 5, T9).
 */
function replayedOf(
  plan: TimetablePlan,
  history: History,
  line: LineSummary & { readonly text: string },
  rest: Pick<Replayed, 'recorded' | 'reproduced' | 'message' | 'otherCode'>,
  rules?: RulesKept,
): { replay: Replay; replayed: Replayed } {
  const r = replayOf(history, plan, rules);
  const found = violationsOf(history, plan, timingsOf(line.scenarioVersion), rules);
  const own = line.violation;
  const recordedFor = (v: (typeof found)[number]): boolean =>
    rest.recorded !== null &&
    own !== undefined &&
    v.invariant === own.invariant &&
    v.message === own.message;
  const violations = found.filter((v) => v.expected === undefined || recordedFor(v));
  const expected = found.filter((v) => v.expected !== undefined && !recordedFor(v));
  const marks: ReplayMark[] = [
    ...r.marks,
    ...violations.map((v) => ({
      at: v.at,
      kind: 'violation' as const,
      text: `${v.invariant}: ${v.message}`,
    })),
  ].sort((a, b) => a.at - b.at);
  const span = r.span ?? { from: 0, to: 0 };
  // A shrunk run ends soon after its violation, which can fall after its last sample, a second
  // apart: the span runs on to it, so the panel stops there, with the trains where they were by
  // then.
  const to = Math.max(r.railwayAt(span.to), ...violations.map((v) => v.at));
  const first = violations[0];
  return {
    replay: r,
    replayed: {
      line: line.text,
      seed: line.seed,
      mode: line.mode,
      plan: line.plan as unknown as Replayed['plan'],
      from: r.railwayAt(span.from),
      to,
      violations,
      where: first === undefined ? null : whereOf(plan.layout, first, r.viewAt(r.timeAt(first.at))),
      expected,
      marks,
      recordedViolation: line.violation ?? null,
      ...rest,
    },
  };
}

/**
 * A replayer, idle until it's given a line or a recorded run.
 * @throws TypeError if `post` or `fetchJson` isn't a function.
 */
export function createReplayRun(options: ReplayRunOptions): ReplayRun {
  const { plan, post, fetchJson, version } = options;
  for (const [name, f] of Object.entries({ post, fetchJson })) {
    if (typeof f !== 'function') throw new TypeError(`${name} must be a function`);
  }
  // Each replay asked for gets the next number, so one that ends after a later one started, or
  // after the visitor went back to live, is dropped.
  let asked = 0;
  let current: Replay | null = null;
  let going = false;

  const ready = (n: number, replay: Replay, replayed: Replayed): void => {
    if (n !== asked) return;
    current = replay;
    post({ type: 'replayed', ...replayed });
  };
  const failed = (n: number, error: unknown): void => {
    if (n !== asked) return;
    going = false;
    post({ type: 'replayFailed', message: words(error) });
  };

  const fromLine = async (n: number, text: string): Promise<void> => {
    const line = { ...readLine(text), text: text.trim() };
    onlyFrom(plan, line);
    const untilMs = line.untilMs ?? RUN_MS;
    const opts = railwayScenarioOptions({
      layout: plan.layout,
      timetable: plan,
      // With every kind of fault the world has, the lies among them, so any line replays: `heavy`
      // declares them all. A replay draws nothing, so the mix changes nothing else.
      mix: 'heavy',
      mode: line.mode,
      samples: true,
      // On the timings the line was found on, as its version names them.
      timings: timingsOf(line.scenarioVersion),
      ...(version === undefined ? {} : { version }),
    });
    const build = opts.world;
    const s = scenario({
      ...opts,
      ...(build === undefined
        ? {}
        : {
            world: (ctx) => {
              const world = build(ctx);
              const tell = (): void => {
                if (n === asked) {
                  post({ type: 'replaying', doneMs: ctx.scheduler.now(), untilMs });
                }
                ctx.scheduler.setTimer(tell, PROGRESS_EVERY_MS);
              };
              ctx.scheduler.setTimer(tell, PROGRESS_EVERY_MS);
              return world;
            },
          }),
    });
    post({ type: 'replaying', doneMs: 0, untilMs });
    const result = await replay(s, line.text);
    if (result.run === undefined) throw new Error(result.message);
    const lineCode = codeOf(line.scenarioVersion);
    const otherCode = lineCode !== undefined && lineCode !== codeOf(version) ? lineCode : null;
    const { replay: r, replayed } = replayedOf(plan, result.run.history, line, {
      recorded: null,
      reproduced: result.reproduced,
      message: result.message,
      otherCode,
    });
    ready(n, r, replayed);
  };

  const fromRecording = async (n: number, url: string): Promise<void> => {
    const run = recordedRunOf(await fetchJson(url));
    const line = { ...readLine(run.line), text: run.line };
    onlyFrom(plan, line);
    const { replay: r, replayed } = replayedOf(
      plan,
      run.history,
      line,
      { recorded: run.name, reproduced: run.reproduced, message: run.message, otherCode: null },
      rulesOf(run.bug),
    );
    ready(n, r, replayed);
  };

  return {
    receive(message) {
      if (message.type === 'replay' || message.type === 'recorded') {
        asked += 1;
        const n = asked;
        current = null;
        going = true;
        const started =
          message.type === 'replay' ? fromLine(n, message.line) : fromRecording(n, message.url);
        started.catch((error: unknown) => {
          failed(n, error);
        });
        return;
      }
      if (message.type !== 'viewAt' || current === null) return;
      const view = current.viewAt(current.timeAt(message.at));
      if (view !== null) post({ type: 'past', ask: message.ask, view });
    },
    playing: () => going,
    end() {
      asked += 1;
      current = null;
      going = false;
    },
  };
}
