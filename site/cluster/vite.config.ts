// `npm run cluster:page`: the panel for the real cluster, which the plant's process serves
// (cluster/server.ts). Apart from the site's build, so the site never carries it. Its folder has no
// .env, so whatever key the site is built with, this page has none, and loads no analytics.
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here('.'),
  envDir: here('.'),
  publicDir: here('../public'),
  plugins: [react()],
  // The scene is mostly Three.js, and loads after the panel, as on the site.
  build: { outDir: here('./dist'), emptyOutDir: true, chunkSizeWarningLimit: 900 },
});
