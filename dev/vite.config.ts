// `npm run dev`: the dev view, served from dev/, importing the app by its own name from source.
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: { 'signal-box': fileURLToPath(new URL('../src/index.ts', import.meta.url)) },
  },
  server: { fs: { allow: ['..'] } },
});
