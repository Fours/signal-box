// The narrator's story (milestone 7, T4), on a real run's log and on lines written by hand. kill.jsonl
// is the log of docker-compose.cluster.yml with node-2 killed 48 s into the timetable, as
// cluster/compose.ts read it, up to the first train on a route set since.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TimedLine } from '../../cluster/compose.ts';
import { nodeName, Story } from '../../cluster/story.ts';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

function tell(story: Story, lines: readonly TimedLine[]): string[] {
  return lines.flatMap(({ service, text, at, exited }) =>
    exited === undefined ? story.read(service, text, at) : story.exited(service, exited, at),
  );
}

describe('the story of a real kill', () => {
  const lines = read('kill.jsonl')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as TimedLine);
  const story = new Story();
  const said = tell(story, lines);

  it('is the one in the README, from the kill to the first train on a new route', () => {
    const first = said.findIndex((s) => s.includes('node-2 is killed'));
    const last = said.findIndex((s) => s.includes('2W00 passes signal T_S4'));
    expect(first).toBeGreaterThan(0);
    expect(last).toBeGreaterThan(first);
    const told = said.slice(first, last + 1).join('\n');
    expect(read('../../README.md')).toContain(`\n${told}\n`);
  });

  it('knows what the node held, and where each part of it came back', () => {
    expect(story.losses).toHaveLength(1);
    const [loss] = story.losses;
    expect(loss?.node).toBe('node-2');
    expect([...(loss?.held ?? [])].sort()).toEqual(['area/single', 'dispatcher/main', 'train/u2']);
    expect([...(loss?.back.keys() ?? [])].sort()).toEqual([...(loss?.held ?? [])].sort());
    for (const { node, at } of loss?.back.values() ?? []) {
      expect(node).not.toBe('node-2');
      expect(at - (loss?.at ?? 0)).toBeLessThan(15_000);
    }
  });

  it('has nothing in it that should never happen, and leaves out the harmless failed starts', () => {
    expect(story.problems).toEqual([]);
    expect(lines.some((l) => l.text.includes('could not start dispatcher'))).toBe(true);
    expect(said.join('\n')).not.toMatch(/error|undefined|null|\[object/);
  });
});

describe('the story', () => {
  /** A story with a node running the single line, and a train on it, and how to add to it. */
  function begun() {
    const story = new Story();
    const say = (service: string, ev: string, at: number, fields: object = {}) =>
      story.read(service, JSON.stringify({ ev, ...fields }), at).map((s) => s.slice(9));
    const areas = [
      { id: 'junction', name: 'Junction' },
      { id: 'single', name: 'Single line' },
    ];
    say('plant', 'run', 0, { areas });
    for (const node of ['node-1', 'node-2', 'plant']) say(node, 'up', 0);
    say('plant', 'timetable', 0);
    say('plant', 'trainPlaced', 0, { train: 'u1', headcode: '1T01', area: 'junction' });
    say('node-2', 'entityStarted', 0, { entity: 'area/single' });
    say('node-1', 'entityStarted', 0, { entity: 'train/u1' });
    say('plant', 'trainMoving', 0, { train: 'u1', headcode: '1T01', area: 'junction' });
    const journaled = (node: string, at: number, event: object) =>
      say(node, 'journaled', at, { stream: 'area-network-single', event });
    return { story, say, journaled };
  }
  const gone = { address: 'node-2:2563', uid: 1, reachable: false };

  it('starts each sentence with the seconds since the first line', () => {
    const story = new Story();
    story.read('plant', '{"ev":"run","areas":[]}', 10_000);
    expect(story.read('node-1', '{"ev":"leaving"}', 12_340)).toEqual([
      '   2.3s  node-1 is told to stop. It hands over what it runs first.',
    ]);
  });

  it('learns of a kill from the other nodes if it missed the container’s exit, and tells it once', () => {
    const { story, say } = begun();
    expect(say('node-1', 'reachability', 5_000, gone)).toEqual([
      'node-2 has stopped answering. It ran the single line’s interlocking.',
    ]);
    expect(say('plant', 'reachability', 5_100, gone)).toEqual([]);
    expect(say('node-1', 'memberDown', 10_000, gone)).toHaveLength(1);
    expect(say('plant', 'memberDown', 10_000, gone)).toEqual([]);
    expect(story.losses.map((l) => l.at)).toEqual([5_000]);
  });

  it('tells a handover as a move, not a loss', () => {
    const { story, say } = begun();
    say('node-2', 'leaving', 1_000);
    say('node-2', 'entityStopped', 1_000, { entity: 'area/single' });
    expect(say('node-1', 'entityStarted', 1_010, { entity: 'area/single' })).toEqual([
      'The single line’s interlocking moves from node-2 to node-1.',
    ]);
    expect(story.exited('node-2', 0, 1_200)).toEqual(['   1.2s  node-2 has stopped.']);
    expect(story.losses).toEqual([]);
  });

  it('tells a moving train that brakes for want of its computer from one already standing', () => {
    const { say } = begun();
    const held = { train: 'u1', headcode: '1T01', held: true };
    expect(say('plant', 'cabHeld', 1, held)[0]).toMatch(/^1T01 brakes on its own/);
    expect(say('plant', 'cabHeld', 2, { ...held, held: false })).toEqual([
      '1T01 is driven again, by its computer on node-1.',
    ]);
    const stands = { train: 'u1', headcode: '1T01', area: 'single' };
    expect(say('plant', 'trainStanding', 3, stands)).toEqual([
      '1T01 comes to a stand at the single line.',
    ]);
    expect(say('plant', 'cabHeld', 4, held)[0]).toMatch(/so its brakes stay on\.$/);
  });

  it('tells how far a train may run, by each kind of end', () => {
    const { journaled } = begun();
    const granted = (end: object) =>
      journaled('node-2', 1, { type: 'authorityGranted', train: 'u1', end });
    expect(granted({ signal: 'L_S1' })).toEqual([
      'The single line lets 1T01 run as far as signal L_S1.',
    ]);
    expect(granted({ boundary: 'J_S9', next: 'junction' })).toEqual([
      'The single line lets 1T01 run as far as signal J_S9, where the junction begins.',
    ]);
    expect(granted({ joint: 'J_J7' })).toEqual([
      'The single line lets 1T01 run as far as the edge of the railway, at J_J7.',
    ]);
  });

  it('tells a refusal once until the route is set', () => {
    const { say, journaled } = begun();
    const refused = (reply: unknown) =>
      say('node-2', 'refused', 1, { working: '1T01', route: 'L_S8-L_S2', reply });
    const conflict = { ok: false, refusal: { reason: 'conflict', with: 'L_S1-L_S3' } };
    expect(refused(conflict)[0]).toContain(
      'conflicts with the one from signal L_S1 to signal L_S3',
    );
    expect(refused(null)).toEqual([]);
    expect(journaled('node-2', 2, { type: 'routeSet', route: 'L_S8-L_S2' })).toHaveLength(1);
    expect(refused(null)[0]).toContain('no answer came in time');
  });

  it('tells the stops and the lapses', () => {
    const { journaled } = begun();
    const told = (type: string) => journaled('node-2', 1, { type, train: 'u1' })[0];
    expect(told('emergencyStopped')).toMatch(/stops 1T01 at once/);
    expect(told('emergencyLifted')).toMatch(/lets 1T01 go on/);
    expect(told('authorityLapsed')).toMatch(/^1T01’s permission to move has run out/);
    expect(told('sectionReleased')).toBeUndefined();
  });

  it('keeps as problems an incident, a failed actor, two writers at once, and the plant’s end', () => {
    const { story, say } = begun();
    expect(say('plant', 'incident', 1, { kind: 'collision' })[0]).toContain('INCIDENT');
    say('node-1', 'failed', 2, { path: '/system/x' });
    say('node-1', 'log', 3, { level: 'error', msg: 'x', error: { name: 'JournalConflictError' } });
    say('plant', 'runOver', 4, { why: 'its clock is out' });
    story.exited('plant', 1, 5);
    expect(story.problems).toHaveLength(5);
  });

  it('passes on what a process says in words, which is why it can’t run, and none of Postgres’s', () => {
    const { story } = begun();
    expect(story.read('plant', 'The database has a run in it already', 1)).toEqual([
      '   0.0s  plant says: The database has a run in it already',
    ]);
    expect(story.read('postgres', 'LOG: ready', 1)).toEqual([]);
  });
});

it('names a node by its address', () => {
  expect(nodeName('node-2:2563')).toBe('node-2');
  expect(nodeName('node-2')).toBe('node-2');
});
