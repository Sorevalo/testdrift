#!/usr/bin/env node
// @ts-check
/**
 * serve-dist: zero-dependency static server for apps/web/dist that behaves
 * like Cloudflare Pages for this site, so the e2e tests run against the real
 * security headers:
 *
 * - every response gets the headers of each matching `_headers` rule (a path
 *   pattern with an optional `*` splat, as Pages matches them);
 * - clean URLs: `/terms` serves `terms.html`; `/terms.html`, `/terms/`, and
 *   `/index.html` redirect (308) to `/terms` and `/`;
 * - unknown paths get `404.html` with status 404;
 * - it binds to 127.0.0.1 only and answers GET and HEAD.
 *
 * Usage: node scripts/serve-dist.mjs [--port 47318] [--dir apps/web/dist]
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';

export const DEFAULT_PORT = 47318;
export const DEFAULT_DIST = path.join(REPO_ROOT, 'apps', 'web', 'dist');

const CONTENT_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.json', 'application/json; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.xml', 'application/xml'],
  ['.png', 'image/png'],
]);

const PAGES_CONFIG_FILES = new Set(['/_headers', '/_redirects', '/_routes.json']);

/**
 * @typedef {{ pattern: string, headers: [string, string][] }} HeaderRule
 */

/**
 * Parses a Cloudflare Pages `_headers` file: an unindented line starts a rule
 * with a path pattern; indented `Name: value` lines below it are its headers.
 * Blank lines and `#` comments are ignored.
 * @param {string} text
 * @returns {HeaderRule[]}
 */
export function parseHeadersFile(text) {
  /** @type {HeaderRule[]} */
  const rules = [];
  /** @type {HeaderRule | undefined} */
  let current;
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: line.trim(), headers: [] };
      rules.push(current);
      continue;
    }
    const colon = line.indexOf(':');
    if (current === undefined || colon === -1) {
      throw new Error(`_headers line ${String(index + 1)}: expected "Name: value" below a path pattern`);
    }
    current.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return rules;
}

/**
 * True when a URL path matches a `_headers` pattern. `*` matches any run of
 * characters (including `/`); everything else matches literally.
 * @param {string} pattern
 * @param {string} pathname
 */
export function matchesPattern(pattern, pathname) {
  const parts = pattern.split('*');
  if (parts.length === 1) return pattern === pathname;
  const first = parts[0] ?? '';
  const last = parts[parts.length - 1] ?? '';
  if (!pathname.startsWith(first) || pathname.length < first.length + last.length) return false;
  let position = first.length;
  for (const part of parts.slice(1, -1)) {
    const found = pathname.indexOf(part, position);
    if (found === -1) return false;
    position = found + part.length;
  }
  return pathname.endsWith(last) && pathname.length - last.length >= position;
}

/**
 * Collects the headers of every rule that matches the path, in file order.
 * @param {HeaderRule[]} rules
 * @param {string} pathname
 * @returns {[string, string][]}
 */
export function headersFor(rules, pathname) {
  return rules.filter((rule) => matchesPattern(rule.pattern, pathname)).flatMap((rule) => rule.headers);
}

/**
 * @typedef {{ kind: 'file', file: string }
 *   | { kind: 'redirect', location: string }
 *   | { kind: 'not-found' }} Resolution
 */

/**
 * Maps a URL path to a response, Cloudflare Pages style. Only paths that stay
 * inside `dist` are served; `exists` tells which files are there.
 * @param {string} pathname decoded URL path, starting with "/"
 * @param {(relative: string) => boolean} exists
 * @returns {Resolution}
 */
export function resolvePath(pathname, exists) {
  if (pathname.includes('\0') || pathname.split('/').some((segment) => segment === '..')) return { kind: 'not-found' };
  // Pages reads these configuration files itself and never serves them.
  if (PAGES_CONFIG_FILES.has(pathname)) return { kind: 'not-found' };
  if (pathname === '/index.html') return { kind: 'redirect', location: '/' };
  if (pathname.endsWith('.html')) {
    const clean = pathname.slice(0, -'.html'.length);
    return exists(pathname.slice(1)) ? { kind: 'redirect', location: clean } : { kind: 'not-found' };
  }
  if (pathname.endsWith('/')) {
    const index = `${pathname.slice(1)}index.html`;
    if (exists(index)) return { kind: 'file', file: index };
    const clean = pathname.slice(0, -1);
    return exists(`${clean.slice(1)}.html`) ? { kind: 'redirect', location: clean } : { kind: 'not-found' };
  }
  const relative = pathname.slice(1);
  if (exists(relative)) return { kind: 'file', file: relative };
  if (exists(`${relative}.html`)) return { kind: 'file', file: `${relative}.html` };
  return { kind: 'not-found' };
}

/**
 * Starts the server.
 * @param {{ dist: string, port: number }} options
 * @returns {Promise<import('node:http').Server>}
 */
export async function startServer({ dist, port }) {
  const rules = parseHeadersFile(await readFile(path.join(dist, '_headers'), 'utf8'));
  /** @type {Map<string, Buffer>} */
  const files = new Map();

  /** @param {string} relative */
  const load = async (relative) => {
    const cached = files.get(relative);
    if (cached !== undefined) return cached;
    const absolute = path.resolve(dist, relative);
    if (!absolute.startsWith(dist + path.sep)) return undefined;
    try {
      if (!(await stat(absolute)).isFile()) return undefined;
      const body = await readFile(absolute);
      files.set(relative, body);
      return body;
    } catch {
      return undefined;
    }
  };

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Method not allowed');
        return;
      }
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        pathname = '/\0';
      }
      /** @type {Set<string>} */
      const present = new Set();
      for (const candidate of [pathname.slice(1), `${pathname.slice(1)}.html`, `${pathname.slice(1)}index.html`, `${pathname.slice(1, -1)}.html`]) {
        if (candidate !== '' && (await load(candidate)) !== undefined) present.add(candidate);
      }
      const resolution = resolvePath(pathname, (relative) => present.has(relative));
      const headers = Object.fromEntries(headersFor(rules, url.pathname));
      if (resolution.kind === 'redirect') {
        response.writeHead(308, { ...headers, Location: resolution.location });
        response.end();
        return;
      }
      const file = resolution.kind === 'file' ? resolution.file : '404.html';
      const body = await load(file);
      const type = CONTENT_TYPES.get(path.extname(file)) ?? 'application/octet-stream';
      const status = resolution.kind === 'file' && body !== undefined ? 200 : 404;
      response.writeHead(status, { ...headers, 'Content-Type': body === undefined ? 'text/plain; charset=utf-8' : type });
      response.end(request.method === 'HEAD' ? undefined : (body ?? 'Not found'));
    })().catch((/** @type {unknown} */ error) => {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Internal error');
      console.error(error);
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve(undefined);
    });
  });
  return server;
}

/**
 * @param {string[]} argv
 * @returns {{ dist: string, port: number }}
 */
export function parseArgs(argv) {
  let port = DEFAULT_PORT;
  let dist = DEFAULT_DIST;
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`Missing value for ${String(flag)}`);
    if (flag === '--port') {
      port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`Invalid port: ${value}`);
    } else if (flag === '--dir') {
      dist = path.resolve(value);
    } else {
      throw new Error(`Unknown option: ${String(flag)}`);
    }
  }
  return { dist, port };
}

if (isMainModule(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  await startServer(options);
  console.log(`Serving ${path.relative(REPO_ROOT, options.dist) || '.'} with _headers at http://127.0.0.1:${String(options.port)}/`);
}
