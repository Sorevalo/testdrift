#!/usr/bin/env node
// @ts-check
/**
 * sitemap: writes apps/web/public/sitemap.xml, the list of pages for search
 * engines (AGENTS.md §8).
 *
 * Search engines use its dates only as long as they are true. A page therefore
 * keeps its date until its title, description, or main content changes, and
 * then gets today's. The checksum behind each date is how this script and
 * verify-dist can tell: verify-dist fails when a page has changed and its date
 * has not.
 *
 * A page that shows a date ("Last updated: December 22, 2026") has the same one
 * here. When its content has changed and the date on it has not, this script
 * writes nothing and names the page.
 *
 * Usage: npm run sitemap
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import viteConfig from '../apps/web/vite.config.mjs';
import { SITE, contentChecksum, pageAddress, readPage, readSitemap } from './lib/pages.mjs';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';

const WEB = path.join(REPO_ROOT, 'apps', 'web');
const SITEMAP = path.join(WEB, 'public', 'sitemap.xml');

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Written by "npm run sitemap". The checksum behind a date stands for the content that the page got on that day. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
`;

/**
 * Writes the sitemap for the given pages. A page has the date that it shows.
 * One that shows none keeps its date until its content changes.
 * @param {readonly { name: string, html: string }[]} pages
 * @param {string} previous the sitemap so far, or an empty string
 * @param {string} today YYYY-MM-DD
 * @returns {string}
 * @throws {Error} when a page has changed, but still shows the date of its previous content
 */
export function renderSitemap(pages, previous, today) {
  const before = new Map(readSitemap(previous).map((entry) => [entry.loc, entry]));
  /** @type {string[]} */
  const outdated = [];
  const rows = pages
    .map(({ name, html }) => ({ name, loc: SITE + pageAddress(name), checksum: contentChecksum(html), page: readPage(html) }))
    .filter(({ page }) => !page.noindex)
    .sort((a, b) => (a.loc < b.loc ? -1 : a.loc > b.loc ? 1 : 0))
    .map(({ name, loc, checksum, page }) => {
      const entry = before.get(loc);
      const same = entry?.checksum === checksum;
      if (entry !== undefined && !same && page.date !== undefined && page.date <= entry.lastmod && page.date !== today) outdated.push(`${name} (shows ${page.date})`);
      const lastmod = page.date ?? (same ? entry.lastmod : today);
      return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod><!-- ${checksum} -->\n  </url>\n`;
    });
  if (outdated.length > 0) throw new Error(`the content has changed, so write today's date (${today}) on the page first: ${outdated.join(', ')}`);
  return `${HEAD}${rows.join('')}</urlset>\n`;
}

/** The source files of the pages that Vite builds, relative to apps/web. */
function pageFiles() {
  const input = viteConfig.build?.rolldownOptions?.input ?? {};
  return Object.values(input).map((file) => path.relative(WEB, file).split(path.sep).join('/'));
}

/** Today's date where the pages are written, as YYYY-MM-DD. */
function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

async function main() {
  const pages = await Promise.all(pageFiles().map(async (name) => ({ name, html: await readFile(path.join(WEB, name), 'utf8') })));
  const previous = await readFile(SITEMAP, 'utf8').catch(() => '');
  const next = renderSitemap(pages, previous, localDate());
  await writeFile(SITEMAP, next);
  const dates = new Map(readSitemap(previous).map((entry) => [entry.loc, entry.lastmod]));
  for (const { loc, lastmod } of readSitemap(next)) {
    console.log(`${lastmod}  ${loc}${dates.get(loc) === lastmod ? '' : '  (new date)'}`);
  }
}

if (isMainModule(import.meta.url)) {
  await main().catch((/** @type {unknown} */ error) => {
    console.error(`sitemap: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
