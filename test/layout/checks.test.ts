// Every check in the spec's "Layouts" rejects a layout that breaks it, naming the object.
import { describe, expect, it } from 'vitest';
import { baseLayout, nth, problemsOf, type LayoutJson } from './base.js';

type Case = [rule: string, breakIt: (layout: LayoutJson) => void, object: string, message: string];

/** Each case breaks one rule of the base layout, and names the problem it expects. */
const cases: Case[] = [
  // Every reference resolves, and every id is unique.
  [
    'an id is used twice in one kind',
    (l) => {
      l.signals.push({ id: 'S1', section: 'L4', end: 'J3', label: '1' });
    },
    'signal S1',
    'has the same id as another signal',
  ],
  [
    'an id is used by two kinds',
    (l) => {
      nth(l.signals, 2).id = 'L5';
    },
    'signal L5',
    'has the same id as section L5',
  ],
  [
    "a section's area isn't there",
    (l) => {
      nth(l.sections, 4).area = 'c';
    },
    'section L5',
    "is in area c, which isn't there",
  ],
  [
    "a section's joint isn't there",
    (l) => {
      nth(l.sections, 4).ends = ['J5', 'J9'];
    },
    'section L5',
    "ends at joint J9, which isn't there",
  ],
  [
    "points' joint isn't there",
    (l) => {
      nth(l.points, 0).joint = 'J9';
    },
    'points P1',
    "are at joint J9, which isn't there",
  ],
  [
    "points' leg isn't there",
    (l) => {
      nth(l.points, 0).reverse = 'L9';
    },
    'points P1',
    "have reverse leg L9, which isn't there",
  ],
  [
    "a crossing's section isn't there",
    (l) => {
      nth(l.crossings, 0).sections = ['L3', 'L9'];
    },
    'crossing X1',
    "crosses section L9, which isn't there",
  ],
  [
    "a signal's section isn't there",
    (l) => {
      nth(l.signals, 0).section = 'L9';
    },
    'signal S1',
    "stands in section L9, which isn't there",
  ],
  [
    "a route's entrance isn't there",
    (l) => {
      nth(l.routes, 0).entrance = 'S9';
    },
    'route S9-S2',
    "enters at signal S9, which isn't there",
  ],
  [
    "a route's section isn't there",
    (l) => {
      nth(l.routes, 0).sections = ['L9'];
    },
    'route S1-S2',
    "runs over section L9, which isn't there",
  ],
  [
    "a route's overlap section isn't there",
    (l) => {
      nth(l.routes, 0).overlap = { sections: ['L9'] };
    },
    'route S1-S2',
    "has in its overlap section L9, which isn't there",
  ],
  [
    "a route's points aren't there",
    (l) => {
      nth(l.routes, 0).overlap = { sections: ['L4'], points: { P9: 'normal' } };
    },
    'route S1-S2',
    "sets points P9, which aren't there",
  ],

  // Points' toe and legs meet at the points' joint, and a plain joint joins at most two sections.
  [
    "points' leg doesn't meet their joint",
    (l) => {
      nth(l.points, 0).reverse = 'L4';
    },
    'points P1',
    "have reverse leg L4, which doesn't meet joint J2",
  ],
  [
    'points use one section twice',
    (l) => {
      nth(l.points, 0).reverse = 'L2';
    },
    'points P1',
    'use the same section for more than one of toe, normal and reverse',
  ],
  [
    'points sit in a section that is not theirs',
    (l) => {
      nth(l.points, 0).section = 'L4';
    },
    'points P1',
    "are in section L4, which isn't their toe, normal or reverse leg",
  ],
  [
    'two sets of points share a joint',
    (l) => {
      l.points.push({
        id: 'P2',
        joint: 'J2',
        section: 'L1',
        toe: 'L1',
        normal: 'L3',
        reverse: 'L2',
      });
    },
    'points P2',
    'are at joint J2, as points P1 are',
  ],
  [
    'a plain joint joins three sections',
    (l) => {
      l.sections.push({
        id: 'L6',
        area: 'a',
        ends: ['J4', 'J3'],
        length: 100,
        path: [
          [2, 1],
          [2, 0],
        ],
      });
    },
    'joint J3',
    'joins 3 sections (L2, L4, L6), but has no points',
  ],
  [
    'a points joint joins a fourth section',
    (l) => {
      l.sections.push({
        id: 'L6',
        area: 'a',
        ends: ['J2', 'J4'],
        length: 100,
        path: [
          [1, 0],
          [2, 1],
        ],
      });
    },
    'joint J2',
    "joins L6 besides points P1's sections",
  ],

  // Every section is at least 50 m, and every path starts and ends at its joints.
  [
    'a section is under 50 m',
    (l) => {
      nth(l.sections, 4).length = 49;
    },
    'section L5',
    'length: must be at least 50 m',
  ],
  [
    "a section's path starts away from its first joint",
    (l) => {
      nth(l.sections, 4).path = [
        [3, 1],
        [4, 0],
      ];
    },
    'section L5',
    'path starts at [3, 1], not at joint J5 [3, 0]',
  ],
  [
    "a section's path ends away from its second joint",
    (l) => {
      nth(l.sections, 4).path = [
        [3, 0],
        [4, 1],
      ];
    },
    'section L5',
    'path ends at [4, 1], not at joint J6 [4, 0]',
  ],
  [
    'a section starts and ends at one joint',
    (l) => {
      nth(l.sections, 4).ends = ['J5', 'J5'];
    },
    'section L5',
    'starts and ends at the same joint, J5',
  ],

  // A crossing's two sections are different, and neither is in another crossing.
  [
    'a crossing crosses a section with itself',
    (l) => {
      nth(l.crossings, 0).sections = ['L3', 'L3'];
    },
    'crossing X1',
    'crosses section L3 with itself',
  ],
  [
    'a section is in two crossings',
    (l) => {
      l.crossings.push({ id: 'X2', sections: ['L4', 'L5'], at: [3, 0] });
    },
    'crossing X2',
    'crosses section L4, which crossing X1 already crosses',
  ],
  [
    "a crossing's section has an axle counter (milestone 5, T1)",
    (l) => {
      nth(l.sections, 3).axleCounter = true;
    },
    'section L4',
    "has an axle counter, but crossing X1 crosses it, and a crossing's sections share one track circuit",
  ],

  // Every signal's section and end are real, and no two stand at one end facing the same way.
  [
    "a signal stands at a joint that isn't its section's end",
    (l) => {
      nth(l.signals, 0).end = 'J3';
    },
    'signal S1',
    "stands at joint J3, which isn't an end of section L1",
  ],
  [
    'two signals stand at one end facing the same way',
    (l) => {
      l.signals.push({ id: 'S4', section: 'L1', end: 'J2', label: '4' });
    },
    'signal S4',
    'stands at the J2 end of section L1, facing the same way as signal S1',
  ],

  // A route's sections stay in its entrance signal's area, and boundaries are on plain line.
  [
    "a listed route's sections leave its area",
    (l) => {
      // S1 faces into area a. L4 is in area b, past S2, which faces into it.
      nth(l.sections, 3).area = 'b';
      nth(l.sections, 4).area = 'b';
      l.routes.push({
        entrance: 'S1',
        exit: 'S3',
        sections: ['L2', 'L4'],
        points: { P1: 'normal' },
      });
    },
    'route S1-S3',
    "runs over section L4 in area b, outside its entrance signal S1's area a",
  ],
  [
    'points join sections in two areas',
    (l) => {
      nth(l.sections, 2).area = 'b';
    },
    'points P1',
    'join sections in areas a and b, but a boundary must be on plain line',
  ],

  // Each single-line stretch is a run of track, and no two share a section.
  [
    "a single-line stretch's section isn't there",
    (l) => {
      l.singleLines = [{ id: 'SL1', sections: ['L1', 'L9'] }];
    },
    'single line SL1',
    "has section L9, which isn't there",
  ],
  [
    'a single-line stretch has a section twice',
    (l) => {
      l.singleLines = [{ id: 'SL1', sections: ['L2', 'L4', 'L2'] }];
    },
    'single line SL1',
    'has section L2 twice',
  ],
  [
    'two single-line stretches share a section',
    (l) => {
      l.singleLines = [
        { id: 'SL1', sections: ['L2', 'L4'] },
        { id: 'SL2', sections: ['L4', 'L5'] },
      ];
    },
    'single line SL2',
    'has section L4, which single line SL1 has too',
  ],
  [
    "a single-line stretch's sections don't meet",
    (l) => {
      l.singleLines = [{ id: 'SL1', sections: ['L1', 'L2', 'L5'] }];
    },
    'single line SL1',
    "has section L5 after section L2, which it doesn't follow on from",
  ],
  [
    'a single-line stretch runs from one leg of points to the other',
    (l) => {
      l.singleLines = [{ id: 'SL1', sections: ['L2', 'L3'] }];
    },
    'single line SL1',
    "has section L3 after section L2, which it doesn't follow on from",
  ],
  [
    'a single-line stretch turns back the way it came',
    (l) => {
      // L2 then L1 runs west through J2, and L3 doesn't follow on from L1 at J1.
      l.singleLines = [{ id: 'SL1', sections: ['L4', 'L2', 'L1', 'L3'] }];
    },
    'single line SL1',
    "has section L3 after section L1, which it doesn't follow on from",
  ],
  [
    "a single-line stretch's id is another object's",
    (l) => {
      l.singleLines = [{ id: 'L1', sections: ['L1'] }];
    },
    'single line L1',
    'has the same id as section L1',
  ],

  // Every section is reachable from every other one.
  [
    'a section stands apart from the rest',
    (l) => {
      l.joints.push({ id: 'J7', at: [5, 0] });
      nth(l.sections, 4).ends = ['J6', 'J7'];
      nth(l.sections, 4).path = [
        [4, 0],
        [5, 0],
      ];
    },
    'section L5',
    "can't be reached from section L1",
  ],
  [
    'a crossing joins a section to one, but the rest still stands apart',
    (l) => {
      l.joints.push({ id: 'J7', at: [5, 0] }, { id: 'J8', at: [6, 0] });
      l.sections.push({
        id: 'L6',
        area: 'a',
        ends: ['J7', 'J8'],
        length: 100,
        path: [
          [5, 0],
          [6, 0],
        ],
      });
    },
    'section L6',
    "can't be reached from section L1",
  ],
  [
    'buffers stand where the track goes on',
    (l) => {
      l.joints[1] = { id: 'J2', at: [1, 0], buffers: true };
    },
    'joint J2',
    'has buffers but joins 3 sections',
  ],
];

describe('the layout checks', () => {
  it('pass the base layout', () => {
    expect(problemsOf(baseLayout())).toEqual([]);
  });

  it('pass a single-line stretch that runs through trailing points', () => {
    const layout = baseLayout();
    layout.singleLines = [{ id: 'SL1', sections: ['L5', 'L4', 'L2', 'L1'] }];
    expect(problemsOf(layout)).toEqual([]);
  });

  it.each(cases)('reject a layout where %s', (_rule, breakIt, object, message) => {
    const layout = baseLayout();
    breakIt(layout);
    expect(problemsOf(layout)).toContainEqual({
      object,
      message: expect.stringContaining(message) as unknown,
    });
  });
});
