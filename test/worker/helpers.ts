// The live run under Vitest: a fake real clock that a test moves by hand, Node's turn, and every
// message the run posts kept in order.
import {
  createLiveRun,
  type FromWorker,
  type LiveRunOptions,
  type PanelView,
} from '../../src/worker/index.js';
import { timetable } from '../dispatcher/helpers.js';

export const plan = timetable('network-hour');

export function liveSetup(options: Partial<LiveRunOptions> = {}) {
  const posted: FromWorker[] = [];
  let real = 1_000;
  const run = createLiveRun({
    plan,
    post: (message) => posted.push(message),
    now: () => real,
    turn: () => new Promise((resolve) => setImmediate(resolve)),
    ...options,
  });
  const current = () => {
    const c = run.current();
    if (c === null) throw new Error('No run is going');
    return c;
  };
  return {
    run,
    posted,
    current,
    /** Virtual time on the run's scheduler. */
    virtual: () => current().scheduler.now(),
    /** Moves the fake real clock on by `ms`, then paces. */
    async pace(ms: number): Promise<void> {
      real += ms;
      await run.pace();
    },
    /** Paces with real gaps of `cuts`, in turn, until virtual time reaches `until`. */
    async paceUntil(until: number, cuts: readonly number[]): Promise<void> {
      for (let i = 0; current().scheduler.now() < until; i += 1) {
        real += cuts[i % cuts.length] ?? 16;
        await run.pace();
      }
    },
    views: (): PanelView[] => posted.flatMap((m) => (m.type === 'view' ? [m.view] : [])),
    lastView(): PanelView {
      const views = posted.flatMap((m) => (m.type === 'view' ? [m.view] : []));
      const last = views.at(-1);
      if (last === undefined) throw new Error('No view posted');
      return last;
    },
    log: () => posted.flatMap((m) => (m.type === 'log' ? m.entries : [])),
  };
}
