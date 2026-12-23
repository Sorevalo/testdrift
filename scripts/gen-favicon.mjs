#!/usr/bin/env node
// @ts-check
/**
 * gen-favicon: writes apps/web/public/favicon.png, the logo in favicon.svg as
 * a picture of 96x96 pixels. Google does not list SVG among the formats that it
 * shows next to a search result
 * (https://developers.google.com/search/docs/appearance/favicon-in-search).
 *
 * This is a manual step after a change of the logo, not part of CI. It needs
 * Chromium. apps/web/e2e/search.spec.ts fails when the two files differ.
 *
 * Usage: node scripts/gen-favicon.mjs
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { REPO_ROOT } from './lib/workspace.mjs';

const PUBLIC = path.join(REPO_ROOT, 'apps', 'web', 'public');
const SIZE = 96;

const svg = await readFile(path.join(PUBLIC, 'favicon.svg'));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const png = await page.evaluate(
    async ({ source, size }) => {
      // This function runs in the page; the scripts are checked without browser types.
      const { Image, document } = /** @type {any} */ (globalThis);
      const logo = new Image();
      logo.src = source;
      await logo.decode();
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      canvas.getContext('2d').drawImage(logo, 0, 0, size, size);
      return canvas.toDataURL('image/png');
    },
    { source: `data:image/svg+xml;base64,${svg.toString('base64')}`, size: SIZE },
  );
  await writeFile(path.join(PUBLIC, 'favicon.png'), Buffer.from(png.replace(/^data:image\/png;base64,/, ''), 'base64'));
} finally {
  await browser.close();
}
console.log(`gen-favicon: wrote apps/web/public/favicon.png (${String(SIZE)}x${String(SIZE)})`);
