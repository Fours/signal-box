// Milestone 7, T9: the write-up at /design/. Every number on the page is in a `data-n` span that names
// where it's from, and is compared here with that: the data a decision record keeps, the record's own
// words, or the option the code runs on. A digit outside one fails, but for the numbers of decision
// records, which are held to the record they link to, and the commands. A few numbers are in words,
// `one` or `twice`, and are tagged the same way.
//
// Every run it links to is one the site serves, on the page of the railway it's on. e2e/hunt.spec.ts
// plays every run the site serves to where it went wrong, or to its end.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allRuns, checkedRuns } from '../../site/recorded-runs.js';
import { DEFAULT_STALE_AFTER_MS, DEFAULT_TTL_MS } from '../../src/interlocking/index.js';
import { DEFAULT_CAB_HOLD_MS, DEFAULT_CYCLE_MS, DEFAULT_HOLD_MS } from '../../src/plant/index.js';
import { noticeMsOf, readLine } from '../../src/rehearsal/index.js';
import { DEFAULT_MARGIN_MS, DEFAULT_RENEW_MS } from '../../src/train/index.js';
import { FOUND } from '../rehearsal/found.js';

const at = (path: string) => new URL(`../../${path}`, import.meta.url);
const read = (path: string) => readFileSync(at(path), 'utf8');
const json = (path: string): unknown => JSON.parse(read(path));
const page = read('site/design/index.html');
const body = /<main[\s\S]*<\/main>/.exec(page)?.[0] ?? '';
const DATA = 'docs/decisions/data/';

/** The newest data file whose name starts with `prefix`. */
const newest = (prefix: string): string =>
  DATA +
  (readdirSync(at(DATA))
    .filter((f) => f.startsWith(prefix))
    .sort()
    .at(-1) ?? '');

/** A record's text, by its number, on one line. */
function record(id: string): string {
  const file = readdirSync(at('docs/decisions/')).find((f) => f.startsWith(`${id}-`));
  return read(`docs/decisions/${file ?? ''}`).replace(/\s+/g, ' ');
}

/** What `pattern` finds in a record's words. */
function said(id: string, pattern: RegExp): string {
  const found = pattern.exec(record(id))?.[1];
  if (found === undefined) throw new Error(`Decision ${id} doesn't say ${String(pattern)}`);
  return found;
}

/** A default of Troupe's leases, in seconds, from what its public types say. */
function lease(option: string): number {
  const types = read('node_modules/@kylewillett/troupe/dist/cluster/sharding.d.ts');
  const found = new RegExp(`Default ([\\d,]+)\\. \\*/\\s*${option}\\?: number`).exec(types)?.[1];
  return Number(found?.replace(/,/g, '')) / 1_000;
}

const n = (x: number) => x.toLocaleString('en-US');
const words = ['none', 'one', 'two', 'three', 'four', 'five'];
const word = (x: number) => words[x] ?? String(x);
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

interface Spread {
  readonly median: number;
  readonly worst: number;
}
const failover = (
  json(newest('0033-failover-')) as {
    summary: Record<'areaBackMs' | 'signalDangerMs' | 'cabHeldMs' | 'standMs', Spread> &
      Record<'kills' | 'lapsed' | 'incidents' | 'emergencyStops' | 'stands', number>;
  }
).summary;
const secs = (ms: number) => (ms / 1_000).toFixed(1);

const round = ['network', 'little-railway'].flatMap((railway) =>
  readdirSync(at(`${DATA}0026-last-round/${railway}/`)).map(
    (f) =>
      json(`${DATA}0026-last-round/${railway}/${f}`) as {
        ran: number;
        failed: number;
        lies: Record<
          string,
          { hid: number; noticed: number; beyond: Record<string, number>; unnoticed: number }
        >;
      },
  ),
);
const lies = round.flatMap((s) => Object.values(s.lies));

interface Mutants {
  readonly runs: readonly string[];
  readonly mutants: readonly {
    readonly outcome: {
      readonly outcome: 'caught' | 'stopped' | 'missed';
      readonly by?: string;
      readonly journalsDiffer?: number;
      readonly plantsDiffer?: number;
    };
  }[];
}
/** The sample of broken rules on the code the last round passed, and T7's before it. */
const mutants = json(newest('0034-railway-t8-last-')) as Mutants;
const earlier = json(newest('0034-railway-last-')) as Mutants;
const caught = (m: Mutants) => m.mutants.filter((x) => x.outcome.outcome === 'caught');

/** A bug's facts, from what the hunt recorded of it. */
function bug(prefix: string, name: string): Record<string, () => string> {
  const found = FOUND.find((b) => b.name === name);
  if (found === undefined) throw new Error(`No bug ${name}`);
  return {
    [`${prefix}.seed`]: () => String(found.seed),
    [`${prefix}.faults`]: () => String(found.faults),
    [`${prefix}.shrunk`]: () => word(found.shrunkTo),
  };
}
/** How long the first fault of a bug's shrunk line lasts, in ms. */
function lasts(name: string): number {
  const line = readLine(FOUND.find((b) => b.name === name)?.line ?? '');
  return (line.plan[0] as { ms: number }).ms;
}
/** How many of the hunt page's entries are between two of its headings. */
function entries(from: string, to: string): number {
  const hunt = read('site/hunt/index.html');
  const part = hunt.slice(hunt.indexOf(`<h2 id="${from}">`), hunt.indexOf(`<h2 id="${to}">`));
  return part.match(/<article class="bug"/g)?.length ?? 0;
}

/** Where each number on the page is from, by the name its span gives. */
const SOURCES: Readonly<Record<string, () => string>> = {
  stopM: () => said('0025', /beyond the (\d+) m it needs/),
  ttlS: () => String(DEFAULT_TTL_MS / 1_000),
  renewS: () => String(DEFAULT_RENEW_MS / 1_000),
  marginS: () => String(DEFAULT_MARGIN_MS / 1_000),
  holderS: () => String((DEFAULT_TTL_MS - DEFAULT_MARGIN_MS) / 1_000),
  leaseS: () => String(lease('ttlMs')),
  leaseRenewS: () => String(lease('renewMs')),
  leaseMarginS: () => String(lease('marginMs')),
  leaseHolderS: () => String(lease('ttlMs') - lease('marginMs')),
  cyclesPerS: () => ({ 2: 'twice' })[1_000 / DEFAULT_CYCLE_MS] ?? '',
  holdS: () => String(DEFAULT_HOLD_MS / 1_000),
  staleS: () => String(DEFAULT_STALE_AFTER_MS / 1_000),
  cabHoldS: () => String(DEFAULT_CAB_HOLD_MS / 1_000),
  noticeS: () => String(noticeMsOf('site') / 1_000),

  'hunt.minutes': () =>
    /in a (\w+)-minute run/.exec(
      (json('timetables/network-rush.json') as { description: string }).description,
    )?.[1] ?? '',
  bugs4: () => String(entries('unsafe', 'planted')),
  stuck4: () => String(entries('stuck', 'planted')),
  ...bug('handoff', 'handoff-after-restart'),
  'handoff.hangS': () => String(Math.round(lasts('handoff-after-restart') / 1_000)),
  ...bug('behind', 'behind-the-next-train'),
  ...bug('tail', 'standing-tail'),
  'tail.onM': () =>
    said('0026', /b2 stood under an emergency stop for ten minutes, .*?and (1\.3) m of/),
  'tail.marginM': () => said('0023', /The margin is (\d+) m,/),
  'round.seeds': () => n(sum(round.map((s) => s.ran))),
  'round1.failed': () => said('0026', /\| 1 \| 5afc723 \| (\d+) runs, on 13 seeds/),
  'lies.hid': () => n(sum(lies.map((l) => l.hid))),
  'lies.noticed': () => n(sum(lies.map((l) => l.noticed))),
  'lies.beyond': () => n(sum(lies.flatMap((l) => Object.values(l.beyond)))),
  signaller: () => said('0026', /At least a (quarter) of the seeds of `heavy` and `lies` end with/),

  'planted.all': () => said('0026', /The planted bugs,\*\* all (sixteen) hunted again/),
  'planted.found': () => said('0026', /(eleven) found and five tolerated/),
  'planted.tolerated': () => said('0026', /eleven found and (five) tolerated/),
  'mutants.tried': () => {
    expect(earlier.mutants).toHaveLength(mutants.mutants.length);
    return String(mutants.mutants.length);
  },
  'mutants.runs': () => String(mutants.runs.length),
  'mutants.caught': () => String(caught(mutants).length),
  'mutants.earlier': () => String(caught(earlier).length),
  'mutants.stuck': () =>
    String(
      caught(mutants).filter((m) =>
        ['timetableRecovers', 'noRoutesLeftLocked'].includes(m.outcome.by ?? ''),
      ).length,
    ),
  'mutants.same': () =>
    String(
      mutants.mutants.filter(
        ({ outcome: o }) =>
          o.outcome === 'missed' && o.journalsDiffer === 0 && o.plantsDiffer === 0,
      ).length,
    ),
  'rules.score': () =>
    String(Math.floor(Number(said('0034', /\| `rules` \| 95\.15 \| ([\d.]+) \|/)))),
  'judge.faults': () => said('0034', /\*\*(Three) faults in the judge,\*\*/).toLowerCase(),

  'clock.checkMs': () => said('0025', /each process may be (\d+) ms from the database's clock/),
  'clock.okMs': () => said('0025', /Up to (\d+) ms, every train that struck something/),
  'clock.badMs': () => said('0025', /From (\d+) ms, the area lets a train run into something/),
  'failover.kills': () => String(failover.kills),
  'failover.stands': () => word(failover.stands),
  'failover.standWorst': () => secs(failover.standMs.worst),
  'failover.areaBack.median': () => secs(failover.areaBackMs.median),
  'failover.areaBack.worst': () => secs(failover.areaBackMs.worst),
  'failover.signalDanger.median': () => secs(failover.signalDangerMs.median),
  'failover.signalDanger.worst': () => secs(failover.signalDangerMs.worst),
  'failover.cabHeld.median': () => secs(failover.cabHeldMs.median),
  'failover.cabHeld.worst': () => secs(failover.cabHeldMs.worst),
};

/** Each tagged number, in order: its name and what the page says. */
const tagged = [...body.matchAll(/<(span|tspan) data-n="([\w.]+)"\s*>([^<]*)<\/\1\s*>/g)].map(
  (m) => ({ name: m[2] ?? '', says: m[3] ?? '' }),
);

describe('the write-up', () => {
  it('gives each number as its source has it', () => {
    expect(tagged.length).toBeGreaterThan(60);
    for (const { name, says } of tagged) {
      expect(SOURCES[name], `${name} has no source`).toBeDefined();
      expect(says, name).toBe(SOURCES[name]?.());
    }
    // And no source is left over from a number the page no longer gives.
    expect([...new Set(tagged.map((t) => t.name))].sort()).toEqual(Object.keys(SOURCES).sort());
  });

  it('has no number without one', () => {
    const rest = body
      .replace(/<(span|tspan) data-n="[\w.]+"\s*>[^<]*<\/\1\s*>/g, '')
      // The timeline's own scale, checked with its bars below.
      .replace(/<g class="l-scale">[\s\S]*?<\/g>/g, '')
      .replace(/<pre>[\s\S]*?<\/pre>/g, '')
      .replace(/<a\s[^>]*data-record[^>]*>[^<]*<\/a\s*>/g, '');
    const text = rest.replace(/<[^>]+>/g, ' ');
    expect(text.match(/.{0,30}\d.{0,30}/g) ?? []).toEqual([]);
    const alts = [...body.matchAll(/(?:alt|aria-label)="([^"]*)"/g)].map((m) => m[1] ?? '');
    // Trains are named by their headcodes in a picture's words.
    const spoken = alts.map((a) => a.replace(/\b\d[A-Z]\d\d\b/g, ''));
    expect(spoken.filter((a) => /\d/.test(a))).toEqual([]);
  });

  it('claims nothing the failover or the last round would deny', () => {
    // "No train's permission ran out", "nothing was hit", and "none of them broke a rule".
    expect(failover).toMatchObject({ lapsed: 0, incidents: 0, emergencyStops: 0 });
    expect(sum(round.map((s) => s.failed))).toBe(0);
    expect(sum(lies.map((l) => l.unnoticed))).toBe(0);
    // "Less than a minute".
    expect(lasts('behind-the-next-train')).toBeLessThan(60_000);
  });

  it('links each decision to its record, by its number', () => {
    const links = [...body.matchAll(/<a\s+data-record\s+href="([^"]+)"\s*>([^<]*)<\/a\s*>/g)].map(
      (m) => ({ href: m[1] ?? '', says: m[2] ?? '' }),
    );
    expect(links.length).toBeGreaterThan(12);
    for (const { href, says } of links) {
      const [, repo, id] =
        /^https:\/\/github\.com\/Fours\/([\w-]+)\/blob\/main\/docs\/decisions\/(\d{4})-[\w-]+\.md$/.exec(
          href,
        ) ?? [];
      expect(says, href).toBe(
        repo === 'troupe' ? `Troupe's decision ${id ?? ''}` : `Decision ${id ?? ''}`,
      );
      if (repo === 'troupe') continue;
      expect(existsSync(at(href.slice(href.indexOf('docs/decisions/')))), href).toBe(true);
    }
  });

  it('links only to runs the site serves, on the railway each is on', () => {
    const { runs } = allRuns(at(DATA).pathname);
    const linked = [...body.matchAll(/href="([^"]*)#recorded=([\w-]+)"/g)];
    expect(linked.map((m) => m[2])).toEqual([
      'handoff-after-restart',
      'behind-the-next-train',
      'standing-tail',
      'track-circuit-clear-unnoticed',
      'track-circuit-clear-unnoticed-after',
    ]);
    // All five are on the network, so on the panel's own page.
    const little = checkedRuns(at(`${DATA}0026-little-railway`).pathname).runs;
    for (const [, path, name = ''] of linked) {
      expect(runs.has(name), name).toBe(true);
      expect(little.has(name), name).toBe(false);
      expect(path, name).toBe('/?speed=16');
    }
  });

  it('draws the two leases to the scale it gives', () => {
    const svg = /<figure class="leases">([\s\S]*?)<\/figure>/.exec(body)?.[1] ?? '';
    const attr = (tag: string, name: string) =>
      Number(new RegExp(`\\s${name}="([\\d.]+)"`).exec(tag)?.[1]);
    const marks = [...svg.matchAll(/<text[^>]*x="(\d+)"[^>]*>(\d+)( s)?<\/text\s*>/g)];
    const scale = marks.map((m) => [Number(m[2]), Number(m[1])] as const);
    expect(scale.map(([s]) => s)).toEqual([0, 20, 40, 60]);
    const x = (s: number) => 14 + 5 * s;
    for (const [s, drawn] of scale) expect(drawn).toBe(x(s));
    const bar = (name: string) => {
      const tag = new RegExp(`<rect[^>]*data-bar="${name}"[^>]*>`).exec(svg)?.[0] ?? '';
      return [attr(tag, 'x'), attr(tag, 'x') + attr(tag, 'width')];
    };
    const holder = lease('ttlMs') - lease('marginMs');
    expect(bar('lease')).toEqual([x(0), x(holder)]);
    expect(bar('lease-margin')).toEqual([x(holder), x(lease('ttlMs'))]);
    const [ttl, margin] = [DEFAULT_TTL_MS / 1_000, DEFAULT_MARGIN_MS / 1_000];
    expect(bar('authority')).toEqual([x(0), x(ttl - margin)]);
    expect(bar('authority-margin')).toEqual([x(ttl - margin), x(ttl)]);
    const back = [...svg.matchAll(/<line[^>]*class="l-back"[^>]*>/g)].map((m) => attr(m[0], 'x1'));
    expect(back).toHaveLength(2);
    for (const drawn of back) {
      expect(Math.abs(drawn - x(failover.areaBackMs.worst / 1_000))).toBeLessThan(1);
    }
  });

  it('shows each picture in words too, from a file the build can hash', () => {
    const pictures = [...body.matchAll(/<img[^>]*>/g)].map((m) => m[0]);
    expect(pictures.length).toBeGreaterThan(3);
    for (const img of pictures) {
      const src = /src="([^"]+)"/.exec(img)?.[1] ?? '';
      // Not from site/public/, whose names the build keeps: the deploy caches it for a year.
      expect(src).toMatch(/^\.\.\/src\/design\//);
      expect(existsSync(new URL(src, at('site/design/index.html'))), src).toBe(true);
      expect(/alt="([^"]+)"/.exec(img)?.[1]?.length, src).toBeGreaterThan(40);
    }
  });
});
