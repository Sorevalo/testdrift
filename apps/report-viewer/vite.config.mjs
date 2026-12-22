// @ts-check
// Builds the viewer for the generated report: one classic script and one
// stylesheet, written into the CLI package, which inlines them into every
// report (docs/adr/0005-report-viewer.md). The web app does not use this
// build; it imports the sources.
import path from 'node:path';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

export default defineConfig({
  root,
  build: {
    outDir: path.join(root, '..', '..', 'packages', 'cli', 'viewer'),
    emptyOutDir: true,
    target: 'es2022',
    lib: {
      entry: path.join(root, 'src', 'main.ts'),
      name: 'TestDriftReport',
      formats: ['iife'],
      fileName: () => 'viewer.js',
      cssFileName: 'viewer',
    },
  },
});
