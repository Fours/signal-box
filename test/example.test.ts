// The example, `npm run example`: the outcome narrated, with and without a restart. CI also runs
// it as the README writes it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDuration } from '../examples/duration.ts';
import { runOutcome } from '../examples/outcome/outcome.ts';

const layoutJson: unknown = JSON.parse(
  readFileSync(new URL('../layouts/double-junction.json', import.meta.url), 'utf8'),
);

async function run(restartAtMs?: number) {
  const lines: string[] = [];
  const result = await runOutcome({
    layoutJson,
    ...(restartAtMs === undefined ? {} : { restartAtMs }),
    log: (line) => lines.push(line),
  });
  return { result, log: lines.join('\n') };
}

describe('the example', () => {
  it('runs the outcome with no incident, narrating each step', async () => {
    const { result, log } = await run();
    expect(result).toEqual({ incidents: [], restarts: 0, routes: ['S3-S6'], trainGone: true });
    for (const step of [
      'route S1-S4 set and locked',
      'points P1 start moving to reverse',
      'points P1 detected reverse',
      'signal S1 shows proceed',
      'refused: conflicts with S1-S4',
      'route S1-S4 releases T2 behind the train',
      'route S1-S4 released',
      'train A leaves the layout at J15',
      'route S3-S6 set and locked',
      'signal S3 shows proceed',
    ]) {
      expect(log).toContain(step);
    }
    expect(log).not.toContain('restarts');
  });

  it('restarts the area at 40 s, and the signal ahead of the train clears again', async () => {
    const { result, log } = await run(40_000);
    expect(result).toEqual({ incidents: [], restarts: 1, routes: ['S3-S6'], trainGone: true });
    const after = log.slice(log.indexOf('area dj restarts'));
    expect(after).toMatch(/started again from its journal, with routes S1-S4, S4-J15/);
    expect(after).toMatch(
      /fresh indications[\s\S]*signal S4 shows danger[\s\S]*signal S4 shows proceed/,
    );
  });

  it('reads durations, and refuses anything else', () => {
    expect(parseDuration('40s')).toBe(40_000);
    expect(parseDuration('1.5s')).toBe(1_500);
    expect(parseDuration('250ms')).toBe(250);
    expect(parseDuration('2m')).toBe(120_000);
    expect(parseDuration('900')).toBe(900);
    expect(() => parseDuration('forty')).toThrow(RangeError);
  });
});
