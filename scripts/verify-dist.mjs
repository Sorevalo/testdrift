#!/usr/bin/env node
// @ts-check
/**
 * verify-dist: a backstop over the built web app (AGENTS.md §8). Source-level
 * ESLint is authoritative; this checks what Cloudflare Pages will serve:
 *
 * - the required files exist, and `_headers` forbids connections
 *   (`connect-src 'none'`) and allows the module Worker (`worker-src 'self'`);
 * - no `[FILL IN` placeholder, unless ALLOW_PLACEHOLDERS=1 (local use only);
 * - HTML has no inline script (a <script> without src, an on* handler, or a
 *   javascript: URL), no <style> element, and no style= attribute; JSON-LD,
 *   if present, is valid JSON and escapes "<" as \u003c;
 * - HTML copy has no price words and no CSP directive names, except in the
 *   code examples of the guides;
 * - pictures load with the page: nothing may be requested after that;
 * - every internal link is root-relative, uses a clean URL (/terms, not
 *   /terms.html), and resolves to a file in dist;
 * - people can find and share every page (scripts/lib/pages.mjs): its content
 *   is in the HTML, and it has a title and description of its own, one main
 *   heading, its canonical address, Open Graph data with a 1200x630 picture, a
 *   place in sitemap.xml with the date of its last change, and a link from
 *   another page. Only 404.html is kept out of search results;
 * - the JavaScript contains none of the forbidden APIs, except entries in
 *   JS_ALLOW_LIST;
 * - assets/ holds scripts and stylesheets only: a picture or a data file there
 *   would be requested while somebody reads a report, and the site promises
 *   that no request happens then;
 * - size budgets: index.html <= 30 kB, all JS <= 150 kB gzip (Worker, report
 *   viewer, and examples with their pictures included), all CSS <= 12 kB gzip, no file > 500 kB.
 *
 * Sizes use 1 kB = 1000 bytes, as Vite reports them; gzip uses zlib's default
 * level. Exits 1 when a check fails.
 *
 * Usage: node scripts/verify-dist.mjs [apps/web/dist]
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { checkSearch, htmlTags } from './lib/pages.mjs';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';

export const DEFAULT_DIST = path.join(REPO_ROOT, 'apps', 'web', 'dist');

export const REQUIRED_FILES = Object.freeze([
  '_headers',
  'index.html',
  'terms.html',
  'privacy.html',
  'reporter.html',
  'guides.html',
  '404.html',
  'favicon.svg',
  'favicon.png',
  'og.png',
  'robots.txt',
  'sitemap.xml',
]);

export const BUDGETS = Object.freeze({
  indexHtmlBytes: 30_000,
  jsGzipBytes: 150_000,
  cssGzipBytes: 12_000,
  fileBytes: 500_000,
});

/** Price wording banned in apps/web HTML and copy (AGENTS.md §1). */
const PRICE_WORDS = /\b(?:prices?|pricing|free|costs?|euros?|eur|usd|rsd)\b|[€$]/i;

/** CSP directive names belong in headers, docs, and tests, never in the UI (AGENTS.md §8). */
const CSP_DIRECTIVES = /\b(?:default|script|style|img|worker|connect|font|media|object|frame|child|manifest)-src\b|\b(?:base-uri|form-action|frame-ancestors)\b/i;

/**
 * The copy of a page. The code examples of the guides do not count: a GitHub
 * Actions expression starts with a dollar sign (AGENTS.md §1).
 * @param {string} name
 * @param {string} html
 */
function copyOf(name, html) {
  return name.startsWith('guides/') ? html.replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/g, '') : html;
}

/**
 * Forbidden APIs in the shipped JavaScript, matched as exact tokens so that
 * names such as `evaluation` do not count as `eval(`.
 * @type {readonly { id: string, pattern: RegExp }[]}
 */
export const FORBIDDEN_JS = Object.freeze([
  { id: 'fetch()', pattern: /\bfetch\s*\(/ },
  { id: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { id: 'WebSocket', pattern: /\bWebSocket\b/ },
  { id: 'EventSource', pattern: /\bEventSource\b/ },
  { id: 'sendBeacon', pattern: /\bsendBeacon\b/ },
  { id: 'localStorage', pattern: /\blocalStorage\b/ },
  { id: 'sessionStorage', pattern: /\bsessionStorage\b/ },
  { id: 'indexedDB', pattern: /\bindexedDB\b/ },
  { id: 'document.cookie', pattern: /\bdocument\.cookie\b/ },
  { id: 'innerHTML', pattern: /\binnerHTML\b/ },
  { id: 'outerHTML', pattern: /\bouterHTML\b/ },
  { id: 'insertAdjacentHTML', pattern: /\binsertAdjacentHTML\b/ },
  { id: 'document.write()', pattern: /\bdocument\.write(?:ln)?\s*\(/ },
  { id: 'eval()', pattern: /\beval\s*\(/ },
  { id: 'new Function()', pattern: /\bnew\s+Function\s*\(/ },
  { id: 'WebAssembly', pattern: /\bWebAssembly\b/ },
  { id: 'importScripts()', pattern: /\bimportScripts\s*\(/ },
  { id: 'alert()', pattern: /\balert\s*\(/ },
  { id: '.style', pattern: /\.style\b/ },
  { id: 'cssText', pattern: /\bcssText\b/ },
  { id: 'setAttribute("style")', pattern: /setAttribute(?:NS)?\([^)]{0,40}["'`]style["'`]/i },
  { id: 'srcdoc', pattern: /\bsrcdoc\b/ },
]);

/**
 * Known, reviewed occurrences of a forbidden token in a JS file. Each entry
 * names the file (a pattern over the hashed name), the token id, and why it is
 * safe. Empty: the current build has no occurrences.
 * @type {readonly { file: RegExp, id: string, reason: string }[]}
 */
export const JS_ALLOW_LIST = Object.freeze([]);

/**
 * @typedef {{ name: string, bytes: Buffer }} DistFile
 */

/**
 * Lists every file below a directory, with paths relative to it ("/"-separated).
 * @param {string} dir
 * @returns {Promise<DistFile[]>}
 */
export async function readDist(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const absolute = path.join(entry.parentPath, entry.name);
        return { name: path.relative(dir, absolute).split(path.sep).join('/'), bytes: await readFile(absolute) };
      }),
  );
  return files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * Checks the `_headers` file.
 * @param {string} text
 * @returns {string[]}
 */
export function checkHeaders(text) {
  /** @type {string[]} */
  const problems = [];
  for (const needle of ["connect-src 'none'", "worker-src 'self'"]) {
    if (!text.includes(needle)) problems.push(`_headers: missing ${needle}`);
  }
  return problems;
}

/**
 * Finds unfilled placeholders in text files.
 * @param {string} name
 * @param {string} text
 * @returns {string[]}
 */
export function checkPlaceholders(name, text) {
  return text.includes('[FILL IN') ? [`${name}: contains a [FILL IN placeholder`] : [];
}

/** @param {string} text */
function isJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks one HTML file for inline script and style, JSON-LD, pictures that load
 * later, price words, and CSP directive names.
 * @param {string} name
 * @param {string} html
 * @returns {string[]}
 */
export function checkHtml(name, html) {
  /** @type {string[]} */
  const problems = [];
  for (const { tag, attrs, end } of htmlTags(html)) {
    if (tag === 'style') problems.push(`${name}: <style> element`);
    if (attrs.has('style')) problems.push(`${name}: style= attribute on <${tag}>`);
    for (const [key, value] of attrs) {
      if (/^on[a-z]+$/.test(key)) problems.push(`${name}: inline event handler ${key}= on <${tag}>`);
      if (/^\s*javascript:/i.test(value)) problems.push(`${name}: javascript: URL in ${key}= on <${tag}>`);
    }
    if (attrs.get('loading')?.toLowerCase() === 'lazy') problems.push(`${name}: loading="lazy" on <${tag}>, but nothing may be requested after the page has loaded`);
    if (tag !== 'script') continue;
    const type = (attrs.get('type') ?? '').toLowerCase();
    if (type === 'application/ld+json') {
      const close = html.indexOf('</script>', end);
      const body = html.slice(end, close === -1 ? undefined : close);
      if (body.includes('<')) problems.push(`${name}: JSON-LD must escape "<" as \\u003c`);
      else if (!isJson(body)) problems.push(`${name}: JSON-LD is not valid JSON`);
    } else if (!attrs.has('src')) {
      problems.push(`${name}: inline <script> without src`);
    }
  }
  const copy = copyOf(name, html);
  const price = PRICE_WORDS.exec(copy);
  if (price !== null) problems.push(`${name}: price wording "${price[0]}"`);
  const directive = CSP_DIRECTIVES.exec(copy);
  if (directive !== null) problems.push(`${name}: CSP directive name "${directive[0]}" in page copy`);
  return problems;
}

/**
 * Checks the internal links (href and src) of one HTML file against the files
 * in dist: root-relative, clean URLs, and the target exists.
 * @param {string} name
 * @param {string} html
 * @param {ReadonlySet<string>} files names of every file in dist
 * @returns {string[]}
 */
export function checkLinks(name, html, files) {
  /** @type {string[]} */
  const problems = [];
  for (const { tag, attrs } of htmlTags(html)) {
    for (const key of ['href', 'src']) {
      const value = attrs.get(key);
      if (value === undefined) continue;
      if (/^(?:mailto:|https:\/\/|#)/i.test(value)) continue;
      if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) {
        problems.push(`${name}: <${tag} ${key}="${value}"> uses a scheme other than https: or mailto:`);
        continue;
      }
      if (!value.startsWith('/')) {
        problems.push(`${name}: <${tag} ${key}="${value}"> is not root-relative (404.html is served at any depth)`);
        continue;
      }
      const target = value.replace(/[?#].*$/, '');
      if (target.endsWith('.html')) {
        problems.push(`${name}: <${tag} ${key}="${value}"> must use the clean URL ${target.slice(0, -'.html'.length) || '/'}`);
        continue;
      }
      const relative = target.slice(1);
      const candidates = target.endsWith('/') ? [`${relative}index.html`] : [relative, `${relative}.html`];
      if (!candidates.some((candidate) => files.has(candidate))) {
        problems.push(`${name}: <${tag} ${key}="${value}"> does not resolve to a file in dist`);
      }
    }
  }
  return problems;
}

/**
 * Scans one JS file for forbidden APIs.
 * @param {string} name
 * @param {string} code
 * @param {readonly { file: RegExp, id: string, reason: string }[]} allowList
 * @returns {string[]}
 */
export function checkJs(name, code, allowList = JS_ALLOW_LIST) {
  /** @type {string[]} */
  const problems = [];
  for (const { id, pattern } of FORBIDDEN_JS) {
    if (!pattern.test(code)) continue;
    if (allowList.some((entry) => entry.id === id && entry.file.test(name))) continue;
    problems.push(`${name}: forbidden API ${id}`);
  }
  return problems;
}

/**
 * Allows only files that load with the page. Pictures of the bundled example
 * are built into the Worker.
 * @param {ReadonlySet<string>} files names of every file in dist
 * @returns {string[]}
 */
export function checkAssets(files) {
  return [...files].filter((name) => name.startsWith('assets/') && !/\.(?:js|css)$/.test(name)).map((name) => `${name}: only scripts and stylesheets may be in assets/, because nothing may be requested after the page has loaded`);
}

/**
 * Measures the files against the budgets.
 * @param {DistFile[]} files
 * @returns {{ problems: string[], sizes: { indexHtml: number, jsGzip: number, cssGzip: number, largest: DistFile | undefined } }}
 */
export function checkBudgets(files) {
  /** @type {string[]} */
  const problems = [];
  const gzip = (/** @type {Buffer} */ bytes) => gzipSync(bytes).length;
  const indexHtml = files.find((file) => file.name === 'index.html')?.bytes.length ?? 0;
  const jsGzip = files.filter((file) => file.name.endsWith('.js')).reduce((sum, file) => sum + gzip(file.bytes), 0);
  const cssGzip = files.filter((file) => file.name.endsWith('.css')).reduce((sum, file) => sum + gzip(file.bytes), 0);
  const largest = files.reduce((max, file) => (max === undefined || file.bytes.length > max.bytes.length ? file : max), /** @type {DistFile | undefined} */ (undefined));
  if (indexHtml > BUDGETS.indexHtmlBytes) problems.push(`index.html is ${String(indexHtml)} bytes (budget ${String(BUDGETS.indexHtmlBytes)})`);
  if (jsGzip > BUDGETS.jsGzipBytes) problems.push(`JavaScript is ${String(jsGzip)} bytes gzip (budget ${String(BUDGETS.jsGzipBytes)})`);
  if (cssGzip > BUDGETS.cssGzipBytes) problems.push(`CSS is ${String(cssGzip)} bytes gzip (budget ${String(BUDGETS.cssGzipBytes)})`);
  for (const file of files) {
    if (file.bytes.length > BUDGETS.fileBytes) problems.push(`${file.name} is ${String(file.bytes.length)} bytes (budget ${String(BUDGETS.fileBytes)} per file)`);
  }
  return { problems, sizes: { indexHtml, jsGzip, cssGzip, largest } };
}

const TEXT_EXTENSIONS = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt', '.xml', '']);

/**
 * Runs every check over a list of dist files.
 * @param {DistFile[]} files
 * @param {{ allowPlaceholders?: boolean }} [options]
 */
export function verifyDist(files, { allowPlaceholders = false } = {}) {
  /** @type {string[]} */
  const problems = [];
  const names = new Set(files.map((file) => file.name));
  for (const required of REQUIRED_FILES) {
    if (!names.has(required)) problems.push(`missing ${required}`);
  }
  for (const file of files) {
    if (!TEXT_EXTENSIONS.has(path.extname(file.name))) continue;
    const text = file.bytes.toString('utf8');
    if (!allowPlaceholders) problems.push(...checkPlaceholders(file.name, text));
    if (file.name === '_headers') problems.push(...checkHeaders(text));
    if (file.name.endsWith('.html')) problems.push(...checkHtml(file.name, text), ...checkLinks(file.name, text, names));
    if (file.name.endsWith('.js')) problems.push(...checkJs(file.name, text));
  }
  problems.push(...checkSearch(files), ...checkAssets(names));
  const budgets = checkBudgets(files);
  problems.push(...budgets.problems);
  return { problems, sizes: budgets.sizes };
}

/** @param {number} bytes */
const kb = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;

if (isMainModule(import.meta.url)) {
  const dir = path.resolve(process.argv[2] ?? DEFAULT_DIST);
  const allowPlaceholders = process.env['ALLOW_PLACEHOLDERS'] === '1';
  const { problems, sizes } = verifyDist(await readDist(dir), { allowPlaceholders });
  const where = path.relative(REPO_ROOT, dir) || '.';
  if (problems.length > 0) {
    console.error(`verify-dist: ${String(problems.length)} problem(s) in ${where}:`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
  } else {
    if (allowPlaceholders) console.log('verify-dist: ALLOW_PLACEHOLDERS=1, placeholders were not checked (local use only).');
    console.log(
      `verify-dist: ${where} OK (index.html ${kb(sizes.indexHtml)}, JS ${kb(sizes.jsGzip)} gzip, CSS ${kb(sizes.cssGzip)} gzip, largest file ${
        sizes.largest === undefined ? 'n/a' : `${sizes.largest.name} ${kb(sizes.largest.bytes.length)}`
      })`,
    );
  }
}
