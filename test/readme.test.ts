// The README's commands work as written: every npm command in its shell blocks runs a script
// package.json has. CI runs the example commands exactly as the README gives them.
import { readFileSync } from 'node:fs';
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
