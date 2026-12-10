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
  it('include the double junction, the passing loop and the terminus', () => {
    expect(files).toEqual(
      expect.arrayContaining(['double-junction.json', 'passing-loop.json', 'terminus.json']),
    );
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
