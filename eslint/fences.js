// The rules that keep src/ honest, kept apart from the rest of the lint config so
// test/lint-fences.test.ts can prove them without type information.
//
// - The plant and the control system never import each other (decision 0001), and the
//   interlocking and the train's computer, which talk over the radio, never import each other.
//   Each folder in src/ may import only the folders the specs' "Repo shape" gives it.
// - src/ runs on any runtime, from milestone 3 in a browser's Web Worker, so it uses no Node
//   built-ins or globals.
// - src/ reads time and chance only through what it's handed (decision 0003).
// - src/ never imports `pg`: sockets, the database, the environment and the clock are all in
//   cluster/, the railway as processes (milestone 7).
// - cluster/, dev/, examples/, scripts/, site/ and e2e/ reach src/ only through the app's own name,
//   `signal-box`, its Rehearsal entry, `signal-box/rehearsal`, and its replay entry,
//   `signal-box/replay`, so they use what those export and nothing else. src/rehearsal/ judges the plant and the control system side by side, and
//   nothing but worker/ imports it (milestone 4).
// - The site's page imports only types from the app, and nothing of Troupe but Backstage's UI, so
//   its bundle holds no Troupe core, no Zod and no simulation. Only the worker's shell,
//   site/src/worker.ts, loads the app, and only it touches the worker's globals (milestone 3).
// - Only site/src/scene/render/ imports Three.js, and the page reaches it only by a dynamic
//   import, so Three.js loads after the panel. site/src/scene/model/ is plain values, with no
//   Three.js, no React and nothing of render/, so it runs under Vitest in Node. render/ draws what
//   model/ says, and reaches nothing else of the page but its tokens. The scene draws chance from a
//   seeded stream, never Math.random (milestone 6).
import { builtinModules } from 'node:module';
import tseslint from 'typescript-eslint';

/** The folders of src/, and which of them each may import. */
/** @type {Record<string, string[]>} */
const ALLOWED = {
  layout: [],
  timetable: ['layout'],
  field: ['layout'],
  plant: ['layout', 'field'],
  interlocking: ['layout', 'field'],
  train: ['layout', 'field'],
  dispatcher: ['layout', 'timetable', 'interlocking'],
  sim: ['layout', 'timetable', 'field', 'plant', 'interlocking', 'train', 'dispatcher'],
  rehearsal: [
    'layout',
    'timetable',
    'field',
    'plant',
    'interlocking',
    'train',
    'dispatcher',
    'sim',
  ],
  worker: [
    'layout',
    'timetable',
    'field',
    'plant',
    'interlocking',
    'train',
    'dispatcher',
    'sim',
    'rehearsal',
  ],
};

const FOLDERS = Object.keys(ALLOWED);

const threeOnly = 'Only site/src/scene/render/ imports Three.js (milestone 6, "Repo shape").';
const three = { group: ['three', 'three/*'], message: threeOnly };

const nodeBan = {
  paths: builtinModules
    .filter((name) => !name.startsWith('_'))
    .map((name) => ({ name, message: 'src/ must not import Node built-ins.' })),
  patterns: [
    { group: ['node:*'], message: 'src/ must not import Node built-ins.' },
    {
      group: ['pg', 'pg/*'],
      message: 'src/ must not import pg: only cluster/ does (milestone 7).',
    },
    three,
  ],
};

/**
 * One folder's import rule: the Node ban, plus every folder it may not reach.
 * @param {string} folder
 * @returns {import('eslint').Linter.RuleEntry}
 */
function importsFor(folder) {
  const banned = FOLDERS.filter(
    (other) => other !== folder && !(ALLOWED[folder] ?? []).includes(other),
  );
  const patterns = [...nodeBan.patterns];
  if (banned.length > 0) {
    patterns.push({
      // Matches a path segment exactly, so `../plant/index.js` is caught and `./plant-state.js`
      // isn't.
      regex: `(^|/)(${banned.join('|')})(/|$)`,
      message: `src/${folder}/ may import only ${(ALLOWED[folder] ?? []).map((f) => `src/${f}/`).join(', ') || 'itself'} (see the milestone specs, "Repo shape").`,
    });
  }
  return ['error', { paths: nodeBan.paths, patterns }];
}

const time = 'Read time from the injected scheduler (decision 0003).';
const chance = 'Draw chance from the injected random stream (decision 0003).';
const schedule = 'Schedule work on the injected scheduler or actor timers (decision 0003).';
const node = 'src/ must not use Node globals.';
const page =
  "The page imports only types from the app, and only Backstage's UI from Troupe: the railway runs in the worker.";

/**
 * The page's import rule, with more patterns: only types from the app, nothing of Troupe but
 * Backstage's UI, and no Zod. One rule entry per file, since a later entry replaces an earlier one.
 * @param {...Record<string, unknown>} more
 * @returns {import('eslint').Linter.RuleEntry}
 */
function pageImports(...more) {
  return [
    'error',
    {
      paths: [
        { name: 'signal-box', message: page, allowTypeImports: true },
        { name: 'signal-box/rehearsal', message: page, allowTypeImports: true },
        { name: 'signal-box/replay', message: page, allowTypeImports: true },
      ],
      patterns: [
        {
          // Troupe, except Backstage's UI, which the page loads when it's opened (T8).
          regex: '^@kylewillett/troupe(?!/backstage/ui$)(/|$)',
          message: page,
          allowTypeImports: true,
        },
        { group: ['zod', 'zod/*'], message: page, allowTypeImports: true },
        ...more,
      ],
    },
  ];
}

/** render/ is loaded by a dynamic import, after the panel's first render: never statically. */
const staticRender = {
  regex: '(^|/)render(/|$)',
  message: "Load the scene's render/ with import(), after the panel's first render (milestone 6).",
  allowTypeImports: true,
};

/** @type {import('eslint').Linter.Config[]} */
export const fences = [
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', nodeBan],
      'no-restricted-globals': [
        'error',
        { name: 'process', message: node },
        { name: 'Buffer', message: node },
        { name: 'setTimeout', message: schedule },
        { name: 'setInterval', message: schedule },
        { name: 'setImmediate', message: schedule },
        { name: 'queueMicrotask', message: schedule },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: time },
        { object: 'performance', property: 'now', message: time },
        { object: 'Math', property: 'random', message: chance },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "NewExpression[callee.name='Date']", message: time },
        { selector: "CallExpression[callee.name='Date']", message: time },
      ],
    },
  },
  ...FOLDERS.map((folder) => ({
    files: [`src/${folder}/**/*.ts`],
    rules: { 'no-restricted-imports': importsFor(folder) },
  })),
  {
    files: [
      'cluster/**/*.ts',
      'dev/**/*.{ts,tsx}',
      'examples/**/*.ts',
      'scripts/**/*.ts',
      'site/**/*.{ts,tsx}',
      'e2e/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // The app's own src/, reached by climbing out: site/src/ and its folders are fine.
              regex: '^(\\.\\./)+src(/|$)',
              message: "Import the app as 'signal-box', its public entry, not from src/.",
            },
          ],
        },
      ],
    },
  },
  {
    // The real cluster's page is the site's app, one folder over: `../src/` is site/src/.
    files: ['site/cluster/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(\\.\\./){2,}src(/|$)',
              message: "Import the app as 'signal-box', its public entry, not from src/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ['site/src/**/*.{ts,tsx}', 'site/cluster/**/*.{ts,tsx}'],
    // The worker's shell loads the app; tests aren't in the page's bundle, so may load it too.
    ignores: ['site/src/worker.ts', 'site/**/*.test.{ts,tsx}', 'site/cluster/vite.config.ts'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      '@typescript-eslint/no-restricted-imports': pageImports(three, staticRender),
      'no-restricted-globals': [
        'error',
        ...['self', 'postMessage', 'onmessage', 'importScripts'].map((name) => ({
          name,
          message: "Only the worker's shell, site/src/worker.ts, touches the worker's globals.",
        })),
      ],
    },
  },
  {
    files: ['site/src/scene/**/*.{ts,tsx}'],
    ignores: ['site/src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            "Draw the scene's chance from its seeded stream, so a board is the same each time.",
        },
      ],
    },
  },
  {
    files: ['site/src/scene/model/**/*.{ts,tsx}'],
    ignores: ['site/src/**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': pageImports(
        { ...three, message: `${threeOnly} model/ is plain values, run in Node.` },
        {
          regex: '(^|/)render(/|$)',
          message: 'model/ says what to draw; render/ draws it, so model/ never imports render/.',
        },
        {
          group: ['react', 'react/*', 'react-dom', 'react-dom/*'],
          message: 'model/ is plain values.',
        },
      ),
    },
  },
  {
    files: ['site/src/scene/render/**/*.{ts,tsx}'],
    ignores: ['site/src/**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': pageImports(
        {
          // Out of scene/ to anything but the panel's tokens, which the palette reads.
          regex: '^\\.\\./\\.\\./(?!tokens\\.css\\?raw$)',
          message:
            'render/ draws what model/ says, and reaches nothing of the page but its tokens.',
        },
        {
          group: ['react', 'react/*', 'react-dom', 'react-dom/*'],
          message: 'render/ is Three.js, not React.',
        },
      ),
    },
  },
];
