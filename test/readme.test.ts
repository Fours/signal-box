// The README's commands work as written: every npm command in its shell blocks, and in its words,
// runs a script package.json has, as do DEPLOY.md's. CI runs the example commands exactly as the
// README gives them, and the site's tests (T9). Every file the README links to or shows is there.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

it('names only scripts that exist', () => {
  const readme = read('README.md');
  const scripts = Object.keys(
    (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts,
  );
  const blocks = [...readme.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
  const commands = blocks.flatMap((b) => b.split('\n')).map((line) => line.split('#')[0]?.trim());
  const named = commands.flatMap((c) => {
    const match = /^npm (?:run )?(\S+)/.exec(c ?? '');
    return match?.[1] === undefined ? [] : [match[1]];
  });
  expect(named).toContain('example');
  expect(named).toContain('example:network');
  expect(named).toContain('dev');
  for (const script of ['site', 'site:build', 'test:e2e', 'deploy', 'hunt']) {
    expect(named).toContain(script);
  }
  for (const name of named) {
    if (name === 'install') continue;
    expect(scripts, `npm run ${name}`).toContain(name);
  }
});

it('runs the example in CI as the README gives it', () => {
  const readme = read('README.md');
  const ci = read('.github/workflows/ci.yml');
  for (const command of [
    'npm run example',
    'npm run example -- --restart-at 40s',
    'npm run example:network',
    'npm run example:network -- --kill node-2 --at 20m',
  ]) {
    expect(readme).toContain(`\n${command}\n`);
    expect(ci).toContain(`- run: ${command}\n`);
  }
});

it('runs the railway in Docker in CI, by the commands the README gives', () => {
  const readme = read('README.md');
  expect(readme).toContain('\nnpm run cluster:up\n');
  expect(readme).toContain('\nnpm run cluster:kill -- node-2\n');
  expect(read('.github/workflows/ci.yml')).toContain('- run: npm run cluster:smoke\n');
});

it('names only scripts that exist in its words, and in DEPLOY.md', () => {
  const scripts = Object.keys(
    (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts,
  );
  for (const file of ['README.md', 'DEPLOY.md']) {
    const named = [...read(file).matchAll(/`npm run ([\w:-]+)/g)].map((m) => m[1] ?? '');
    expect(named.length, file).toBeGreaterThan(0);
    for (const name of named) expect(scripts, `${file}: npm run ${name}`).toContain(name);
  }
});

it('runs the site in a browser in CI, every project of its tests once', () => {
  const ci = read('.github/workflows/ci.yml');
  expect(ci).toContain('- run: npx playwright install --with-deps chromium\n');
  // CI splits the projects between two jobs by name, so one it doesn't name would never run. The
  // ones an environment variable adds, which measure or take pictures, are indented further.
  const projects = [...read('playwright.config.ts').matchAll(/^ {6}name: '([\w-]+)',$/gm)];
  const commands = [...ci.matchAll(/npm run test:e2e --\s+((?:--project=[\w-]+\s+)+)/g)];
  const run = commands.flatMap((c) => [...(c[1] ?? '').matchAll(/--project=([\w-]+)/g)]);
  const names = (found: RegExpExecArray[]) => found.map((m) => m[1]).sort();
  expect(names(projects)).toContain('scene');
  expect(names(run)).toEqual(names(projects));
  expect(ci.match(/npm run test:e2e(?![\w:-])/g)).toHaveLength(commands.length);
});

it("runs the real cluster's panel in a browser in CI, every project of its tests", () => {
  // With no project named, it runs them all.
  expect(read('.github/workflows/ci.yml')).toContain('- run: npm run test:e2e:cluster\n');
});

it('links only to files that exist', () => {
  const readme = read('README.md');
  const local = [...readme.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
    .map((m) => m[1] ?? '')
    .filter((target) => !/^[a-z]+:/.test(target));
  expect(local).toContain('docs/images/panel.png');
  for (const target of local) {
    expect(existsSync(new URL(`../${target}`, import.meta.url)), target).toBe(true);
  }
});

it("gives the hunt page's line to replay, and the hunt's commands as CI runs them", () => {
  const readme = read('README.md');
  const page = read('site/hunt/index.html');
  const line = /npm run hunt -- --replay '([^']+)'\n/.exec(readme)?.[1];
  expect(line).toBeDefined();
  expect(page).toMatch(new RegExp(`<p class="line">\\s*<code\\s*>${line ?? '-'}</code`));
  expect(readme).toContain('\nnpm run hunt -- --seeds 1..1000\n');
  expect(read('.github/workflows/ci.yml')).toContain('npm run hunt -- --seeds 1..100');
});

// Milestone 7, T9: the README's tables and figures are the newest measurement's.
const data = (prefix: string): unknown => {
  const dir = new URL('../docs/decisions/data/', import.meta.url);
  const file = readdirSync(dir).findLast((f) => f.startsWith(prefix)) ?? '';
  return JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
};

it('gives what a killed node costs as it was measured', () => {
  interface Spread {
    readonly median: number;
    readonly worst: number;
  }
  const { summary } = data('0033-failover-') as {
    summary: { kills: number } & Record<string, Spread>;
  };
  const part = /### What a killed node costs\n([\s\S]*?)\n## /.exec(read('README.md'))?.[1] ?? '';
  expect(part).toContain(`${String(summary.kills)} kills`);
  const rows = [...part.matchAll(/^\| ([^|]+) \| ([\d.]+) \| ([\d.]+) \|$/gm)].map((m) =>
    m.slice(1),
  );
  const row = (says: string, of: string) => {
    const { median, worst } = summary[of] ?? { median: Number.NaN, worst: Number.NaN };
    return [says, (median / 1_000).toFixed(1), (worst / 1_000).toFixed(1)];
  };
  expect(rows).toEqual([
    row('The area running on another node', 'areaBackMs'),
    row('The dispatcher running on another node', 'dispatcherBackMs'),
    row("A train's computer running on another node", 'trainBackMs'),
    row('A signal at danger that had been at proceed', 'signalDangerMs'),
    row('A cab braking on its own, hearing no computer', 'cabHeldMs'),
  ]);
});

it('gives the mutation runs as decision 0034 has them', () => {
  const readme = read('README.md');
  const record = read('docs/decisions/0034-mutation-testing.md');
  const last = (target: string) =>
    new RegExp(`\\| \`${target}\` \\| [\\d.]+ \\| ([\\d.]+) \\|`).exec(record)?.[1] ?? '';
  expect(readme).toContain(
    `${last('rules')}% of the rules' mutants and ${last('invariants')}% of the invariants'`,
  );
  const { mutants } = data('0034-railway-t8-last-') as {
    mutants: {
      outcome: { outcome: string; by?: string; journalsDiffer?: number; plantsDiffer?: number };
    }[];
  };
  const outcomes = mutants.map((m) => m.outcome);
  const caught = outcomes.filter((o) => o.outcome === 'caught');
  const missed = outcomes.filter((o) => o.outcome === 'missed');
  const stuck = caught.filter((o) =>
    ['timetableRecovers', 'noRoutesLeftLocked'].includes(o.by ?? ''),
  );
  const same = missed.filter((o) => o.journalsDiffer === 0 && o.plantsDiffer === 0);
  const [n, c, st, sa, m] = [mutants, caught, stuck, same, missed].map((x) => String(x.length));
  expect(readme).toContain(`It caught ${c ?? ''} of the ${n ?? ''}.`);
  expect(readme).toContain(`${st ?? ''} of the ${c ?? ''} were caught because`);
  expect(readme).toContain(`${sa ?? ''} of the ${m ?? ''} missed changed nothing`);
});
