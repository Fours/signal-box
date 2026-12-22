// Loading a timetable: every check rejects a timetable that breaks it, naming the working or the
// train it's about, and a good one loads, laid out on its layout.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLayout } from '../../src/layout/index.js';
import type { TimetableProblem } from '../../src/timetable/index.js';
import { loadTimetable, TimetableError } from '../../src/timetable/index.js';
import { timetableJson } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';

const network = builtIn('network');

type Json = Record<string, unknown> & {
  trains: Record<string, unknown>[];
  workings: (Record<string, unknown> & { routes: string[]; calls: Record<string, unknown>[] })[];
};

/** The one-trip fixture, changed by `edit`. */
function edited(edit: (json: Json) => void): Json {
  const json = structuredClone(timetableJson('one-trip')) as Json;
  edit(json);
  return json;
}

function problems(json: unknown, layout = network): TimetableProblem[] {
  try {
    loadTimetable(json, layout);
  } catch (error) {
    if (error instanceof TimetableError) return [...error.problems];
    throw error;
  }
  return [];
}

const [arrive, depart] = [0, 1];

/** A working of the edited JSON, which the fixture has. */
function w(json: Json, i: number): Json['workings'][number] {
  const found = json.workings[i];
  if (found === undefined) throw new Error(`No working ${String(i)}`);
  return found;
}

describe('loadTimetable', () => {
  it('loads the built-in timetable, laid out on the network', () => {
    const plan = loadTimetable(timetableJson('network-hour'), network);
    expect(plan.workings.size).toBe(12);
    expect(plan.trains.size).toBe(8);
    expect(plan.chains.get('u1')).toEqual(['1T01', '2W01']);
    expect(plan.singleLines.map((l) => l.id)).toEqual(['SL1', 'SL2']);
    // In timetable order: by when each is due, then by its place in the file.
    expect([...plan.workings.keys()].slice(0, 3)).toEqual(['1T01', '2W00', '2W01']);
    const trip = plan.workings.get('1T01');
    expect(trip).toMatchObject({
      dueMs: 0,
      end: 'T_J6',
      forms: '2W01',
      formedBy: null,
      signals: ['J_S1', 'J_S2', 'L_S7', 'L_S1', 'L_S3', 'T_S7', null],
    });
    expect(plan.workings.get('2W01')?.formedBy).toBe('1T01');
    expect(trip?.path.slice(0, 2)).toEqual([
      { section: 'J_T2', direction: 'up' },
      { section: 'J_T3', direction: 'up' },
    ]);
  });

  it('loads the fixtures', () => {
    for (const name of ['one-trip', 'diamond', 'crossing']) {
      expect(problems(timetableJson(name)), name).toEqual([]);
    }
  });

  it.each<[string, (json: Json) => void, TimetableProblem]>([
    [
      'runs on another layout',
      (j) => {
        j.layout = 'terminus';
      },
      { object: 'timetable', message: 'runs on layout terminus, not network' },
    ],
    [
      'runs a train that is not listed',
      (j) => {
        w(j, arrive).train = 'zz';
      },
      { object: 'working 1T01', message: "runs train zz, which isn't listed" },
    ],
    [
      'runs over a route the layout lacks',
      (j) => {
        w(j, arrive).routes[2] = 'L_S7-L_S9';
      },
      {
        object: 'working 1T01',
        message: "runs over route L_S7-L_S9, which the layout doesn't have",
      },
    ],
    [
      'has a route that does not start where the one before ends',
      (j) => {
        w(j, arrive).routes.splice(1, 1);
      },
      {
        object: 'working 1T01',
        message: 'route L_S7-L_S1 starts at L_S7, but J_S1-J_S2 before it ends at J_S2',
      },
    ],
    [
      'enters at a joint that is not the edge behind its first signal',
      (j) => {
        w(j, arrive).starts = { enters: 'J_J7', at: 0 };
      },
      {
        object: 'working 1T01',
        message:
          "enters at J_J7, which isn't the edge of the layout behind J_S1, where its first route starts",
      },
    ],
    [
      'enters at buffers',
      (j) => {
        w(j, arrive).starts = { enters: 'T_J6', at: 0 };
      },
      {
        object: 'working 1T01',
        message:
          "enters at T_J6, which isn't the edge of the layout behind J_S1, where its first route starts",
      },
    ],
    [
      'stands at a signal its first route does not start at',
      (j) => {
        w(j, depart).starts = { standsAt: 'T_S4', at: 0 };
      },
      { object: 'working 2W01', message: 'stands at T_S4, but its first route starts at T_S3' },
    ],
    [
      'starts on a section too short for its train',
      (j) => {
        j.trains[0] = { ...j.trains[0], length: 390 };
      },
      {
        object: 'working 1T01',
        message:
          'starts on J_T1, 400 m long, too short for train u1, 390 m long, to stand 20 m short of J_S1',
      },
    ],
    [
      'ends short of the edge without forming another working',
      (j) => {
        w(j, depart).routes.pop();
      },
      { object: 'working 2W01', message: "ends at J_S8, which isn't the edge of the layout" },
    ],
    [
      'forms a working that is not listed',
      (j) => {
        w(j, arrive).forms = '2W09';
      },
      { object: 'working 1T01', message: "forms 2W09, which isn't listed" },
    ],
    [
      'forms a working but ends at the edge',
      (j) => {
        w(j, depart).forms = '1T01';
      },
      { object: 'working 2W01', message: 'forms 1T01, but ends at J_J7, not a buffer stop' },
    ],
    [
      'forms a working another train runs',
      (j) => {
        j.trains.push({ ...j.trains[0], id: 'u2' });
        w(j, depart).train = 'u2';
      },
      { object: 'working 1T01', message: 'forms 2W01, which train u2 runs, not u1' },
    ],
    [
      'forms a working that does not start facing back where it ends',
      (j) => {
        w(j, depart).starts = { enters: 'J_J1', at: 0 };
        w(j, depart).routes = ['J_S1-J_S4', 'J_S4-J_J15'];
      },
      {
        object: 'working 1T01',
        message: "forms 2W01, which doesn't start standing on T_T5 facing back",
      },
    ],
    [
      'calls at a signal off its path',
      (j) => {
        w(j, arrive).calls.push({ signal: 'J_S4', dwell: 10 });
      },
      { object: 'working 1T01', message: "calls at J_S4, which isn't on its path" },
    ],
    [
      'calls at a signal the layout lacks',
      (j) => {
        w(j, arrive).calls.push({ signal: 'NOPE', dwell: 10 });
      },
      { object: 'working 1T01', message: "calls at NOPE, which isn't on its path" },
    ],
    [
      'calls at one signal twice',
      (j) => {
        w(j, arrive).calls.push({ signal: 'L_S3', dwell: 10 });
      },
      { object: 'working 1T01', message: 'calls at L_S3 more than once' },
    ],
    [
      'gives a train a second working while it runs one',
      (j) => {
        j.workings.push({ ...w(j, arrive), headcode: '1T09', calls: [] });
        w(j, 2).routes = ['J_S1-J_S4', 'J_S4-J_J15'];
        delete w(j, 2).forms;
      },
      {
        object: 'working 1T09',
        message:
          "runs train u1 while 1T01 does: a train's later workings must each be formed by the one before",
      },
    ],
    [
      'has a working formed by two others',
      (j) => {
        j.workings.push({ ...w(j, arrive), headcode: '1T09' });
      },
      { object: 'working 2W01', message: 'is formed by 1T01 and 1T09' },
    ],
    [
      "has a train's workings form each other in a loop",
      (j) => {
        w(j, arrive).starts = { standsAt: 'J_S1', at: 0 };
        w(j, depart).forms = '1T01';
      },
      {
        object: 'working 1T01',
        message: "is one of train u1's workings, which form each other in a loop",
      },
    ],
    [
      'lists a train twice',
      (j) => {
        j.trains.push({ ...j.trains[0] });
      },
      { object: 'train u1', message: 'is listed more than once' },
    ],
    [
      'lists a working twice',
      (j) => {
        j.workings.push(w(j, depart));
      },
      { object: 'working 2W01', message: 'is listed more than once' },
    ],
    [
      'has a call with a negative dwell',
      (j) => {
        w(j, arrive).calls[0] = { signal: 'L_S3', dwell: -1 };
      },
      { object: 'working 1T01', message: 'calls[0].dwell: must be at least 0' },
    ],
    [
      'has a train with no length',
      (j) => {
        j.trains[0] = { ...j.trains[0], length: 0 };
      },
      { object: 'train u1', message: expect.stringMatching(/^length: /) as string },
    ],
    [
      'has a train whose emergency brake is weaker than its service brake (milestone 5, T6)',
      (j) => {
        j.trains[0] = { ...j.trains[0], emergencyBraking: 0.5 };
      },
      {
        object: 'train u1',
        message: 'has an emergencyBraking of 0.5 m/s², below its braking of 0.7 m/s²',
      },
    ],
    [
      'has a train with no emergency rate (milestone 5, T6)',
      (j) => {
        const first = { ...j.trains[0] };
        delete first['emergencyBraking'];
        j.trains[0] = first;
      },
      { object: 'train u1', message: expect.stringMatching(/^emergencyBraking: /) as string },
    ],
    [
      'has an id that is not kebab-case',
      (j) => {
        j.id = 'One Trip';
      },
      { object: 'timetable', message: 'id: must be kebab-case' },
    ],
  ])('rejects a timetable that %s', (_, edit, problem) => {
    expect(problems(edited(edit))).toContainEqual(problem);
  });

  it('throws one TimetableError with every problem, by name', () => {
    const json = edited((j) => {
      w(j, arrive).routes[2] = 'L_S7-L_S9';
      w(j, depart).routes.pop();
    });
    expect(() => loadTimetable(json, network)).toThrow(
      new TimetableError('one-trip', [
        {
          object: 'working 1T01',
          message: "runs over route L_S7-L_S9, which the layout doesn't have",
        },
        { object: 'working 2W01', message: "ends at J_S8, which isn't the edge of the layout" },
      ]),
    );
    expect(() => loadTimetable(json, network)).toThrow(
      /^Timetable one-trip has 2 problems:\n {2}- working 1T01: /,
    );
    expect(() => loadTimetable({ id: 3 }, network)).toThrow(
      /^Timetable \(no id\) has \d+ problems/,
    );
    expect(() =>
      loadTimetable(
        edited((j) => {
          j.layout = 'x';
        }),
        network,
      ),
    ).toThrow(/^Timetable one-trip has 1 problem:/);
  });
});

describe('a repeating timetable', () => {
  it('loads with how often it repeats, and one that runs once has none', () => {
    expect(loadTimetable(timetableJson('network-hour'), network).repeatsMs).toBe(3_600_000);
    expect(loadTimetable(timetableJson('one-trip'), network).repeatsMs).toBeNull();
    const json = edited((j) => {
      j.repeatsEvery = 1800;
    });
    expect(problems(json)).toEqual([]);
  });

  it.each<[string, (json: Json) => void, TimetableProblem]>([
    [
      'has a working that starts when the next cycle does',
      (j) => {
        j.repeatsEvery = 600;
        w(j, depart).starts = { standsAt: 'T_S3', at: 600 };
      },
      {
        object: 'working 2W01',
        message: 'starts at 600 s, not before the timetable repeats, every 600 s',
      },
    ],
    [
      'has a working that starts after the next cycle does',
      (j) => {
        j.repeatsEvery = 600;
        w(j, arrive).starts = { enters: 'J_J1', at: 900 };
      },
      {
        object: 'working 1T01',
        message: 'starts at 900 s, not before the timetable repeats, every 600 s',
      },
    ],
    [
      // Every timetable's last working of a train must leave at an edge, so a cycle leaves
      // nothing behind: the end check holds for repeating timetables too.
      'leaves a train behind at the end of a cycle',
      (j) => {
        j.repeatsEvery = 3600;
        delete w(j, arrive).forms;
        j.workings.pop();
      },
      { object: 'working 1T01', message: "ends at T_J6, which isn't the edge of the layout" },
    ],
    [
      'names a train the way a later cycle names its trains',
      (j) => {
        j.repeatsEvery = 3600;
        j.trains[0] = { ...j.trains[0], id: 'u1_2' };
        w(j, arrive).train = 'u1_2';
        w(j, depart).train = 'u1_2';
      },
      {
        object: 'train u1_2',
        message:
          'has an id ending in _ and a number, as the timetable names its trains from its second cycle on',
      },
    ],
    [
      'repeats every 0 s',
      (j) => {
        j.repeatsEvery = 0;
      },
      { object: 'timetable', message: 'repeatsEvery: Too small: expected number to be >0' },
    ],
  ])('rejects one that %s', (_, edit, problem) => {
    expect(problems(edited(edit))).toContainEqual(problem);
  });

  it('allows a train id ending in a number in a timetable that runs once', () => {
    const json = edited((j) => {
      j.trains[0] = { ...j.trains[0], id: 'u1_2' };
      w(j, arrive).train = 'u1_2';
      w(j, depart).train = 'u1_2';
    });
    expect(problems(json)).toEqual([]);
  });
});

describe('a working that laps', () => {
  const loops = builtIn('little-railway');
  const lapping = (edit: (json: Json) => void): Json => {
    const json = structuredClone(timetableJson('little-railway')) as Json;
    edit(json);
    return json;
  };

  it('loads, running once and for ever, and says it laps', () => {
    const plan = loadTimetable(timetableJson('little-railway'), loops);
    expect(plan.repeatsMs).toBeNull();
    expect([...plan.workings.values()].map((x) => [x.headcode, x.laps])).toEqual([
      ['2B01', true],
      ['1A01', true],
    ]);
    const trip = loadTimetable(timetableJson('one-trip'), network);
    expect([...trip.workings.values()].every((x) => !x.laps)).toBe(true);
  });

  it.each<[string, (json: Json) => void, string]>([
    [
      'does not come back to where it starts',
      (j) => {
        w(j, 0).routes.pop();
      },
      'laps, but ends at S1, not at S2, where it starts',
    ],
    [
      'forms another working',
      (j) => {
        w(j, 0).forms = '2B01';
      },
      'laps, so it never ends, but forms 2B01',
    ],
    [
      'is in a timetable that repeats',
      (j) => {
        j.repeatsEvery = 3600;
      },
      'laps, so it never leaves the railway, but the timetable repeats',
    ],
  ])('is refused when it %s', (_, edit, message) => {
    expect(problems(lapping(edit), loops)).toContainEqual({ object: 'working 1A01', message });
  });

  it('is refused over one route, and over a single line', () => {
    const file = new URL('../../layouts/little-railway.json', import.meta.url);
    const json = JSON.parse(readFileSync(file, 'utf8')) as {
      signals: { id: string }[];
      singleLines?: unknown;
    };
    json.singleLines = [{ id: 'SL1', sections: ['BT3'] }];
    expect(problems(timetableJson('little-railway'), loadLayout(json))).toEqual([
      {
        object: 'working 2B01',
        message: 'laps over single line SL1, which it would never let go',
      },
    ]);
    // With no signal at S4, loop B is one route long.
    json.signals = json.signals.filter((s) => s.id !== 'S4');
    delete json.singleLines;
    const one = lapping((j) => {
      w(j, 1).routes = ['S3-S3'];
    });
    expect(problems(one, loadLayout(json))).toContainEqual({
      object: 'working 2B01',
      message: 'laps over one route, but needs two or more',
    });
  });

  it('is still refused by a working that ends without lapping', () => {
    const json = lapping((j) => {
      delete w(j, 0).laps;
    });
    expect(problems(json, loops)).toEqual([
      { object: 'working 1A01', message: "ends at S2, which isn't the edge of the layout" },
    ]);
  });
});
