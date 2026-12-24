// Proves the fences in eslint/fences.js hold, by linting planted code at paths in src/. The planted
// files never exist on disk: ESLint only uses the path to pick the rules.
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import config from '../eslint.config.js';
import { fences } from '../eslint/fences.js';

const eslint = new ESLint({
  cwd: new URL('..', import.meta.url).pathname,
  overrideConfigFile: true,
  overrideConfig: [{ files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } }, ...fences],
});

async function problems(path: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((m) => `${m.ruleId ?? 'parse'}: ${m.message}`);
}

describe('the import fences', () => {
  it.each([
    ['src/interlocking/area.ts', '../plant/index.js'],
    ['src/interlocking/deep/area.ts', '../../plant/points.js'],
    ['src/plant/plant.ts', '../interlocking/area.js'],
    ['src/layout/layout.ts', '../field/protocol.js'],
    ['src/layout/layout.ts', '../plant/index.js'],
    ['src/field/protocol.ts', '../plant/index.js'],
    ['src/field/protocol.ts', '../interlocking/area.js'],
    ['src/plant/plant.ts', '../sim/sim.js'],
    ['src/train/computer.ts', '../interlocking/index.js'],
    ['src/train/computer.ts', '../plant/index.js'],
    ['src/interlocking/area.ts', '../train/index.js'],
    ['src/plant/plant.ts', '../train/computer.js'],
    ['src/timetable/load.ts', '../interlocking/index.js'],
    ['src/timetable/load.ts', '../field/index.js'],
    ['src/layout/load.ts', '../timetable/index.js'],
    ['src/dispatcher/dispatcher.ts', '../plant/index.js'],
    ['src/dispatcher/dispatcher.ts', '../train/index.js'],
    ['src/dispatcher/dispatcher.ts', '../field/index.js'],
    ['src/dispatcher/dispatcher.ts', '../sim/index.js'],
    ['src/interlocking/area.ts', '../dispatcher/index.js'],
    ['src/train/computer.ts', '../dispatcher/index.js'],
    ['src/plant/plant.ts', '../dispatcher/index.js'],
    ['src/plant/plant.ts', '../timetable/index.js'],
    ['src/sim/sim.ts', '../worker/index.js'],
    ['src/plant/plant.ts', '../worker/live-run.js'],
    ['src/interlocking/area.ts', '../worker/index.js'],
    ['src/plant/plant.ts', '../rehearsal/index.js'],
    ['src/interlocking/area.ts', '../rehearsal/invariants.js'],
    ['src/train/computer.ts', '../rehearsal/index.js'],
    ['src/dispatcher/dispatcher.ts', '../rehearsal/index.js'],
    ['src/sim/network.ts', '../rehearsal/index.js'],
    ['src/rehearsal/scenario.ts', '../worker/index.js'],
  ])('%s may not import %s', async (path, target) => {
    const found = await problems(path, `import { x } from '${target}';\nexport const y = x;\n`);
    expect(found).toEqual([
      expect.stringMatching(/^no-restricted-imports: .* src\/\w+\/ may import only/),
    ]);
  });

  it.each([
    ['src/interlocking/area.ts', '../layout/index.js'],
    ['src/interlocking/area.ts', '../field/protocol.js'],
    ['src/plant/plant.ts', '../field/protocol.js'],
    ['src/plant/plant.ts', './plant-state.js'],
    ['src/field/protocol.ts', '../layout/index.js'],
    ['src/sim/sim.ts', '../plant/index.js'],
    ['src/sim/sim.ts', '../interlocking/area.js'],
    ['src/sim/sim.ts', '../train/index.js'],
    ['src/train/computer.ts', '../field/index.js'],
    ['src/train/computer.ts', '../layout/index.js'],
    ['src/layout/layout.ts', './routes.js'],
    ['src/interlocking/area.ts', '@kylewillett/troupe'],
    ['src/timetable/load.ts', '../layout/index.js'],
    ['src/dispatcher/dispatcher.ts', '../layout/index.js'],
    ['src/dispatcher/dispatcher.ts', '../timetable/index.js'],
    ['src/dispatcher/dispatcher.ts', '../interlocking/index.js'],
    ['src/sim/sim.ts', '../timetable/index.js'],
    ['src/sim/sim.ts', '../dispatcher/index.js'],
    ['src/worker/live-run.ts', '../sim/index.js'],
    ['src/worker/live-run.ts', '../plant/index.js'],
    ['src/worker/live-run.ts', '../interlocking/index.js'],
    ['src/worker/live-run.ts', '@kylewillett/troupe/testkit'],
    ['src/rehearsal/scenario.ts', '../sim/index.js'],
    ['src/rehearsal/scenario.ts', '../plant/index.js'],
    ['src/rehearsal/scenario.ts', '../interlocking/index.js'],
    ['src/rehearsal/scenario.ts', '@kylewillett/troupe/rehearsal'],
    ['src/worker/replay.ts', '../rehearsal/index.js'],
  ])('%s may import %s', async (path, target) => {
    const found = await problems(path, `import { x } from '${target}';\nexport const y = x;\n`);
    expect(found).toEqual([]);
  });
});

describe('the entry fence', () => {
  it.each([
    ['cluster/plant.ts', '../src/sim/index.js'],
    ['cluster/judge.ts', '../src/rehearsal/index.ts'],
    ['dev/runtime.ts', '../src/sim/index.js'],
    ['examples/outcome/outcome.ts', '../../src/index.ts'],
    ['scripts/schema.ts', '../src/layout/index.js'],
    ['site/src/worker.ts', '../../src/index.ts'],
    ['site/cluster/main.ts', '../../src/index.ts'],
    ['site/src/panel/protocol.ts', '../../../src/worker/protocol.js'],
    ['e2e/live.spec.ts', '../src/worker/index.js'],
  ])('%s may not import %s', async (path, target) => {
    const found = await problems(path, `import { x } from '${target}';\nexport const y = x;\n`);
    expect(found).toEqual([expect.stringMatching(/^no-restricted-imports: .*'signal-box'/)]);
  });

  it.each(['dev/runtime.ts', 'examples/outcome/outcome.ts'])(
    '%s may import signal-box, Troupe and its own files',
    async (path) => {
      const code = `import { a } from 'signal-box';\nimport { b } from '@kylewillett/troupe';\nimport { c } from './text.ts';\nexport const y = [a, b, c];\n`;
      expect(await problems(path, code)).toEqual([]);
    },
  );

  it('lets dev/ import the panel from site/src/panel/', async () => {
    const code = `import { c } from '../site/src/panel/routes.ts';\nexport const y = c;\n`;
    expect(await problems('dev/NetworkView.tsx', code)).toEqual([]);
  });
});

describe('the page fence', () => {
  const PAGE = 'site/src/panel/protocol.ts';

  it.each([
    "import { createLiveRun } from 'signal-box';",
    "import { railwayScenario } from 'signal-box/rehearsal';",
    "import { createActorSystem } from '@kylewillett/troupe';",
    "import { inMemoryPersistence } from '@kylewillett/troupe/persistence';",
    // Backstage's source attaches in the worker; the page has its client over the boundary.
    "import { backstage } from '@kylewillett/troupe/backstage';",
    "import { z } from 'zod';",
  ])('the page may not load %s', async (line) => {
    const found = await problems(PAGE, `${line}\nexport const y = 1;\n`);
    expect(found).toEqual([
      expect.stringMatching(
        /^@typescript-eslint\/no-restricted-imports: .*only types from the app/,
      ),
    ]);
  });

  it.each([
    "import type { PanelView } from 'signal-box';",
    "import { type PanelView } from 'signal-box';",
    "import type { ActorRef } from '@kylewillett/troupe';",
    "import { mountBackstage } from '@kylewillett/troupe/backstage/ui';",
    "import type { BackstageClient } from '@kylewillett/troupe/backstage';",
    "import { clock } from './clock.ts';",
  ])('the page may %s', async (line) => {
    expect(await problems(PAGE, `${line}\nexport const y = 1;\n`)).toEqual([]);
  });

  it.each(['self.postMessage(1)', 'postMessage(1)', 'importScripts("x")'])(
    "the page may not use the worker's global in %s",
    async (expression) => {
      const found = await problems(PAGE, `export const y = ${expression};\n`);
      expect(found).toEqual([expect.stringMatching(/^no-restricted-globals: .*worker's shell/)]);
    },
  );

  it("lets the page's tests load the app, since they aren't in its bundle", async () => {
    const code = `import { loadLayout } from 'signal-box';\nexport const y = loadLayout;\n`;
    expect(await problems('site/src/panel/Panel.test.tsx', code)).toEqual([]);
  });

  it("lets the worker's shell load the app and use the worker's globals", async () => {
    const code = `import { createLiveRun } from 'signal-box';\nself.postMessage(createLiveRun);\n`;
    expect(await problems('site/src/worker.ts', code)).toEqual([]);
  });
});

describe('the scene fences', () => {
  const RESTRICTED = /^@typescript-eslint\/no-restricted-imports: /;

  it.each([
    ['site/src/scene/model/track.ts', 'three', /render\/ imports Three\.js/],
    ['site/src/scene/model/track.ts', 'three/addons/math/Capsule.js', /render\/ imports Three\.js/],
    ['site/src/scene/model/track.ts', '../render/scene.ts', /never imports render/],
    ['site/src/scene/model/track.ts', 'react', /plain values/],
    [
      'site/src/scene/render/board.ts',
      '../../panel/words.ts',
      /nothing of the page but its tokens/,
    ],
    ['site/src/scene/render/board.ts', 'react', /Three\.js, not React/],
    ['site/src/scene/shell.ts', 'three', /render\/ imports Three\.js/],
    ['site/src/scene/shell.ts', './render/index.ts', /with import\(\)/],
    ['site/src/panel/geometry.ts', '../scene/render/scene.ts', /with import\(\)/],
    ['site/src/panel/geometry.ts', 'three', /render\/ imports Three\.js/],
  ])('%s may not import %s', async (path, target, message) => {
    const found = await problems(path, `import { x } from '${target}';\nexport const y = x;\n`);
    expect(found).toEqual([expect.stringMatching(RESTRICTED)]);
    expect(found[0]).toMatch(message);
  });

  it('keeps Three.js out of src/', async () => {
    const found = await problems(
      'src/layout/scene.ts',
      `import { Vector3 } from 'three';\nexport const y = Vector3;\n`,
    );
    expect(found).toEqual([expect.stringMatching(/^no-restricted-imports: .*Three\.js/)]);
  });

  it.each([
    ['site/src/scene/render/board.ts', "import * as THREE from 'three';"],
    [
      'site/src/scene/render/board.ts',
      "import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';",
    ],
    ['site/src/scene/render/board.ts', "import { boardOf } from '../model/index.ts';"],
    ['site/src/scene/render/palette.ts', "import tokens from '../../tokens.css?raw';"],
    ['site/src/scene/render/board.ts', "import { kit } from './kit.ts';"],
    ['site/src/scene/shell.ts', "import type { SceneHandle } from './render/index.ts';"],
    ['site/src/scene/shell.ts', "import { DEFAULT_BOARD } from './model/index.ts';"],
    ['site/src/scene/model/track.ts', "import type { PanelView } from 'signal-box';"],
  ])('%s may %s', async (path, line) => {
    expect(await problems(path, `${line}\nexport const y = 1;\n`)).toEqual([]);
  });

  it.each(['site/src/scene/render/board.ts', 'site/src/scene/model/track.ts'])(
    '%s draws no chance from Math.random',
    async (path) => {
      const found = await problems(path, 'export const y = Math.random();\n');
      expect(found).toEqual([expect.stringMatching(/^no-restricted-properties: .*seeded stream/)]);
    },
  );
});

describe('the runtime fences', () => {
  it('src/ may not import pg, and cluster/ may', async () => {
    const code = `import pg from 'pg';\nexport const y = pg;\n`;
    for (const path of ['src/layout/layout.ts', 'src/sim/network.ts']) {
      expect(await problems(path, code)).toEqual([
        expect.stringMatching(/^no-restricted-imports: .*must not import pg/),
      ]);
    }
    expect(await problems('cluster/database.ts', code)).toEqual([]);
  });

  it.each(['node:fs', 'fs', 'node:timers/promises'])('src/ may not import %s', async (target) => {
    const found = await problems(
      'src/plant/plant.ts',
      `import x from '${target}';\nexport const y = x;\n`,
    );
    expect(found).toEqual([expect.stringMatching(/^no-restricted-imports: .*Node built-ins/)]);
  });

  it.each([
    ['Date.now()', 'no-restricted-properties'],
    ['new Date()', 'no-restricted-syntax'],
    ['Date()', 'no-restricted-syntax'],
    ['performance.now()', 'no-restricted-properties'],
    ['Math.random()', 'no-restricted-properties'],
    ['setTimeout(() => 0, 10)', 'no-restricted-globals'],
    ['setInterval(() => 0, 10)', 'no-restricted-globals'],
    ['setImmediate(() => 0)', 'no-restricted-globals'],
    ['queueMicrotask(() => 0)', 'no-restricted-globals'],
    ['process.env', 'no-restricted-globals'],
    ['Buffer.from("x")', 'no-restricted-globals'],
  ])('src/ may not use %s', async (expression, rule) => {
    const found = await problems('src/interlocking/area.ts', `export const y = ${expression};\n`);
    expect(found).toEqual([expect.stringMatching(new RegExp(`^${rule}: `))]);
  });

  it('allows all of it outside src/', async () => {
    const code = `import fs from 'node:fs';\nexport const y = [fs, Date.now(), Math.random(), setTimeout(() => 0, 1)];\n`;
    expect(await problems('test/anything.test.ts', code)).toEqual([]);
  });
});

describe('the real config', () => {
  it('includes every fence', () => {
    for (const fence of fences) expect(config).toContain(fence);
  });
});
