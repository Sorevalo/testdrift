// @ts-check
// scripts/serve-dist.mjs: _headers parsing and matching, clean URLs, the 404
// page, and a real server on an ephemeral port.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PORT, headersFor, matchesPattern, parseArgs, parseHeadersFile, resolvePath, startServer } from '../serve-dist.mjs';

const HEADERS = readFileSync(new URL('../../apps/web/public/_headers', import.meta.url), 'utf8');

describe('_headers parsing', () => {
  it('reads the committed file as two rules', () => {
    const rules = parseHeadersFile(HEADERS);
    expect(rules.map((rule) => rule.pattern)).toEqual(['/*', '/assets/*']);
    expect(rules[0]?.headers.map(([name]) => name)).toEqual([
      'Content-Security-Policy',
      'X-Content-Type-Options',
      'Referrer-Policy',
      'Permissions-Policy',
      'Cross-Origin-Opener-Policy',
      'Cross-Origin-Resource-Policy',
      'Strict-Transport-Security',
    ]);
    expect(rules[1]?.headers).toEqual([['Cache-Control', 'public, max-age=31536000, immutable']]);
  });

  it('rejects a header line without a path pattern above it', () => {
    expect(() => parseHeadersFile('  X-Test: 1\n')).toThrow('_headers line 1');
  });

  it('matches patterns with splats as Pages does', () => {
    expect(matchesPattern('/*', '/')).toBe(true);
    expect(matchesPattern('/*', '/assets/a.js')).toBe(true);
    expect(matchesPattern('/assets/*', '/assets/a.js')).toBe(true);
    expect(matchesPattern('/assets/*', '/terms')).toBe(false);
    expect(matchesPattern('/terms', '/terms')).toBe(true);
    expect(matchesPattern('/terms', '/terms/x')).toBe(false);
    expect(matchesPattern('/a/*/c', '/a/b/c')).toBe(true);
    expect(matchesPattern('/a/*/c', '/a/c')).toBe(false);
  });

  it('combines the headers of every matching rule', () => {
    const rules = parseHeadersFile(HEADERS);
    expect(headersFor(rules, '/assets/index-a1.js').map(([name]) => name)).toContain('Cache-Control');
    expect(headersFor(rules, '/assets/index-a1.js').map(([name]) => name)).toContain('Content-Security-Policy');
    expect(headersFor(rules, '/terms').map(([name]) => name)).not.toContain('Cache-Control');
  });
});

describe('resolvePath', () => {
  const files = new Set(['index.html', 'terms.html', 'guides.html', 'guides/open.html', '404.html', '_headers', 'assets/a.js']);
  /** @param {string} relative */
  const exists = (relative) => files.has(relative);

  it('serves clean URLs and redirects .html addresses to them', () => {
    expect(resolvePath('/', exists)).toEqual({ kind: 'file', file: 'index.html' });
    expect(resolvePath('/terms', exists)).toEqual({ kind: 'file', file: 'terms.html' });
    expect(resolvePath('/assets/a.js', exists)).toEqual({ kind: 'file', file: 'assets/a.js' });
    expect(resolvePath('/terms.html', exists)).toEqual({ kind: 'redirect', location: '/terms' });
    expect(resolvePath('/index.html', exists)).toEqual({ kind: 'redirect', location: '/' });
  });

  it('serves a page and a folder of the same name, and drops a slash at the end', () => {
    expect(resolvePath('/guides', exists)).toEqual({ kind: 'file', file: 'guides.html' });
    expect(resolvePath('/guides/open', exists)).toEqual({ kind: 'file', file: 'guides/open.html' });
    expect(resolvePath('/guides/', exists)).toEqual({ kind: 'redirect', location: '/guides' });
    expect(resolvePath('/guides/open/', exists)).toEqual({ kind: 'redirect', location: '/guides/open' });
    expect(resolvePath('/guides/none/', exists)).toEqual({ kind: 'not-found' });
  });

  it('answers 404 for unknown paths, traversal, and the Pages configuration files', () => {
    expect(resolvePath('/privacy', exists)).toEqual({ kind: 'not-found' });
    expect(resolvePath('/privacy.html', exists)).toEqual({ kind: 'not-found' });
    expect(resolvePath('/assets/', exists)).toEqual({ kind: 'not-found' });
    expect(resolvePath('/../package.json', exists)).toEqual({ kind: 'not-found' });
    expect(resolvePath('/_headers', exists)).toEqual({ kind: 'not-found' });
  });
});

describe('parseArgs', () => {
  it('takes a port and a directory', () => {
    expect(parseArgs([]).port).toBe(DEFAULT_PORT);
    expect(parseArgs(['--port', '4000', '--dir', 'x'])).toEqual({ port: 4000, dist: path.resolve('x') });
    expect(() => parseArgs(['--port', '0'])).toThrow('Invalid port: 0');
    expect(() => parseArgs(['--port'])).toThrow('Missing value for --port');
    expect(() => parseArgs(['--host', 'x'])).toThrow('Unknown option: --host');
  });
});

describe('the server', () => {
  const dist = mkdtempSync(path.join(tmpdir(), 'testdrift-serve-'));
  /** @type {import('node:http').Server | undefined} */
  let server;
  let base = '';

  beforeAll(async () => {
    mkdirSync(path.join(dist, 'assets'));
    writeFileSync(path.join(dist, '_headers'), HEADERS);
    writeFileSync(path.join(dist, 'index.html'), '<p>home</p>');
    writeFileSync(path.join(dist, 'terms.html'), '<p>terms</p>');
    writeFileSync(path.join(dist, '404.html'), '<p>not found</p>');
    writeFileSync(path.join(dist, 'assets', 'a.js'), 'export {};');
    writeFileSync(path.join(dist, 'robots.txt'), 'User-agent: *');
    writeFileSync(path.join(dist, 'sitemap.xml'), '<urlset/>');
    writeFileSync(path.join(dist, 'og.png'), 'png');
    server = await startServer({ dist, port: 0 });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    base = `http://127.0.0.1:${String(address.port)}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
    rmSync(dist, { recursive: true, force: true });
  });

  it('sends the _headers headers with every page and asset', async () => {
    const page = await fetch(`${base}/terms`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('content-security-policy')).toContain("connect-src 'none'");
    expect(await page.text()).toBe('<p>terms</p>');

    const asset = await fetch(`${base}/assets/a.js`);
    expect(asset.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('serves the files for search engines and shared links with their types', async () => {
    const types = await Promise.all(['robots.txt', 'sitemap.xml', 'og.png'].map(async (name) => (await fetch(`${base}/${name}`)).headers.get('content-type')));
    expect(types).toEqual(['text/plain; charset=utf-8', 'application/xml', 'image/png']);
  });

  it('redirects .html addresses and a slash at the end, and serves 404.html for unknown paths', async () => {
    const redirect = await fetch(`${base}/terms.html`, { redirect: 'manual' });
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('/terms');
    const slash = await fetch(`${base}/terms/`, { redirect: 'manual' });
    expect([slash.status, slash.headers.get('location')]).toEqual([308, '/terms']);

    const missing = await fetch(`${base}/no/such/page`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await missing.text()).toBe('<p>not found</p>');
  });

  it('answers only GET and HEAD', async () => {
    const head = await fetch(`${base}/`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(405);
  });
});
