#!/usr/bin/env node
// @ts-check
/**
 * Zero-dependency static server for the demo site. It binds to 127.0.0.1 only
 * and serves files from ./site. A `delay=<ms>` query parameter (0 to 120000)
 * holds the response back, which is how the demo simulates slow pages.
 *
 * Usage: node server.mjs [--port 47317]
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'site');
const MAX_DELAY_MS = 120_000;
const CONTENT_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
]);
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

/**
 * @param {string[]} argv
 * @returns {number}
 */
function parsePort(argv) {
  const index = argv.indexOf('--port');
  const raw = index === -1 ? (process.env.TESTDRIFT_DEMO_PORT ?? '47317') : argv[index + 1];
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`Invalid port: ${String(raw)}`);
  }
  return port;
}

/**
 * Parses the `delay` query parameter.
 * @param {URLSearchParams} params
 * @returns {number} delay in milliseconds, 0 when absent or invalid
 */
function parseDelay(params) {
  const value = Number(params.get('delay') ?? '0');
  return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_DELAY_MS) : 0;
}

/**
 * Maps a URL path to a file inside the site root, or null when it escapes it.
 * @param {string} pathname
 * @returns {string | null}
 */
function resolveFile(pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(SITE_ROOT, relative);
  return file.startsWith(SITE_ROOT + path.sep) ? file : null;
}

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', 'http://demo.invalid');
    if (url.pathname === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      response.end('ok');
      return;
    }
    const delay = parseDelay(url.searchParams);
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const file = resolveFile(url.pathname);
    const type = file === null ? undefined : CONTENT_TYPES.get(path.extname(file));
    if (file === null || type === undefined || request.method !== 'GET') {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      response.end('Not found');
      return;
    }
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'Content-Type': type, ...SECURITY_HEADERS });
      response.end(body);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      response.end('Not found');
    }
  })();
});

const port = parsePort(process.argv.slice(2));
server.listen(port, '127.0.0.1', () => {
  console.log(`Demo site listening on port ${String(port)}`);
});
