// @ts-check
// Vite settings required by AGENTS.md §8: no inlined assets (the CSP has no
// data: sources), no modulepreload polyfill (it would be an inline script),
// and an ES module Worker that holds packages/core.
import path from 'node:path';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

/** The pages besides the analyzer, by their clean address: /terms is terms.html. */
const STATIC_PAGES = [
  'terms',
  'privacy',
  'reporter',
  'guides',
  'guides/open-playwright-report',
  'guides/merge-playwright-reports',
  'guides/playwright-flaky-tests',
  'guides/playwright-github-actions',
];

/**
 * Dev server only: serves /terms from terms.html, and so on, as Cloudflare
 * Pages and scripts/serve-dist.mjs do.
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
        ...Object.fromEntries(STATIC_PAGES.map((page) => [page, path.join(root, `${page}.html`)])),
        notFound: path.join(root, '404.html'),
      },
    },
  },
  worker: {
    format: 'es',
  },
});
