// Milestone 5, T9: the how-it-works page's "When the railway lies". Every paragraph and item in it
// cites what it says: a source for each fact about a real railway, checked against it when it was
// written, or the decision record for what Signal Box does. The real railway's sources are primary:
// the Hidden inquiry, UK law, RAIB, RSSB and the EU's railway agency.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = readFileSync(new URL('../../site/how-it-works/index.html', import.meta.url), 'utf8');
const section = /<h2 id="lies">([\s\S]*?)<h2 /.exec(page)?.[1] ?? '';

/** Each paragraph and list item of the section. */
const blocks = [...section.matchAll(/<(p|li)>([\s\S]*?)<\/\1>/g)].map((m) => m[2] ?? '');

/** The links in a fragment of HTML. */
const links = (html: string): string[] =>
  [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1] ?? '');

describe('"When the railway lies"', () => {
  it('is on the page, under its heading, linked from the hunt page', () => {
    expect(section).toMatch(/^When the railway lies<\/h2>/);
    expect(blocks.length).toBeGreaterThan(8);
    const hunt = readFileSync(new URL('../../site/hunt/index.html', import.meta.url), 'utf8');
    expect(section).toContain('href="/hunt/#wrong-side"');
    expect(hunt).toContain('<h2 id="wrong-side">');
  });

  it('cites something in every paragraph and item', () => {
    for (const block of blocks.filter((b) => !b.startsWith('Each cross-check'))) {
      expect(links(block), block.slice(0, 80)).not.toEqual([]);
    }
  });

  it('cites the real railway from primary sources only', () => {
    const outside = links(section).filter((l) => l.startsWith('http'));
    const hosts = new Set(outside.map((l) => new URL(l).hostname));
    const ours = (l: string) => l.startsWith('https://github.com/Fours/signal-box/');
    expect([...hosts].sort()).toEqual([
      'assets.digital.cabinet-office.gov.uk',
      'assets.publishing.service.gov.uk',
      'github.com',
      'legislation.gov.uk',
      'www.era.europa.eu',
      'www.gov.uk',
      'www.railwaysarchive.co.uk',
      'www.rssb.co.uk',
      'www.tectraining.co.uk',
    ]);
    expect(outside.filter((l) => l.includes('github.com')).every(ours)).toBe(true);
    // Clapham's facts are the Hidden report's.
    expect(section).toContain('DoT_Hidden001.pdf');
  });
});

// Milestone 6, T9: the close-up's section, with its picture.
describe('"The railway up close"', () => {
  const closeUp = /<h2 id="close-up">([\s\S]*?)<h2 /.exec(page)?.[1] ?? '';

  it('is on the page, and links to Little Railway and to its decision records', () => {
    expect(closeUp).toMatch(/^The railway up close<\/h2>/);
    expect(links(closeUp)).toContain('/little-railway/');
    const records = links(closeUp).filter((l) => l.includes('/docs/decisions/'));
    expect(records).toHaveLength(2);
    for (const link of records) {
      const file = link.slice(link.indexOf('docs/decisions/'));
      expect(existsSync(new URL(`../../${file}`, import.meta.url)), file).toBe(true);
    }
  });

  it('shows a picture, in words too, from a file the build can hash', () => {
    const src = /<img[^>]*src="([^"]+)"/.exec(closeUp)?.[1] ?? '';
    expect(existsSync(new URL(`../../site/how-it-works/${src}`, import.meta.url)), src).toBe(true);
    // Not from site/public/, whose names the build keeps: the deploy caches it for a year.
    expect(src).toMatch(/^\.\.\/src\//);
    expect(/<img[^>]*alt="([^"]+)"/.exec(closeUp)?.[1]).toMatch(/1T01/);
  });

  it('names the overlay by the words on its switch', () => {
    const scene = readFileSync(new URL('../../site/src/scene/Scene.tsx', import.meta.url), 'utf8');
    const words = 'Show what the interlocking believes';
    expect(closeUp.replace(/\s+/g, ' ')).toContain(`<strong>${words}</strong>`);
    expect(scene).toContain(words);
  });
});

// Milestone 7, T6: the page says how long a killed node's areas take to be back. That's measured, on
// real processes, and the numbers are decision 0033's.
describe('"When a node dies"', () => {
  it('gives the failover that was measured', () => {
    const data = new URL('../../docs/decisions/data/', import.meta.url);
    const file = readdirSync(data).findLast((f) => f.startsWith('0033-failover-')) ?? '';
    const { summary } = JSON.parse(readFileSync(new URL(file, data), 'utf8')) as {
      summary: {
        kills: number;
        areaBackMs: { median: number; worst: number };
        standMs: { worst: number };
        lapsed: number;
      };
    };
    const nodes = /<h2 id="nodes">([\s\S]*?)<h2 /.exec(page)?.[1] ?? '';
    const said = /About (\d+) seconds later, once its leases have run out/.exec(nodes)?.[1];
    expect(Number(said)).toBe(Math.round(summary.areaBackMs.median / 1_000));
    // Then the measurement itself (milestone 7, T9).
    const measured = nodes.replace(/\s+/g, ' ');
    const secs = (ms: number) => (ms / 1_000).toFixed(1);
    expect(measured).toContain(`It was done ${String(summary.kills)} times.`);
    expect(measured).toContain(
      `back after ${secs(summary.areaBackMs.median)} seconds at the median and ${secs(summary.areaBackMs.worst)} at the worst`,
    );
    expect(measured).toContain(
      `stood still because of it was ${secs(summary.standMs.worst)} seconds`,
    );
    expect(summary.lapsed).toBe(0);
  });
});
