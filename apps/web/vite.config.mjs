// @ts-check
// Vite settings required by AGENTS.md §8: no inlined assets (the CSP has no
// data: sources), no modulepreload polyfill (it would be an inline script),
// and an ES module Worker that holds packages/core.
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
  worker: {
    format: 'es',
  },
});
