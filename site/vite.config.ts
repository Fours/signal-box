// `npm run site` and `npm run site:build`: the demo site, served from site/, importing the app by
// its own name from source. The page imports only types from it, so the app's code loads in the
// worker only. Each build writes which modules went into which chunk to `dist/.vite/chunks.json`,
// so e2e/bundle.spec.ts can check that.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { recordedRuns } from './recorded-runs.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const repo = fileURLToPath(new URL('..', import.meta.url));
const outDir = join(root, 'dist');

/** One chunk of a build: the page's or the worker's. */
export interface ChunkList {
  readonly build: 'page' | 'worker';
  readonly file: string;
  readonly entry: boolean;
  /** The chunks it imports statically, which load with it. */
  readonly imports: readonly string[];
  /** Each module in it, relative to the repo. */
  readonly modules: readonly string[];
}

const chunks: ChunkList[] = [];

/** Lists each chunk's modules; the page's build, which ends after the worker's, writes them out. */
function listChunks(build: ChunkList['build']): Plugin {
  return {
    name: 'signal-box:list-chunks',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue;
        const modules = Object.keys(out.modules).map((id) => relative(repo, id.replace(/^\0/, '')));
        const { fileName: file, isEntry: entry, imports } = out;
        chunks.push({ build, file, entry, imports, modules });
      }
    },
    closeBundle() {
      if (build !== 'page') return;
      mkdirSync(join(outDir, '.vite'), { recursive: true });
      writeFileSync(join(outDir, '.vite', 'chunks.json'), `${JSON.stringify(chunks, null, 2)}\n`);
    },
  };
}

/**
 * The commit the site is built from, so a replay line from another says it may not reproduce
 * (milestone 4, T7). `+changes` for a build with changes not committed, and null outside git.
 */
function commit(): string | null {
  try {
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    const hash = git('rev-parse', '--short', 'HEAD');
    return git('status', '--porcelain', '--untracked-files=no') === '' ? hash : `${hash}+changes`;
  } catch {
    return null;
  }
}

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root,
  plugins: [react(), listChunks('page'), recordedRuns(join(repo, 'docs/decisions/data'))],
  define: { __SIGNAL_BOX_COMMIT__: JSON.stringify(commit()) },
  resolve: {
    alias: [
      { find: /^signal-box$/, replacement: source('../src/index.ts') },
      // Rehearsal, for replaying a line, which the worker loads only when one is played.
      { find: /^signal-box\/replay$/, replacement: source('../src/replay.ts') },
      { find: /^signal-box\/rehearsal$/, replacement: source('../src/rehearsal/index.ts') },
    ],
  },
  worker: { format: 'es', plugins: () => [listChunks('worker')] },
  build: {
    outDir,
    emptyOutDir: true,
    // The scene's chunk is mostly Three.js, about 550 kB of it, and loads after the panel.
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      // Five pages: the panel, on the demo network and on Little Railway, and the how-it-works, hunt
      // and design pages, which load none of it.
      input: {
        index: join(root, 'index.html'),
        littleRailway: join(root, 'little-railway/index.html'),
        howItWorks: join(root, 'how-it-works/index.html'),
        hunt: join(root, 'hunt/index.html'),
        design: join(root, 'design/index.html'),
      },
      // posthog-js in a chunk of its own, loaded only once the page is idle (src/analytics.ts).
      // The 3D scene's render/ and Three.js in another, loaded after the panel's first render
      // (milestone 6), with the panel's tokens it reads its palette from. Only those: model/, which
      // the page draws from too, stays in the page's chunk, or the scene's would load with the panel.
      output: {
        codeSplitting: {
          groups: [
            { name: 'posthog', test: /node_modules[\\/]posthog-js[\\/]/ },
            {
              name: 'scene',
              test: /node_modules[\\/]three[\\/]|site[\\/]src[\\/](?:scene[\\/]render[\\/]|tokens\.css\?raw)/,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
  server: { fs: { allow: ['..'] } },
});
