// The network example, `npm run example:network`: network-hour on three nodes, narrated, with and
// without a node killed at 20 minutes. CI also runs it as the README writes it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runNetwork, type NetworkRunOptions } from '../examples/network/network.ts';

const read = (file: string): unknown =>
  JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));

async function run(kill?: NetworkRunOptions['kill']) {
  const lines: string[] = [];
  const result = await runNetwork({
    layoutJson: read('layouts/network.json'),
    timetableJson: read('timetables/network-hour.json'),
    ...(kill === undefined ? {} : { kill }),
    log: (line) => lines.push(line),
  });
  return { result, log: lines.join('\n') };
}

describe('the network example', () => {
  it('runs the timetable to its end with no incident, narrating each kind of thing', async () => {
    const { result, log } = await run();
    expect(result).toMatchObject({ incidents: [], killed: null });
    expect(result.ended).toBe(result.workings);
    expect(result.counts.handoffs).toBeGreaterThan(0);
    expect(result.counts.crossings).toBeGreaterThan(0);
    expect(result.counts.turnarounds).toBeGreaterThan(0);
    for (const kind of [
      /dispatcher {2}\S+ \(train u\d\) starts/,
      /sets route J_S1-J_S2/,
      /dispatcher {2}\S+ wants \S+: refused, it conflicts with/,
      /grants train u1 authority to signal J_S2/,
      /extends train u1's authority to boundary signal L_S7, into single/,
      /handoff: accepts train u1 from junction at signal L_S7/,
      /claims single line SL1 for 1T01/,
      /trains u\d and u\d cross at the passing loop/,
      /calls at /,
      /train u\d turns round/,
      /leaves the railway/,
    ]) {
      expect(log).toMatch(kind);
    }
    expect(log).not.toMatch(/INCIDENT|dies/);
  }, 120_000);

  it('kills node-2 at 20 minutes, fails over, and carries on to the end', async () => {
    const { result, log } = await run({ node: 'node-2', atMs: 20 * 60_000 });
    expect(result.incidents).toEqual([]);
    expect(result.ended).toBe(result.workings);
    const killed = result.killed;
    expect(killed?.node).toBe('node-2');
    expect(killed?.at).toBeGreaterThanOrEqual(20 * 60_000);
    expect(killed?.held.length).toBeGreaterThan(0);
    for (const what of killed?.held ?? []) {
      expect(killed?.cameBack[what], what).toMatch(/^(node-1|node-3|gone)$/);
    }
    const after = log.slice(log.indexOf('node-2 dies'));
    expect(after).toMatch(/starts again from its journal/);
    expect(after).toMatch(/is back, on node-[13]/);
    expect(after).toMatch(/everything node-2 held runs on the other two/);
  }, 120_000);

  it('refuses a node the network does not have', async () => {
    await expect(run({ node: 'node-9', atMs: 0 })).rejects.toThrow(RangeError);
  });
});
