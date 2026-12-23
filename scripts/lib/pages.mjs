// @ts-check
// What the pages of the site tell search engines and the previews of shared
// links, and the checks for it (AGENTS.md §8). scripts/verify-dist.mjs runs the
// checks over the built site; scripts/sitemap.mjs writes sitemap.xml.
//
// The HTML helpers are good enough for the HTML that this repository writes.
// They are not a general HTML parser.
import { createHash } from 'node:crypto';

/** The address of the site, as in canonical addresses, sharing data, and the sitemap. */
export const SITE = 'https://testdrift.sorevalo.com';

/** What a search result and the preview of a shared link have room for. */
export const PAGE_RULES = Object.freeze({
  siteName: 'TestDrift',
  titleCharacters: 70,
  descriptionCharacters: 155,
  /** Enough to tell a page with content from an empty shell that a script fills. */
  textCharacters: 200,
  picture: Object.freeze({ width: '1200', height: '630' }),
});

/** The page for addresses that do not exist: the only one that search engines leave out. */
const NOT_FOUND_PAGE = '404.html';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The date below the heading of a page, as in `<p class="doc-meta">Last updated: December 22, 2026</p>`. */
const SHOWN_DATE = new RegExp(`(<p class="doc-meta">[^<]*?)\\b(${MONTHS.join('|')}) (\\d{1,2}), (\\d{4})\\b`);

/** Elements without an end tag. */
const VOID_ELEMENTS = new Set(['br', 'hr', 'img', 'input', 'link', 'meta', 'source', 'wbr']);

/**
 * Collects the tags of an HTML document with their attributes.
 * @param {string} html
 * @returns {{ tag: string, attrs: Map<string, string>, start: number, end: number }[]}
 */
export function htmlTags(html) {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length));
  const tags = [];
  const tagPattern = /<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
  const attrPattern = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of withoutComments.matchAll(tagPattern)) {
    /** @type {Map<string, string>} */
    const attrs = new Map();
    for (const attr of (match[2] ?? '').matchAll(attrPattern)) {
      const key = (attr[1] ?? '').toLowerCase();
      if (key !== '') attrs.set(key, attr[2] ?? attr[3] ?? attr[4] ?? '');
    }
    tags.push({ tag: (match[1] ?? '').toLowerCase(), attrs, start: match.index, end: match.index + match[0].length });
  }
  return tags;
}

/**
 * The markup that a browser shows before any script has run: no comments,
 * scripts, or styles, and nothing inside an element with the `hidden` attribute.
 * @param {string} html
 * @returns {string}
 */
export function visibleHtml(html) {
  let rest = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  for (;;) {
    const hidden = htmlTags(rest).find(({ attrs }) => attrs.has('hidden'));
    if (hidden === undefined) return rest;
    let end = hidden.end;
    if (!VOID_ELEMENTS.has(hidden.tag)) {
      // Up to its own end tag, past elements of the same name inside it.
      const sameName = new RegExp(`<(/?)${hidden.tag}\\b[^>]*>`, 'gi');
      sameName.lastIndex = hidden.end;
      for (let open = 1; open > 0; ) {
        const next = sameName.exec(rest);
        if (next === null) break;
        open += next[1] === '/' ? -1 : 1;
        end = sameName.lastIndex;
      }
    }
    rest = rest.slice(0, hidden.start) + rest.slice(end);
  }
}

/** @param {string} html */
function textOf(html) {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** @param {string} html */
function mainOf(html) {
  return /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? '';
}

/**
 * The date that a page shows, as YYYY-MM-DD; undefined for a page without one.
 * @param {string} html
 */
function shownDate(html) {
  const match = SHOWN_DATE.exec(html);
  if (match === null) return undefined;
  const [, , month = '', day = '', year = ''] = match;
  return `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/**
 * What a page says about itself.
 * @param {string} html
 */
export function readPage(html) {
  const tags = htmlTags(html);
  const visible = visibleHtml(html);
  /** @type {Map<string, string[]>} */
  const meta = new Map();
  for (const { tag, attrs } of tags) {
    const key = attrs.get('name') ?? attrs.get('property');
    if (tag === 'meta' && key !== undefined) meta.set(key, [...(meta.get(key) ?? []), attrs.get('content') ?? '']);
  }
  return {
    titles: [...html.matchAll(/<title>([\s\S]*?)<\/title>/gi)].map((match) => (match[1] ?? '').trim()),
    meta,
    canonicals: tags.filter(({ tag, attrs }) => tag === 'link' && attrs.get('rel') === 'canonical').map(({ attrs }) => attrs.get('href') ?? ''),
    noindex: (meta.get('robots') ?? []).some((value) => /\bnoindex\b/i.test(value)),
    headings: [...visible.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((match) => textOf(match[1] ?? '')),
    text: textOf(mainOf(visible)),
    date: shownDate(html),
    links: new Set(tags.filter(({ tag }) => tag === 'a').map(({ attrs }) => (attrs.get('href') ?? '').replace(/[?#].*$/, ''))),
  };
}

/** @typedef {ReturnType<typeof readPage>} Page */

/**
 * The clean address of a page: `/` for index.html, `/terms` for terms.html.
 * @param {string} name file name in dist
 */
export function pageAddress(name) {
  return `/${name.replace(/(?:^|(?<=\/))index\.html$|\.html$/, '')}`;
}

/**
 * A short checksum of what people and search engines read on a page: its title,
 * its description, and the text, links, and pictures of its <main>. The header,
 * the footer, and other markup may change without a new date, and the date that
 * the page shows is not a change by itself.
 * @param {string} html
 * @returns {string}
 */
export function contentChecksum(html) {
  const { titles, meta } = readPage(html);
  const main = mainOf(html).replace(SHOWN_DATE, '$1');
  const addresses = htmlTags(main).flatMap(({ attrs }) => ['href', 'src', 'alt'].flatMap((key) => attrs.get(key) ?? []));
  return createHash('sha256')
    .update(JSON.stringify([titles, meta.get('description') ?? [], textOf(main), addresses]))
    .digest('hex')
    .slice(0, 12);
}

/**
 * Reads sitemap.xml as scripts/sitemap.mjs writes it.
 * @param {string} xml
 * @returns {{ loc: string, lastmod: string, checksum: string }[]}
 */
export function readSitemap(xml) {
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, entry = '']) => ({
    loc: /<loc>([^<]*)<\/loc>/.exec(entry)?.[1] ?? '',
    lastmod: /<lastmod>([^<]*)<\/lastmod>/.exec(entry)?.[1] ?? '',
    checksum: /<!-- ([0-9a-f]{12}) -->/.exec(entry)?.[1] ?? '',
  }));
}

/**
 * Width and height from the header of a PNG file; undefined for any other file.
 * @param {Buffer | undefined} bytes
 */
function pngSize(bytes) {
  if (bytes === undefined || bytes.length < 24) return undefined;
  if (bytes.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n' || bytes.toString('latin1', 12, 16) !== 'IHDR') return undefined;
  return { width: String(bytes.readUInt32BE(16)), height: String(bytes.readUInt32BE(20)) };
}

/**
 * Checks what a page needs in its own file.
 * @param {string} name
 * @param {Page} page
 * @param {ReadonlyMap<string, Buffer>} files every file in dist, by name
 * @returns {string[]}
 */
export function checkPage(name, page, files) {
  /** @type {string[]} */
  const problems = [];
  const address = SITE + pageAddress(name);

  const [title = ''] = page.titles;
  if (page.titles.length !== 1 || title === '') problems.push('needs exactly one <title>');
  else if (title.length > PAGE_RULES.titleCharacters) problems.push(`the title has ${String(title.length)} characters, at most ${String(PAGE_RULES.titleCharacters)} are shown`);
  else if (!title.includes(PAGE_RULES.siteName)) problems.push(`the title does not name ${PAGE_RULES.siteName}`);

  const descriptions = page.meta.get('description') ?? [];
  const [description = ''] = descriptions;
  if (descriptions.length !== 1 || description === '') problems.push('needs exactly one description');
  else if (description.length > PAGE_RULES.descriptionCharacters) {
    problems.push(`the description has ${String(description.length)} characters, at most ${String(PAGE_RULES.descriptionCharacters)} are shown`);
  }

  if (page.headings.length !== 1 || page.headings[0] === '') problems.push('needs exactly one visible <h1>');
  if (page.text.length < PAGE_RULES.textCharacters) {
    problems.push(`<main> has ${String(page.text.length)} characters of text without JavaScript, at least ${String(PAGE_RULES.textCharacters)} are needed`);
  }
  if (page.canonicals.length !== 1 || page.canonicals[0] !== address) problems.push(`needs exactly one canonical address: ${address}`);
  if (page.noindex) problems.push('noindex keeps the page out of search results');

  // The preview of a shared link says the same as a search result.
  /** @type {[key: string, expected: string | null][]} */
  const sharing = [
    ['og:type', null],
    ['og:site_name', PAGE_RULES.siteName],
    ['og:title', title],
    ['og:description', description],
    ['og:url', address],
    ['og:image', null],
    ['og:image:width', PAGE_RULES.picture.width],
    ['og:image:height', PAGE_RULES.picture.height],
    ['og:image:alt', null],
    ['twitter:card', 'summary_large_image'],
  ];
  for (const [key, expected] of sharing) {
    const values = page.meta.get(key) ?? [];
    if (values.length !== 1 || values[0] === '') problems.push(`needs exactly one ${key}`);
    else if (expected !== null && values[0] !== expected) problems.push(`${key} is "${String(values[0])}", expected "${expected}"`);
  }
  const picture = page.meta.get('og:image')?.[0] ?? '';
  if (picture !== '') {
    const size = picture.startsWith(`${SITE}/`) ? pngSize(files.get(picture.slice(SITE.length + 1))) : undefined;
    const { width, height } = PAGE_RULES.picture;
    if (size?.width !== width || size.height !== height) problems.push(`og:image "${picture}" is not a ${width}x${height} PNG file of this site`);
  }
  return problems.map((problem) => `${name}: ${problem}`);
}

/**
 * Checks what search engines read: every page by itself, the pages against
 * each other, sitemap.xml, and robots.txt.
 * @param {readonly { name: string, bytes: Buffer }[]} files every file in dist
 * @returns {string[]}
 */
export function checkSearch(files) {
  /** @type {string[]} */
  const problems = [];
  const byName = new Map(files.map((file) => [file.name, file.bytes]));
  const sitemap = new Map(readSitemap(String(byName.get('sitemap.xml') ?? '')).map((entry) => [entry.loc, entry]));
  const pages = files
    .filter(({ name }) => name.endsWith('.html') && name !== NOT_FOUND_PAGE)
    .map(({ name, bytes }) => ({ name, address: pageAddress(name), checksum: contentChecksum(String(bytes)), page: readPage(String(bytes)) }));

  for (const [index, { name, address, checksum, page }] of pages.entries()) {
    problems.push(...checkPage(name, page, byName));
    for (const other of pages.slice(0, index)) {
      if (page.titles[0] === other.page.titles[0]) problems.push(`${name}: has the title of ${other.name}`);
      if (page.meta.get('description')?.[0] === other.page.meta.get('description')?.[0]) problems.push(`${name}: has the description of ${other.name}`);
    }
    if (!pages.some((other) => other.name !== name && other.page.links.has(address))) problems.push(`${name}: no other page links to ${address}`);

    const entry = sitemap.get(SITE + address);
    if (entry === undefined) problems.push(`sitemap.xml: ${address} is missing; run "npm run sitemap"`);
    else if (!/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(entry.lastmod)) problems.push(`sitemap.xml: ${address} has no date of its last change`);
    else if (entry.checksum !== checksum) problems.push(`sitemap.xml: ${address} has changed since ${entry.lastmod}; run "npm run sitemap"`);
    else if (page.date !== undefined && page.date !== entry.lastmod) {
      problems.push(`sitemap.xml: ${address} has the date ${entry.lastmod}, but the page shows ${page.date}; run "npm run sitemap"`);
    }
  }

  const known = new Set(pages.map(({ address }) => SITE + address));
  for (const loc of sitemap.keys()) {
    if (!known.has(loc)) problems.push(`sitemap.xml: ${loc} is not a page of the site`);
  }
  const notFound = byName.get(NOT_FOUND_PAGE);
  if (notFound !== undefined && !readPage(String(notFound)).noindex) problems.push(`${NOT_FOUND_PAGE}: needs noindex`);

  // The icon next to a search result.
  const icon = pngSize(byName.get('favicon.png'));
  if (icon?.width !== '96' || icon.height !== '96') problems.push('favicon.png: is not a 96x96 PNG file');

  const robots = String(byName.get('robots.txt') ?? '');
  if (!robots.split(/\r?\n/).includes(`Sitemap: ${SITE}/sitemap.xml`)) problems.push(`robots.txt: missing "Sitemap: ${SITE}/sitemap.xml"`);
  if (/^\s*Disallow:[ \t]*\S/im.test(robots)) problems.push('robots.txt: Disallow would hide pages, scripts, or styles from search engines');
  return problems;
}
