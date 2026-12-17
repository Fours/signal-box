// Milestone 4, T9: the /hunt/ page, written by hand, checked against what the hunt recorded. Every
// recorded run the site serves has one entry and one "Watch it", at 16×, and each entry's seed, network
// mode, invariant and shrunk plan are its run's own. The last round's numbers are its summaries.
// The line offered to paste is the one the deployed code can't pass, u2 braking late by twice the
// shortest overlap (T4), and the site's own replayer stops it at the overrun.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkedRuns, runsFolder } from '../../site/recorded-runs.js';
import { NO_OVERRUN, readLine, shortestOverlap } from '../../src/rehearsal/index.js';
import type { FromWorker, Replayed } from '../../src/worker/index.js';
import { createReplayRun } from '../../src/worker/replay-run.js';
import { timetable } from '../dispatcher/helpers.js';

const at = (path: string) => new URL(`../../${path}`, import.meta.url);
const page = readFileSync(at('site/hunt/index.html'), 'utf8');
const data = at('docs/decisions/data/').pathname;

/** Text of an HTML fragment, its tags dropped and its whitespace and entities made plain. */
const text = (fragment: string): string =>
  fragment
    .replace(/<[^>]+>/g, '')
    .replace(/&ndash;/g, '–')
    .replace(/&nbsp;/g, ' ')
    .replace(/&middot;/g, '·')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** A "Watch it" link to `href`, however Prettier wraps it. */
const watchIt = (href: string) =>
  new RegExp(`<a\\s+href="${href.replace(/[?]/g, '\\$&')}"\\s*>Watch it</a\\s*>`);

/** Each `<article class="bug">` on the page, by its id. */
const articles = new Map(
  [...page.matchAll(/<article class="bug" id="([a-z0-9-]+)">([\s\S]*?)<\/article>/g)].map((m) => [
    m[1] ?? '',
    m[2] ?? '',
  ]),
);

/** Every recorded run the site serves, from the newest folder, by name. */
function served() {
  const folder = runsFolder(data);
  if (folder === null) throw new Error('No recorded runs');
  const { index, runs } = checkedRuns(folder);
  const listed = JSON.parse(index) as { name: string; invariant: string }[];
  return listed.map((entry) => {
    const run = JSON.parse(runs.get(entry.name) ?? '') as { line: string };
    return { ...entry, line: readLine(run.line) };
  });
}

describe('the hunt page', () => {
  const runs = served();

  it('has one entry and one "Watch it" for every recorded run, and none for anything else', () => {
    const linked = [...page.matchAll(/href="[^"#]*#recorded=([^"]*)"/g)].map((m) => m[1]);
    expect([...linked].sort()).toEqual(runs.map((r) => r.name).sort());
    expect([...articles.keys()].sort()).toEqual(runs.map((r) => r.name).sort());
    for (const [name, body] of articles) {
      expect(body, name).toMatch(watchIt(`/?speed=16#recorded=${name}`));
    }
  });

  it("gives each entry its run's invariant, seed, mode and shrunk plan", () => {
    for (const run of runs) {
      const found = /<p class="found">([\s\S]*?)<\/p>/.exec(articles.get(run.name) ?? '');
      const said = text(found?.[1] ?? '');
      expect(said, run.name).toContain(`Caught by ${run.invariant} on `);
      expect(said, run.name).toMatch(new RegExp(`\\bseed ${String(run.line.seed)}\\b`));
      expect(said, run.name).toContain(` in ${run.line.mode} mode`);
      const shrunk = run.line.plan.length === 0 ? 'none' : String(run.line.plan.length);
      expect(said, run.name).toMatch(new RegExp(`shrunk to ${shrunk}\\.$`));
    }
  });

  it("gives each entry a fix and its commit, but a planted bug's", () => {
    const planted = new Set(
      runs.filter((r) => r.line.scenarioVersion?.includes('+planted=')).map((r) => r.name),
    );
    expect(planted.size).toBe(4);
    for (const [name, body] of articles) {
      const fix = /<strong>The fix\.<\/strong>[\s\S]*?commit\/([0-9a-f]{7})">\1<\/a>/.exec(body);
      expect(fix === null, name).toBe(planted.has(name));
    }
  });

  it("shows the last round's numbers, from its summaries", () => {
    const folder = at('docs/decisions/data/0021-t8/round-2-again/');
    const files = readdirSync(folder).filter((f) => f.endsWith('.json'));
    expect(files).toHaveLength(10);
    const total = { ran: 0, faults: 0, failed: 0, expected: 0, ms: 0 };
    const n = (x: number) => x.toLocaleString('en-US');
    const row = (cells: string) => [...cells.matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]);
    for (const file of files) {
      const s = JSON.parse(readFileSync(new URL(file, folder), 'utf8')) as {
        mode: string;
        mix: string;
        ran: number;
        faults: number;
        failed: number;
        expected: number;
        ms: number;
      };
      for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += s[key];
      const tr = new RegExp(`<tr data-summary="${s.mode}-${s.mix}">([\\s\\S]*?)</tr>`).exec(page);
      expect(row(tr?.[1] ?? ''), file).toEqual([
        s.mix,
        s.mode,
        n(s.ran),
        n(s.faults),
        n(s.failed),
        n(s.expected),
        (s.ms / 3_600_000).toFixed(1),
      ]);
    }
    const foot = /<tfoot>([\s\S]*?)<\/tfoot>/.exec(page)?.[1] ?? '';
    expect(row(foot).slice(2)).toEqual([
      n(total.ran),
      n(total.faults),
      '0',
      n(total.expected),
      (total.ms / 3_600_000).toFixed(1),
    ]);
    expect(total.failed).toBe(0);
  });
});

describe('the line to paste', () => {
  const rush = timetable('network-rush');
  const shown = text(/<p class="line">\s*<code\s*>([^<]*)<\/code/.exec(page)?.[1] ?? '');

  it('is the one its "Watch it" plays, and is u2 braking late by twice the bound', () => {
    expect(shown).not.toBe('');
    expect(page).toMatch(watchIt(`/?speed=16#replay=${shown}`));
    const line = readLine(shown);
    expect(line).toMatchObject({
      seed: 1,
      mode: 'contract',
      violation: {
        invariant: NO_OVERRUN,
        message: 'Train u2 passed the end of its authority, signal L_S8',
      },
    });
    // Train number 7 is u2 as the fault begins (test/rehearsal/faults.test.ts).
    expect(line.plan).toEqual([
      {
        at: 37_310,
        world: 'lateBraking',
        ms: 85_472,
        data: { train: 7, extraM: 2 * shortestOverlap(rush.layout) },
      },
    ]);
    // Names no commit, so it plays on whatever the site runs, without a notice.
    expect(line.scenarioVersion).toBeUndefined();
  });

  it("stops at the overrun on the site's replayer", async () => {
    const posted: FromWorker[] = [];
    const run = createReplayRun({
      plan: rush,
      post: (m) => posted.push(m),
      fetchJson: () => Promise.reject(new Error('Nothing to fetch')),
      version: 'abc1234',
    });
    run.receive({ type: 'replay', line: shown });
    let replayed: Replayed | undefined;
    for (let i = 0; i < 4_000 && replayed === undefined; i += 1) {
      replayed = posted.find((m): m is Replayed & { type: 'replayed' } => m.type === 'replayed');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(replayed).toMatchObject({ reproduced: true, otherCode: null });
    expect(replayed?.violations.map((v) => v.message)).toEqual([
      'Train u2 passed the end of its authority, signal L_S8',
    ]);
    expect(replayed?.violations[0]?.about.trains).toEqual(['u2']);
  }, 60_000);
});
