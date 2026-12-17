// @ts-check
// Vite settings required by AGENTS.md §8: no inlined assets (the CSP has no
// data: sources), no modulepreload polyfill (it would be an inline script),
// and an ES module Worker that holds packages/core.
import path from 'node:path';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

/** The static pages besides the analyzer, served at clean URLs (/terms, /privacy). */
const STATIC_PAGES = ['terms', 'privacy'];

/**
 * Dev server only: serves /terms and /privacy from their .html files, as
 * Cloudflare Pages and scripts/serve-dist.mjs do.
 * @returns {import('vite').Plugin}
 */
function cleanUrlsInDev() {
  return {
    name: 'testdrift-clean-urls-in-dev',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        const page = request.url?.slice(1);
        if (page !== undefined && STATIC_PAGES.includes(page)) request.url = `/${page}.html`;
        next();
      });
    },
  };
}

export default defineConfig({
  root,
  plugins: [cleanUrlsInDev()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: {
        index: path.join(root, 'index.html'),
        terms: path.join(root, 'terms.html'),
        privacy: path.join(root, 'privacy.html'),
        notFound: path.join(root, '404.html'),
      },
    },
  },
  worker: {
    format: 'es',
  },
});
