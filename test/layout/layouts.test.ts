// Every built-in layout in layouts/ loads, and points editors at the schema.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLayout } from '../../src/layout/index.js';

const dir = new URL('../../layouts/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'layout.schema.json');

function load(file: string) {
  return loadLayout(JSON.parse(readFileSync(new URL(file, dir), 'utf8')));
}

describe('the built-in layouts', () => {
  it('include the double junction, the passing loop, the terminus, the network and Little Railway', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'double-junction.json',
        'passing-loop.json',
        'terminus.json',
        'network.json',
        'little-railway.json',
      ]),
    );
  });

  it("join in the network, with each built-in layout's areas renamed", () => {
    const network = load('network.json');
    expect(network.areas.map((a) => a.id)).toEqual(['junction', 'single', 'terminus']);
    expect(network.singleLines).toEqual([
      // From the junction's points to the loop: down trains leave it over the junction's track
      // to J_P3, which up trains run on too.
      {
        id: 'SL1',
        sections: ['J_T2', 'J_T3', 'J_T4', 'J_T5', 'L_T13', 'L_T15', 'L_T1', 'L_T2', 'L_T3'],
      },
      { id: 'SL2', sections: ['L_T7', 'L_T8', 'L_T9', 'T_T15', 'T_T16'] },
    ]);
    const prefix = { junction: 'J_', single: 'L_', terminus: 'T_' } as const;
    for (const s of network.sections) {
      expect(s.id.startsWith(prefix[s.area as keyof typeof prefix])).toBe(true);
    }
    for (const s of network.signals) {
      const area = network.signalAreas[s.id] as keyof typeof prefix;
      expect(s.id.startsWith(prefix[area])).toBe(true);
    }
  });

  it.each(files)('%s loads, and its id matches its file name', (file) => {
    const layout = load(file);
    expect(`${layout.id}.json`).toBe(file);
    expect(layout.$schema).toBe('./layout.schema.json');
  });

  it.each([
    ['double-junction', { sections: 16, points: 4, crossings: 1, signals: 8, areas: 1 }],
    ['passing-loop', { sections: 12, points: 2, crossings: 0, signals: 6, areas: 1 }],
    ['terminus', { sections: 14, points: 5, crossings: 0, signals: 6, areas: 1 }],
    ['network', { sections: 47, points: 13, crossings: 1, signals: 25, areas: 3 }],
    ['little-railway', { sections: 12, points: 0, crossings: 1, signals: 4, areas: 1 }],
  ])('%s has the size the spec gives it', (name, size) => {
    const layout = load(`${name}.json`);
    expect({
      sections: layout.sections.length,
      points: layout.points.length,
      crossings: layout.crossings.length,
      signals: layout.signals.length,
      areas: layout.areas.length,
    }).toEqual(size);
  });
});
