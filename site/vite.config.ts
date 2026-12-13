// `npm run site` and `npm run site:build`: the demo site, served from site/, importing the app by
// its own name from source. The page imports only types from it, so the app's code loads in the
// worker only. Each build writes which modules went into which chunk to `dist/.vite/chunks.json`,
// so e2e/bundle.spec.ts can check that.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const repo = fileURLToPath(new URL('..', import.meta.url));
const outDir = join(root, 'dist');

/** One chunk of a build: the page's or the worker's. */
export interface ChunkList {
  readonly build: 'page' | 'worker';
  readonly file: string;
  readonly entry: boolean;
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
        chunks.push({ build, file: out.fileName, entry: out.isEntry, modules });
      }
    },
    closeBundle() {
      if (build !== 'page') return;
      mkdirSync(join(outDir, '.vite'), { recursive: true });
      writeFileSync(join(outDir, '.vite', 'chunks.json'), `${JSON.stringify(chunks, null, 2)}\n`);
    },
  };
}

export default defineConfig({
  root,
  plugins: [react(), listChunks('page')],
  resolve: {
    alias: { 'signal-box': fileURLToPath(new URL('../src/index.ts', import.meta.url)) },
  },
  worker: { format: 'es', plugins: () => [listChunks('worker')] },
  build: {
    outDir,
    emptyOutDir: true,
    rolldownOptions: {
      // Two pages: the panel, and the how-it-works page, which loads none of it.
      input: { index: join(root, 'index.html'), howItWorks: join(root, 'how-it-works/index.html') },
      // posthog-js in a chunk of its own, loaded only once the page is idle (src/analytics.ts).
      output: {
        codeSplitting: { groups: [{ name: 'posthog', test: /node_modules[\\/]posthog-js[\\/]/ }] },
      },
    },
  },
  server: { fs: { allow: ['..'] } },
});
