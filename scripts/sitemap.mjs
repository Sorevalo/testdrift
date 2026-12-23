#!/usr/bin/env node
// @ts-check
/**
 * sitemap: writes apps/web/public/sitemap.xml, the list of pages for search
 * engines (AGENTS.md §8).
 *
 * Search engines use its dates only as long as they are true. A page therefore
 * keeps its date until its title, description, or main content changes, and
 * then gets today's (UTC). The checksum behind each date is how this script and
 * verify-dist can tell: verify-dist fails when a page has changed and its date
 * has not.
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
 * Writes the sitemap for the given pages. A page whose content is the one in
 * the previous sitemap keeps its date.
 * @param {readonly { name: string, html: string }[]} pages
 * @param {string} previous the sitemap so far, or an empty string
 * @param {string} today YYYY-MM-DD
 * @returns {string}
 */
export function renderSitemap(pages, previous, today) {
  const before = new Map(readSitemap(previous).map((entry) => [entry.loc, entry]));
  const rows = pages
    .filter(({ html }) => !readPage(html).noindex)
    .map(({ name, html }) => ({ loc: SITE + pageAddress(name), checksum: contentChecksum(html) }))
    .sort((a, b) => (a.loc < b.loc ? -1 : a.loc > b.loc ? 1 : 0))
    .map(({ loc, checksum }) => {
      const entry = before.get(loc);
      const lastmod = entry?.checksum === checksum ? entry.lastmod : today;
      return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod><!-- ${checksum} -->\n  </url>\n`;
    });
  return `${HEAD}${rows.join('')}</urlset>\n`;
}

/** The source files of the pages that Vite builds, relative to apps/web. */
function pageFiles() {
  const input = viteConfig.build?.rolldownOptions?.input ?? {};
  return Object.values(input).map((file) => path.relative(WEB, file).split(path.sep).join('/'));
}

if (isMainModule(import.meta.url)) {
  const pages = await Promise.all(pageFiles().map(async (name) => ({ name, html: await readFile(path.join(WEB, name), 'utf8') })));
  const previous = await readFile(SITEMAP, 'utf8').catch(() => '');
  const next = renderSitemap(pages, previous, new Date().toISOString().slice(0, 10));
  await writeFile(SITEMAP, next);
  const dates = new Map(readSitemap(previous).map((entry) => [entry.loc, entry.lastmod]));
  for (const { loc, lastmod } of readSitemap(next)) {
    console.log(`${lastmod}  ${loc}${dates.get(loc) === lastmod ? '' : '  (new date)'}`);
  }
}
