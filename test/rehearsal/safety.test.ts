// Milestone 4, T3: the five safety invariants on the plant's record, on hand-written histories of
// the double junction (decision 0019). Each finds what it's for, at the moment it happens, passes
// the near misses, and skips what it doesn't use. noCollision and noPointsUnderTrain find their
// fact from where the trains are and from occupancy, with the plant's incident left out.
//
// The double junction's up main runs T1, S1, T2 (trailing through P3 from its normal leg), T3,
// P1 (facing, normal to T4, reverse to T9), T4, S2, T5. T9 crosses T8 at the diamond X1.
import type { History } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import type { PlantRecord } from '../../src/plant/index.js';
import {
  noCollision,
  noOverrun,
  noPointsUnderTrain,
  noRunThrough,
  noUnsafeAuthority,
  shortestOverlap,
  withLimits,
  type RailwayInvariant,
} from '../../src/rehearsal/index.js';
import { builtIn } from '../plant/helpers.js';
import {
  detected,
  display,
  entered,
  gone,
  history,
  incident,
  lamp,
  lateBraking,
  left,
  moving,
  occupancy,
  placed,
  toSignal,
  UNUSED,
} from './histories.js';

const layout = builtIn('double-junction');

const check = (invariant: RailwayInvariant, records: readonly PlantRecord[]) =>
  invariant.check(history({ records }));

/** Checks the invariant finds the same in the history with every entry it doesn't use mixed in. */
function expectSkipsUnused(invariant: RailwayInvariant, records: readonly PlantRecord[]): void {
  const plain = invariant.check(history({ records }));
  const mixed: History = history({ records, extra: UNUSED });
  expect(invariant.check(mixed)).toEqual(plain);
}

describe('noCollision', () => {
  const invariant = noCollision(layout);
  // A runs up from T2, and B down from T4, until both are on T3.
  const meeting: PlantRecord[] = [
    placed(100, 'A', ['T2'], 'up'),
    placed(100, 'B', ['T4'], 'down'),
    lamp(200, 'S1', 'danger'),
    entered(500, 'B', 'T3', 'down'),
    entered(600, 'A', 'T3', 'up'),
    left(900, 'B', 'T4'),
    left(1_000, 'A', 'T2'),
    entered(1_400, 'B', 'T2', 'down'),
    left(1_500, 'B', 'T3'),
  ];

  it('finds two trains on one section, from the moment both are on it until one leaves', () => {
    expect(check(invariant, meeting)).toEqual([
      {
        invariant: 'noCollision',
        message: 'Trains A and B are on T3 at once',
        time: 600,
        until: 1_500,
        about: { trains: ['A', 'B'], sections: ['T3'] },
      },
    ]);
  });

  it('finds it from where the trains are alone, and the incident with it only once', () => {
    const collided = incident(600, {
      kind: 'collision',
      trains: ['A', 'B'],
      sections: ['T3', 'T3'],
    });
    const withIncident = [...meeting.slice(0, 5), collided, ...meeting.slice(5)];
    expect(check(invariant, withIncident)).toEqual(check(invariant, meeting));
  });

  it('reports a collision the plant recorded where the record puts no two trains together', () => {
    const records = [
      placed(100, 'A', ['T2'], 'up'),
      placed(100, 'B', ['T4'], 'down'),
      incident(300, { kind: 'collision', trains: ['B', 'A'], sections: ['T4', 'T2'] }),
    ];
    expect(check(invariant, records)).toEqual([
      expect.objectContaining({
        time: 300,
        message: 'The plant recorded trains B and A colliding on T2 and T4',
        about: { trains: ['A', 'B'], sections: ['T2', 'T4'] },
      }),
    ]);
  });

  it('finds each pair on its own, and a collision of another pair on the same tick', () => {
    const three = ['A', 'B', 'C'].map((id) => placed(100, id, ['T3'], 'up'));
    expect(check(invariant, three).map((v) => v.message)).toEqual([
      'Trains A and B are on T3 at once',
      'Trains A and C are on T3 at once',
      'Trains B and C are on T3 at once',
    ]);
    const elsewhere = incident(600, {
      kind: 'collision',
      trains: ['D', 'C'],
      sections: ['T7', 'T7'],
    });
    const both = [...meeting.slice(0, 5), elsewhere, ...meeting.slice(5)];
    expect(check(invariant, both).map((v) => [v.time, v.about.trains])).toEqual([
      [600, ['A', 'B']],
      [600, ['C', 'D']],
    ]);
  });

  it("counts a crossing's two sections as one", () => {
    const records = [placed(100, 'A', ['T8'], 'down'), placed(100, 'B', ['T9'], 'up')];
    expect(check(invariant, records)).toEqual([
      expect.objectContaining({ time: 100, about: { trains: ['A', 'B'], sections: ['T8', 'T9'] } }),
    ]);
  });

  it('passes a train entering a section the tick after another leaves it, or on the same tick', () => {
    const after = [
      placed(100, 'A', ['T3'], 'up'),
      placed(100, 'B', ['T2'], 'up'),
      entered(800, 'A', 'T4', 'up'),
      left(1_000, 'A', 'T3'),
      entered(1_100, 'B', 'T3', 'up'),
    ];
    expect(check(invariant, after)).toEqual([]);
    const sameTick = [
      ...after.slice(0, 3),
      entered(1_000, 'B', 'T3', 'up'),
      left(1_000, 'A', 'T3'),
    ];
    expect(check(invariant, sameTick)).toEqual([]);
  });

  it('passes trains that have gone, and one that comes back on the same section', () => {
    const records = [
      placed(100, 'A', ['T5'], 'up'),
      left(800, 'A', 'T5'),
      gone(800, 'A', 'J6'),
      placed(900, 'B', ['T5'], 'down'),
    ];
    expect(check(invariant, records)).toEqual([]);
  });

  it('skips the notes and entries it does not use', () => {
    expectSkipsUnused(invariant, meeting);
  });

  describe('over obstructions', () => {
    const obstruction = (at: number, phase: 'begin' | 'end' = 'begin'): PlantRecord => ({
      at,
      type: 'fault',
      id: 7,
      phase,
      fault: { kind: 'obstruction', section: 'T2', offset: 50 },
    });
    const struck = (at: number) =>
      incident(at, { kind: 'obstructionStruck', train: 'A', section: 'T2', fault: 7 });
    // An obstruction on T2 from 200; A runs up from T1 into T2 at 1 s, and on into T3 at 2 s.
    const through: PlantRecord[] = [
      placed(100, 'A', ['T1'], 'up'),
      obstruction(200),
      entered(1_000, 'A', 'T2', 'up'),
      left(1_500, 'A', 'T1'),
      entered(2_000, 'A', 'T3', 'up'),
    ];

    it('finds a train that ran through an obstruction, and the plant recording it struck', () => {
      expect(check(invariant, through).map((v) => [v.time, v.message, v.about])).toEqual([
        [2_000, 'Train A ran through the obstruction on T2', { trains: ['A'], sections: ['T2'] }],
      ]);
      // The plant's incident for the same strike gives no second violation.
      expect(check(invariant, [...through, struck(2_000)])).toHaveLength(1);
      const stopped = [...through.slice(0, 3), struck(1_400)];
      expect(check(invariant, stopped).map((v) => [v.time, v.message])).toEqual([
        [1_400, 'The plant recorded train A striking the obstruction on T2'],
      ]);
    });

    it('finds a strike the plant recorded that is not the one it found itself', () => {
      // On the tick A ran through fault 7: another train struck it, and A struck another.
      for (const [id, fault] of [
        ['B', 7],
        ['A', 8],
      ] as const) {
        const other = incident(2_000, {
          kind: 'obstructionStruck',
          train: id,
          section: 'T7',
          fault,
        });
        expect(check(invariant, [...through, other]).map((v) => [v.message, v.about])).toEqual([
          ['Train A ran through the obstruction on T2', { trains: ['A'], sections: ['T2'] }],
          [
            `The plant recorded train ${id} striking the obstruction on T7`,
            { trains: [id], sections: ['T7'] },
          ],
        ]);
      }
    });

    it('finds one on the section a train was placed on, turned round on, or entered as it fell', () => {
      const out = entered(2_000, 'A', 'T3', 'up');
      const runs: PlantRecord[][] = [
        // Placed onto a section one already lay on.
        [obstruction(50), placed(100, 'A', ['T2'], 'up'), out],
        // The tick its head came in: the plant moves trains before it drops one.
        [placed(100, 'A', ['T1'], 'up'), entered(1_000, 'A', 'T2', 'up'), obstruction(1_000), out],
        // Behind it until it changed ends, and ahead of it since.
        [
          placed(100, 'A', ['T2'], 'down'),
          obstruction(200),
          { at: 300, type: 'endsChanged', train: 'A', head: 'T2', direction: 'up' },
          out,
        ],
      ];
      for (const records of runs) {
        expect(check(invariant, records).map((v) => [v.time, v.message])).toEqual([
          [2_000, 'Train A ran through the obstruction on T2'],
        ]);
      }
      // One lying on a section the train never came to is nothing to it.
      const far = through.map((r) =>
        r.type === 'fault'
          ? { ...r, fault: { kind: 'obstruction' as const, section: 'T7', offset: 50 } }
          : r,
      );
      expect(check(invariant, far)).toEqual([]);
    });

    it('passes a train standing short of one on its section, and one that ended before it ran on', () => {
      expect(check(invariant, through.slice(0, 3))).toEqual([]);
      const ended = [...through.slice(0, 4), obstruction(1_800, 'end'), through[4] as PlantRecord];
      expect(check(invariant, ended)).toEqual([]);
    });

    it('passes one that appeared after the train entered its section: it may lie behind it', () => {
      const behind = [
        placed(100, 'A', ['T1'], 'up'),
        entered(1_000, 'A', 'T2', 'up'),
        obstruction(1_200),
        entered(2_000, 'A', 'T3', 'up'),
      ];
      expect(check(invariant, behind)).toEqual([]);
    });
  });
});

describe('noPointsUnderTrain', () => {
  const invariant = noPointsUnderTrain(layout);
  // A stands on T3, P1's section, and P1 is thrown under it.
  const under: PlantRecord[] = [
    placed(100, 'A', ['T3'], 'up'),
    occupancy(100, 'T3', true),
    moving(500, 'P1', 'reverse'),
    detected(4_500, 'P1', 'reverse'),
  ];

  it('finds points moving with their section occupied, for as long as they move', () => {
    expect(check(invariant, under)).toEqual([
      {
        invariant: 'noPointsUnderTrain',
        message: 'Points P1 are moving with T3 occupied by A',
        time: 500,
        until: 4_500,
        about: { points: ['P1'], sections: ['T3'], trains: ['A'] },
      },
    ]);
  });

  it('finds it from occupancy alone, and the incident with it only once', () => {
    const recorded = incident(500, { kind: 'pointsMovedUnderTrain', points: 'P1', section: 'T3' });
    expect(check(invariant, [...under.slice(0, 3), recorded, ...under.slice(3)])).toEqual(
      check(invariant, under),
    );
    // Something on the section that isn't a train, as a test's hand puts it there.
    const byHand = [occupancy(100, 'T3', true), moving(500, 'P1', 'reverse')];
    expect(check(invariant, byHand)).toEqual([
      expect.objectContaining({ message: 'Points P1 are moving with T3 occupied', time: 500 }),
    ]);
  });

  it('finds each set of points moving on its own, naming a train on the other half of a crossing', () => {
    const records = [
      placed(100, 'A', ['T3'], 'up'),
      occupancy(100, 'T3', true),
      occupancy(100, 'T7', true),
      moving(500, 'P1', 'reverse'),
      moving(500, 'P2', 'reverse'),
    ];
    expect(check(invariant, records).map((v) => v.message)).toEqual([
      'Points P1 are moving with T3 occupied by A',
      'Points P2 are moving with T7 occupied',
    ]);
    const missed = incident(500, { kind: 'pointsMovedUnderTrain', points: 'P2', section: 'T7' });
    expect(check(invariant, [missed])[0]?.about).toEqual({ points: ['P2'], sections: ['T7'] });
  });

  it('reports each run of the motor once, and an incident it did not see itself', () => {
    const twice = [
      ...under,
      moving(5_000, 'P1', 'normal'),
      detected(9_000, 'P1', 'normal'),
      incident(9_500, { kind: 'pointsMovedUnderTrain', points: 'P2', section: 'T7' }),
    ];
    expect(check(invariant, twice).map((v) => [v.time, v.until, v.message])).toEqual([
      [500, 4_500, 'Points P1 are moving with T3 occupied by A'],
      [5_000, 9_000, 'Points P1 are moving with T3 occupied by A'],
      [9_500, undefined, 'The plant recorded points P2 moving with T7 occupied'],
    ]);
  });

  it('passes points thrown the tick after a train clears them', () => {
    const records = [
      placed(100, 'A', ['T3'], 'up'),
      occupancy(100, 'T3', true),
      entered(800, 'A', 'T4', 'up'),
      occupancy(800, 'T4', true),
      left(1_000, 'A', 'T3'),
      occupancy(1_000, 'T3', false),
      moving(1_100, 'P1', 'reverse'),
    ];
    expect(check(invariant, records)).toEqual([]);
  });

  it('skips the notes and entries it does not use', () => {
    expectSkipsUnused(invariant, under);
  });
});

describe('noRunThrough', () => {
  const invariant = noRunThrough(layout);
  const records = [
    placed(100, 'A', ['T1'], 'up'),
    incident(700, { kind: 'runThrough', train: 'A', points: 'P3' }),
    incident(900, { kind: 'derailment', train: 'B', points: 'P1' }),
  ];

  it('finds a train running through trailing points, and one derailing at facing points', () => {
    expect(check(invariant, records)).toEqual([
      {
        invariant: 'noRunThrough',
        message: 'Train A ran through trailing points P3',
        time: 700,
        about: { trains: ['A'], points: ['P3'] },
      },
      {
        invariant: 'noRunThrough',
        message: 'Train B derailed at facing points P1',
        time: 900,
        about: { trains: ['B'], points: ['P1'] },
      },
    ]);
  });

  it('passes a run with no such incident, and skips what it does not use', () => {
    expect(check(invariant, [records[0] as PlantRecord])).toEqual([]);
    expectSkipsUnused(invariant, records);
  });
});

describe('noOverrun', () => {
  const invariant = noOverrun(layout);
  const records = [
    placed(100, 'A', ['T4'], 'up'),
    display(200, 'A', toSignal('S2')),
    incident(800, { kind: 'authorityOverrun', train: 'A', display: toSignal('S2') }),
    incident(900, { kind: 'authorityOverrun', train: 'B', display: { end: { joint: 'J6' } } }),
    incident(1_000, { kind: 'authorityOverrun', train: 'C', display: null }),
    incident(1_100, { kind: 'spad', train: 'D', signal: 'S1' }),
  ];

  it('finds a cab train passing its end or moving with none, and a train passing a signal at danger', () => {
    expect(check(invariant, records).map((v) => [v.time, v.message, v.about])).toEqual([
      [
        800,
        'Train A passed the end of its authority, signal S2',
        { trains: ['A'], signals: ['S2'] },
      ],
      [900, 'Train B passed the end of its authority, joint J6', { trains: ['B'] }],
      [1_000, 'Train C moved with no authority on its cab', { trains: ['C'] }],
      [1_100, 'Train D passed signal S1 at danger', { trains: ['D'], signals: ['S1'] }],
    ]);
  });

  describe('under late braking', () => {
    // Marked by beyond.ts's lateBraking now (decision 0022), which every safety invariant asks.
    const invariant = withLimits(layout, noOverrun(layout), { noticeMs: 3_000 });
    // The double junction's shortest overlap, and a rate that needs it all from 20 m/s at 1 m/s².
    const bound = Math.floor(shortestOverlap(layout));
    const overrun = (at: number, train = 'A') =>
      incident(at, { kind: 'authorityOverrun', train, display: toSignal('S2') });
    const expected = (records: readonly PlantRecord[]) =>
      check(invariant, records).map((v) => [v.time, v.expected !== undefined]);

    it('marks an overrun expected while the train brakes late within the shortest overlap', () => {
      const records = [
        placed(100, 'A', ['T4'], 'up'),
        lateBraking(200, 'begin', 1, 'A', bound, 0.5),
        overrun(800),
        incident(900, { kind: 'authorityOverrun', train: 'A', display: null }),
        incident(1_000, { kind: 'spad', train: 'A', signal: 'S2' }),
        overrun(1_100, 'B'),
      ];
      expect(expected(records)).toEqual([
        [800, true],
        [900, true],
        [1_000, true],
        // Another train's overrun is no fault of A's brakes.
        [1_100, false],
      ]);
      const [first] = check(invariant, records);
      expect(first?.expected).toBe(
        `the train was braking late, needing up to ${String(bound)} m more to stop, inside the shortest overlap of ${String(bound)} m: a fault of the train's own`,
      );
    });

    it('fails a train braking worse than the shortest overlap allows', () => {
      const records = [lateBraking(200, 'begin', 1, 'A', bound + 1, 0.4), overrun(800)];
      expect(expected(records)).toEqual([[800, false]]);
    });

    it('fails an overrun on the tick the late braking begins, which the train moved before', () => {
      const records = [lateBraking(800, 'begin', 1, 'A', bound, 0.5), overrun(800)];
      expect(expected(records)).toEqual([[800, false]]);
    });

    it('still marks it expected until the train could have stopped from line speed since it ended', () => {
      // 20 m/s at 0.5 m/s² takes 40 s to stop.
      const ended = [
        lateBraking(200, 'begin', 1, 'A', bound, 0.5),
        lateBraking(1_000, 'end', 1, 'A', bound, 0.5),
      ];
      expect(expected([...ended, overrun(41_000)])).toEqual([[41_000, true]]);
      expect(expected([...ended, overrun(41_100)])).toEqual([[41_100, false]]);
    });

    it('skips a fault that found no train, and every other kind', () => {
      const records: PlantRecord[] = [
        {
          at: 200,
          type: 'fault',
          id: 1,
          phase: 'begin',
          fault: { kind: 'lateBraking', train: 0, extraM: 10 },
          ignored: 'noTrain',
        },
        {
          at: 200,
          type: 'fault',
          id: 2,
          phase: 'begin',
          fault: { kind: 'radioCut', train: 0 },
          train: 'A',
        },
        lateBraking(300, 'end', 3, 'A', bound, 0.5),
        overrun(800),
      ];
      expect(expected(records)).toEqual([[800, false]]);
    });
  });

  it('passes a shortening refused under approach locking: the lamp drops, the cab runs on', () => {
    const refused = [
      placed(100, 'A', ['T1'], 'up'),
      lamp(100, 'S1', 'proceed'),
      display(200, 'A', toSignal('S2')),
      lamp(1_000, 'S1', 'danger'),
      entered(4_000, 'A', 'T2', 'up'),
    ];
    expect(check(invariant, refused)).toEqual([]);
    expect(noUnsafeAuthority(layout).check(history({ records: refused }))).toEqual([]);
  });

  it('skips the notes and entries it does not use', () => {
    expectSkipsUnused(invariant, records);
  });
});

describe('noUnsafeAuthority', () => {
  const invariant = noUnsafeAuthority(layout);
  // A stands on T1 with authority to S2, over T2, T3 and T4, through P3 and P1 lying normal.
  const start = [placed(100, 'A', ['T1'], 'up'), display(200, 'A', toSignal('S2'))];

  it('finds authority over a section another train is on, for as long as both hold', () => {
    const records = [...start, placed(300, 'B', ['T3'], 'down'), entered(900, 'B', 'T2', 'down')];
    records.push(left(1_200, 'B', 'T3'), display(1_500, 'A', toSignal('S1')));
    expect(check(invariant, records)).toEqual([
      {
        invariant: 'noUnsafeAuthority',
        message: "Train A's cab shows authority to signal S2 over T3, where train B is",
        time: 300,
        until: 1_200,
        about: { trains: ['A', 'B'], sections: ['T3'], signals: ['S2'] },
      },
      {
        invariant: 'noUnsafeAuthority',
        message: "Train A's cab shows authority to signal S2 over T2, where train B is",
        time: 900,
        until: 1_500,
        about: { trains: ['A', 'B'], sections: ['T2'], signals: ['S2'] },
      },
    ]);
  });

  it('finds authority across points that are moving, or that lie against the train', () => {
    const throughMoving = [
      ...start,
      moving(400, 'P1', 'reverse'),
      detected(4_400, 'P1', 'reverse'),
    ];
    expect(check(invariant, throughMoving)).toEqual([
      {
        invariant: 'noUnsafeAuthority',
        message: "Train A's cab shows authority to signal S2 across points P1, which are moving",
        time: 400,
        until: 4_400,
        about: { trains: ['A'], points: ['P1'], signals: ['S2'] },
      },
    ]);
    // P3 thrown reverse leads T2 to T14, so A, trailing from T1, would run through it.
    const against = [...start, moving(400, 'P3', 'reverse'), detected(4_400, 'P3', 'reverse')];
    expect(check(invariant, against).map((v) => [v.time, v.until, v.message])).toEqual([
      [400, 4_400, "Train A's cab shows authority to signal S2 across points P3, which are moving"],
      [
        4_400,
        undefined,
        "Train A's cab shows authority to signal S2 across points P3, which lie against it",
      ],
    ]);
  });

  it('names the facing points the walk went through as they lay, after the points it ends on (T8)', () => {
    // Heavy contract seed 543: T_P1, stuck and its detection bypassed, led u4 off its route to T_P6,
    // which lay against it, and the violation named only T_P6. Here C on T16, through P4 facing:
    // thrown reverse, it leads to T14, where P3 lies normal against C.
    const records = [
      placed(100, 'C', ['T16'], 'up'),
      display(200, 'C', toSignal('S2')),
      moving(400, 'P4', 'reverse'),
      detected(4_400, 'P4', 'reverse'),
    ];
    expect(check(invariant, records).map((v) => [v.time, v.message, v.about.points])).toEqual([
      [
        400,
        "Train C's cab shows authority to signal S2 across points P4, which are moving",
        ['P4'],
      ],
      [
        4_400,
        "Train C's cab shows authority to signal S2 across points P3, which lie against it",
        ['P3', 'P4'],
      ],
    ]);
    // A train down the branch the facing points lead to is named with them too.
    const onT14 = [...records, placed(5_000, 'B', ['T14'], 'down')];
    expect(check(invariant, onT14).at(-1)?.about).toEqual({
      trains: ['C', 'B'],
      sections: ['T14'],
      signals: ['S2'],
      points: ['P4'],
    });
  });

  it('passes authority to a signal with a train just beyond it', () => {
    expect(check(invariant, [...start, placed(300, 'B', ['T5'], 'down')])).toEqual([]);
  });

  it('finds a train on the other section of a crossing the authority runs over', () => {
    // P1 thrown reverse leads A over T9, which crosses T8 at the diamond.
    const records = [
      placed(100, 'A', ['T3'], 'up'),
      moving(200, 'P1', 'reverse'),
      detected(4_200, 'P1', 'reverse'),
      placed(5_000, 'B', ['T8'], 'down'),
      display(6_000, 'A', toSignal('S4')),
    ];
    expect(check(invariant, records).map((v) => [v.time, v.message])).toEqual([
      [6_000, "Train A's cab shows authority to signal S4 over T9, where train B is"],
    ]);
  });

  it('stops walking a track that comes round to where it began without reaching the end', () => {
    // Little Railway's loops: the walk from S2's section never comes to the other loop's S3.
    const loops = noUnsafeAuthority(builtIn('little-railway'));
    const s2 = builtIn('little-railway').signals.find((s) => s.id === 'S2')?.section ?? '';
    const records = [placed(100, 'a1', [s2], 'up'), display(200, 'a1', toSignal('S3'))];
    expect(check(loops, records)).toEqual([]);
  });

  it('walks to the end of the track for authority to a joint', () => {
    const records = [
      placed(100, 'A', ['T4'], 'up'),
      placed(100, 'B', ['T5'], 'down'),
      display(200, 'A', { end: { joint: 'J6' } }),
    ];
    expect(check(invariant, records).map((v) => v.message)).toEqual([
      "Train A's cab shows authority to joint J6 over T5, where train B is",
    ]);
    expect(check(invariant, records)[0]?.about.signals).toEqual([]);
  });

  it('judges nothing ahead of a train already past its end, or with nothing on its cab', () => {
    const past = [
      placed(100, 'A', ['T5'], 'up'),
      placed(100, 'B', ['T1'], 'up'),
      display(200, 'A', toSignal('S2')),
      display(200, 'B', null),
    ];
    expect(check(invariant, past)).toEqual([]);
  });

  it('follows a train that changes ends, whose cab then shows nothing', () => {
    // A stands on T8 and T7 facing up the down main, toward J13, then turns to face S7 past T13.
    const records: PlantRecord[] = [
      placed(100, 'A', ['T8', 'T7'], 'up'),
      display(200, 'A', { end: { joint: 'J13' } }),
      { at: 300, type: 'endsChanged', train: 'A', head: 'T8', direction: 'down' },
      placed(400, 'B', ['T13'], 'down'),
      display(500, 'A', toSignal('S7')),
    ];
    expect(check(invariant, records).map((v) => [v.time, v.message])).toEqual([
      [500, "Train A's cab shows authority to signal S7 over T13, where train B is"],
    ]);
  });

  it('no longer walks from a train the plant recorded passing the end its cab shows', () => {
    // A braked late past S1 onto T2, its cab still showing S1, behind it now: P1 ahead moves.
    const past = [
      placed(100, 'A', ['T1'], 'up'),
      display(200, 'A', toSignal('S1')),
      incident(800, { kind: 'authorityOverrun', train: 'A', display: toSignal('S1') }),
      entered(800, 'A', 'T2', 'up'),
      moving(1_000, 'P1', 'reverse'),
    ];
    expect(check(invariant, past)).toEqual([]);
    // Given a new authority, the walk starts again from its head.
    expect(check(invariant, [...past, display(1_200, 'A', toSignal('S2'))])).toEqual([
      {
        invariant: 'noUnsafeAuthority',
        message: "Train A's cab shows authority to signal S2 across points P1, which are moving",
        time: 1_200,
        about: { trains: ['A'], points: ['P1'], signals: ['S2'] },
      },
    ]);
  });

  it('skips the notes and entries it does not use', () => {
    expectSkipsUnused(invariant, [...start, placed(300, 'B', ['T3'], 'down')]);
  });
});
