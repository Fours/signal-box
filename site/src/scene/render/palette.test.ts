// Every colour the scene's render/ uses is a token from site/src/tokens.css, or derived from one in
// palette.ts (milestone 6, T2). So no other file in render/ names a colour, as a hex number, a CSS
// colour, or a shader's fractional vec3, and palette.ts names none but by its token.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { css, mix, night, parseTokens, scale, token, type Token } from './palette.ts';

const here = new URL('.', import.meta.url).pathname;
const tokensCss = readFileSync(new URL('../../tokens.css', import.meta.url), 'utf8');

/** Each source file in render/, by name, tests left out. */
function sources(): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) walk(join(dir, entry.name), `${name}/`);
      else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        out.push([name, readFileSync(join(dir, entry.name), 'utf8')]);
      }
    }
  };
  walk(here, '');
  return out;
}

/** The colour literals in some source: what a colour named outside the palette looks like. */
function colourLiterals(source: string): string[] {
  const code = source.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const patterns = [
    /\b0x[0-9a-f]{6}\b/gi,
    /['"`]#[0-9a-f]{3,8}\b/gi,
    /\b(?:rgba?|hsla?)\(/gi,
    /['"`](?:white|black|red|green|blue|yellow|orange|grey|gray)['"`]/gi,
    // A shader's colour: three literals, one of them fractional.
    /\bvec3\(\s*-?\d*\.?\d+\s*,\s*-?\d*\.?\d+\s*,\s*-?\d*\.?\d+\s*\)/g,
  ];
  const found: string[] = [];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      const text = match[0];
      if (text.startsWith('vec3') && !/\d\.\d*[1-9]/.test(text)) continue;
      found.push(text);
    }
  }
  return found;
}

describe("the scene's palette", () => {
  it('reads every token in tokens.css', () => {
    const declared = [...tokensCss.matchAll(/^\s*--([a-z-]+):/gm)].map((m) => m[1]);
    expect([...parseTokens(tokensCss).keys()]).toEqual(declared);
    expect(declared.length).toBeGreaterThan(10);
  });

  it('names a colour nowhere in render/ but palette.ts', () => {
    const files = sources();
    expect(files.map(([name]) => name)).toContain('palette.ts');
    expect(files.length).toBeGreaterThan(5);
    const named = files
      .filter(([name]) => name !== 'palette.ts')
      .flatMap(([name, source]) => colourLiterals(source).map((literal) => `${name}: ${literal}`));
    expect(named).toEqual([]);
  });

  it('names none in palette.ts either, but by its token in tokens.css', () => {
    const source = readFileSync(join(here, 'palette.ts'), 'utf8');
    // Its one CSS function is the helper that writes a colour out for a canvas.
    expect(colourLiterals(source).filter((l) => l !== 'rgba(')).toEqual([]);
    const declared = new Set(parseTokens(tokensCss).keys());
    const used = [...source.matchAll(/\btoken\('([a-z-]+)'\)/g)].map((m) => m[1] ?? '');
    expect(used.length).toBeGreaterThan(5);
    for (const name of used) expect(declared).toContain(name);
  });

  it('derives every colour it exports from a token', () => {
    const values = Object.values(night).flatMap((v) =>
      typeof v === 'object' ? (Object.values(v) as unknown[]) : [v],
    );
    for (const value of values) {
      expect(typeof value).toBe('number');
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(0xffffff);
    }
    // The warm note is the token's own, and the lamps glow in it.
    expect(night.window).toBe(token('life'));
    // The overlay's tints are the panel's colours as they are, not mixed with anything.
    expect(night.tint).toEqual({
      clear: token('track'),
      locked: token('locked'),
      occupied: token('occupied'),
      unknown: token('unknown'),
      suspect: token('suspect'),
      lie: token('lie'),
    });
  });

  it('mixes, scales and writes out colours', () => {
    const black = token('bg');
    expect(mix(black, black, 0.5)).toBe(black);
    expect(scale(token('locked'), 2)).toBe(0xffffff);
    expect(css(0x102030, 0.5)).toBe('rgba(16,32,48,0.5)');
    expect(() => token('nope' as Token)).toThrow(/tokens\.css has no --nope/);
  });
});
