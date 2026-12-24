// Whether the plant's process keeps its ticks (milestone 7, T5). The plant steps every 100 ms, and a
// process kept busy, by the panel or anything else, steps late: the trains then move in jumps, and
// lamps and cabs hear their commands late. So it says each minute how many ticks there were and how
// many came late.
import type { Plant } from 'signal-box';
import type { Log } from './log.ts';

/** The plant's tick, in ms. */
export const TICK_MS = 100;
/** How late a tick may come before it's counted, in ms. */
export const LATE_MS = 200;
/** How often the count is told, in ms. */
const TELL_MS = 60_000;

/** Tells each minute's ticks, as a `ticks` line. Returns a function that tells what's left. */
export function watchTicks(plant: Plant, log: Log): () => void {
  let last: number | undefined;
  let from: number | undefined;
  let count = 0;
  let late = 0;
  let worstMs = 0;
  const tell = (): void => {
    if (count > 0) log.emit('ticks', { count, late, worstMs });
    count = 0;
    late = 0;
    worstMs = 0;
  };
  const stop = plant.field.onTick((at) => {
    from ??= at;
    if (last !== undefined) {
      const by = at - last - TICK_MS;
      count += 1;
      if (by > LATE_MS) late += 1;
      worstMs = Math.max(worstMs, by);
    }
    last = at;
    if (at - from < TELL_MS) return;
    from = at;
    tell();
  });
  return () => {
    stop();
    tell();
  };
}
