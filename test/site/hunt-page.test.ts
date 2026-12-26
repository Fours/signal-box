// Milestone 4, T9: the /hunt/ page, written by hand, checked against what the hunt recorded. Every
// recorded run the site serves has one entry and one "Watch it", at 16×, and each entry's seed, network
// mode, invariant and shrunk plan are its run's own.
// The line offered to paste is the one the deployed code can't pass, u2 braking late by twice the
// shortest overlap (T4), and the site's own replayer stops it at the overrun.
//
// Milestone 5, T9: "Wrong-side failures", the same way. Each lie of the baseline has its run on
// milestone 4's code and its run again on the fixed code, which breaks nothing. Each limit has a
// run whose own violation the site's invariants mark as that limit, and the one no seed drew is
// said to be made by hand.
//
// Milestone 7, T8: the last round, on both railways, in place of milestone 4's and 5's. Its numbers and
// its lies are its summaries', which are all of one commit, and none of them failed. T9: the runs of
// Little Railway's bugs and of the last round's, each linked to the page of the railway it's on.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allRuns, checkedRuns } from '../../site/recorded-runs.js';
import {
  LIMITS,
  NO_OVERRUN,
  railwayNamed,
  readLine,
  shortestOverlap,
} from '../../src/rehearsal/index.js';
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

/** Where a recorded run plays: on the page of the railway its line names. */
const pageOf = (run: { name: string; line: { scenarioVersion?: string } }): string =>
  `/${railwayNamed(run.line.scenarioVersion) === 'network' ? '' : 'little-railway/'}?speed=16#recorded=${run.name}`;

/** Each `<article class="bug">` on the page, by its id. */
const articles = new Map(
  [...page.matchAll(/<article class="bug" id="([a-z0-9-]+)">([\s\S]*?)<\/article>/g)].map((m) => [
    m[1] ?? '',
    m[2] ?? '',
  ]),
);

/** Every recorded run the site serves, by name. */
function served() {
  const { index, runs } = allRuns(data);
  const listed = JSON.parse(index) as { name: string; invariant: string | null }[];
  return listed.map((entry) => {
    const run = JSON.parse(runs.get(entry.name) ?? '') as {
      line: string;
      message: string | null;
      reproduced: boolean;
    };
    return { ...entry, line: readLine(run.line), message: run.message, reproduced: run.reproduced };
  });
}

/** The hunt's mixes. */
const MIXES = ['all', 'nodes', 'network', 'railway', 'heavy', 'lies'];

/** What the page's tables take from a hunt's summary. */
interface Summary {
  version: string;
  mode: string;
  mix: string;
  railway?: string;
  seeds: { from: number; to: number };
  ran: number;
  faults: number;
  failed: number;
  expected: number;
  ms: number;
  checkedTwice: number;
  nondeterministic: unknown[];
  lies: Record<
    string,
    {
      drawn: number;
      hid: number;
      noticed: number;
      beyond: Record<string, number>;
      unnoticed: number;
    }
  >;
}

/** The names of the runs in one of milestone 5's folders. */
const namesIn = (folder: string): Set<string> =>
  new Set(checkedRuns(`${data}${folder}`).runs.keys());

const after = namesIn('0026-after');
const limits = namesIn('0026-limits');
/** Little Railway's run of a limit, among its bugs' (milestone 7, T1). */
const TREE = 'tree-cleared-by-report';
const baseline = namesIn('0022-baseline/runs');

/** The words of an entry's "found" paragraph. */
const foundIn = (name: string): string =>
  text(/<p class="found">([\s\S]*?)<\/p>/.exec(articles.get(name) ?? '')?.[1] ?? '');

describe('the hunt page', () => {
  const runs = served();

  it('has one entry and one "Watch it" for every recorded run, and none for anything else', () => {
    const linked = [...page.matchAll(/href="[^"#]*#recorded=([^"]*)"/g)].map((m) => m[1]);
    expect([...linked].sort()).toEqual(runs.map((r) => r.name).sort());
    expect([...articles.keys()].sort()).toEqual(runs.map((r) => r.name).sort());
    for (const run of runs) {
      expect(articles.get(run.name), run.name).toMatch(watchIt(pageOf(run)));
    }
    // Milestone 7's, on Little Railway, which the network's page would refuse to play.
    expect(runs.filter((r) => pageOf(r).startsWith('/little-railway/'))).toHaveLength(14);
  });

  it("gives each entry its run's invariant, seed, mode and shrunk plan", () => {
    for (const run of runs) {
      const said = foundIn(run.name);
      if (after.has(run.name)) {
        expect(said, run.name).toMatch(/^Run again on the fixed code, nothing broken: /);
        expect(run.invariant, run.name).toBeNull();
      } else if (limits.has(run.name) || run.name === TREE) {
        expect(said, run.name).toMatch(new RegExp(`(^B|hunted: b)roke ${run.invariant ?? ''} on `));
      } else {
        expect(said, run.name).toContain(`Caught by ${run.invariant ?? ''} on `);
      }
      expect(said, run.name).toMatch(new RegExp(`\\bseed ${String(run.line.seed)}\\b`));
      expect(said, run.name).toContain(` in ${run.line.mode} mode`);
      const shrunk = run.line.plan.length === 0 ? 'none' : String(run.line.plan.length);
      expect(said, run.name).toMatch(new RegExp(`shrunk to ${shrunk}\\.$`));
    }
  });

  it("gives each entry a fix and its commit, but a planted bug's, a limit's and an after-run's", () => {
    const planted = new Set(
      runs.filter((r) => r.line.scenarioVersion?.includes('+planted=')).map((r) => r.name),
    );
    expect(planted.size).toBe(11);
    // The baseline's lie that's beyond the interlocking has no fix: its after-run says so.
    const unfixed = new Set([...planted, ...after, ...limits, TREE, 'detection-stuck-authority']);
    for (const [name, body] of articles) {
      const fix = /<strong>The fix\.<\/strong>[\s\S]*?commit\/([0-9a-f]{7})">\1<\/a>/.exec(body);
      expect(fix === null, name).toBe(unfixed.has(name));
    }
  });

  it("follows each of the baseline's runs with its run again on the fixed code", () => {
    expect(baseline.size).toBe(4);
    const ids = [...articles.keys()];
    for (const name of baseline) {
      expect(ids.indexOf(`${name}-after`), name).toBe(ids.indexOf(name) + 1);
      const again = runs.find((r) => r.name === `${name}-after`);
      const before = runs.find((r) => r.name === name);
      expect(again?.line.plan, name).toEqual(before?.line.plan);
      expect(again?.line.violation, name).toBeUndefined();
      expect(again?.reproduced, name).toBe(true);
    }
  });

  it("gives every limit but milestone 4's a run whose own violation it marks", () => {
    const shown = LIMITS.filter((l) => l !== 'lateBraking');
    expect(limits.size).toBe(shown.length);
    for (const limit of shown) {
      const name = limit.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      const run = runs.find((r) => r.name === name);
      expect(run?.reproduced, name).toBe(true);
      expect(run?.message, name).toMatch(new RegExp(`^reproduced, as the stated limit ${limit}: `));
      expect(articles.get(name), name).toContain(`<code>${limit}</code></h3>`);
      // A run no seed of the hunt drew is said to be one made by hand.
      expect(foundIn(name).startsWith('Made by hand, not hunted: '), name).toBe(
        limit === 'bothDetectors',
      );
    }
  });

  it("counts milestone 7's bugs: one entry for each run of one, two of them seen twice", () => {
    const own = [...namesIn('0026-little-railway')].filter((n) => n !== TREE);
    // `-again` is a bug's second run, and `overran-unseen` held a second bug, fixed with it.
    const bugs = new Set(own.map((n) => n.replace(/-again$/, ''))).size + 1;
    expect(bugs).toBe(10);
    expect(text(page)).toContain('A second railway found ten more');
    expect(namesIn('0026-last-round-runs').size).toBe(6);
    expect(page).toContain(`the ${String(28 + 23 + bugs + 6)} bugs they found`);
  });

  describe("the last round's numbers, from its summaries", () => {
    const rounds = [
      { railway: 'network', seeds: 5_000 },
      { railway: 'little-railway', seeds: 1_000 },
    ].map(({ railway, seeds }) => {
      const folder = at(`docs/decisions/data/0026-last-round/${railway}/`);
      const summaries = readdirSync(folder)
        .filter((f) => f.endsWith('.json'))
        .map((f) => JSON.parse(readFileSync(new URL(f, folder), 'utf8')) as Summary);
      return { railway, seeds, summaries };
    });
    const n = (x: number) => x.toLocaleString('en-US');
    const row = (cells: string) =>
      [...cells.matchAll(/<td>(.*?)<\/td>/g)].map((m) => text(m[1] ?? ''));

    it('is every mix in both modes on both railways, at one commit, with nothing failed', () => {
      const versions = new Set<string>();
      for (const { railway, seeds, summaries } of rounds) {
        const drawn = summaries.map((s) => `${s.mode} ${s.mix}`).sort();
        const every = MIXES.flatMap((mix) => [`chaos ${mix}`, `contract ${mix}`]).sort();
        expect(drawn, railway).toEqual(every);
        for (const s of summaries) {
          const which = `${railway} ${s.mode} ${s.mix}`;
          versions.add(s.version);
          expect(s.railway ?? 'network', which).toBe(railway);
          expect(s.seeds, which).toEqual({ from: 1, to: seeds });
          expect(s, which).toMatchObject({ ran: seeds, failed: 0, violated: {}, failingSeeds: [] });
          expect(s.nondeterministic, which).toEqual([]);
          expect(s.checkedTwice, which).toBeGreaterThan(0);
        }
      }
      // A name with `+changes` would be a tree nobody could check out.
      expect([...versions]).toEqual([expect.stringMatching(/^[0-9a-f]{7}$/)]);
    });

    it("shows each mix's and mode's, and their totals", () => {
      for (const { railway, summaries } of rounds) {
        const time = (ms: number) =>
          railway === 'network' ? (ms / 3_600_000).toFixed(1) : `${(ms / 60_000).toFixed(0)} min`;
        const total = { ran: 0, faults: 0, failed: 0, expected: 0, ms: 0 };
        for (const s of summaries) {
          for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += s[key];
          const id = `${railway}-${s.mode}-${s.mix}`;
          const tr = new RegExp(`<tr data-summary="${id}">([\\s\\S]*?)</tr>`).exec(page);
          expect(row(tr?.[1] ?? ''), id).toEqual([
            s.mix,
            s.mode,
            n(s.ran),
            n(s.faults),
            n(s.failed),
            n(s.expected),
            time(s.ms),
          ]);
        }
        const table = new RegExp(`<table data-round="${railway}">([\\s\\S]*?)</table>`).exec(page);
        const foot = /<tfoot>([\s\S]*?)<\/tfoot>/.exec(table?.[1] ?? '')?.[1] ?? '';
        expect(row(foot).slice(2), railway).toEqual([
          n(total.ran),
          n(total.faults),
          n(total.failed),
          n(total.expected),
          time(total.ms),
        ]);
      }
      const ran = rounds.flatMap((r) => r.summaries).reduce((sum, s) => sum + s.ran, 0);
      expect(page).toContain(`The last round: ${n(ran)} seeds, no violations</h2>`);
    });

    it('shows what became of each kind of lie, none of them unnoticed', () => {
      const shown = [...page.matchAll(/<tr data-lie="([^"]+)">([\s\S]*?)<\/tr>/g)];
      const counted: string[] = [];
      for (const { railway, summaries } of rounds) {
        const lies: Record<string, number[]> = {};
        for (const [kind, t] of summaries.flatMap((s) => Object.entries(s.lies))) {
          const beyond = Object.values(t.beyond).reduce((a, b) => a + b, 0);
          const was = lies[kind] ?? [0, 0, 0, 0, 0];
          lies[kind] = [t.drawn, t.hid, t.noticed, beyond, t.unnoticed].map(
            (x, i) => x + (was[i] ?? 0),
          );
        }
        for (const [kind, counts] of Object.entries(lies)) {
          const id = `${railway}-${kind}`;
          counted.push(id);
          const cells = row(shown.find((m) => m[1] === id)?.[2] ?? '');
          expect([cells[0], ...cells.slice(2)], id).toEqual([kind, ...counts.map(n)]);
          expect(counts[4], id).toBe(0);
        }
      }
      expect(shown.map((m) => m[1]).sort()).toEqual(counted.sort());
    });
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
