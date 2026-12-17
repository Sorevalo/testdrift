// Main-thread logic that needs no DOM (filters, tab keys, message guards) and
// static checks of the page markup.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_TABLE_ROWS, filterRows, isDiagnosticsFilter } from '../src/diagnostics.js';
import { isWorkerRequest, isWorkerResponse, type TestRow } from '../src/protocol.js';
import { nextTabIndex } from '../src/tabs.js';

function row(id: string, overrides: Partial<TestRow> = {}): TestRow {
  return {
    id,
    title: id,
    file: 'a.spec.ts',
    projectName: 'chromium',
    status: 'passed',
    tags: [],
    latencyMs: 100,
    latencyText: '100 ms',
    attempts: 1,
    parallelIndex: 0,
    workerIndex: 0,
    flakyInRun: false,
    skippedWithoutReason: false,
    detail: 'OK',
    ...overrides,
  };
}

describe('diagnostics filters', () => {
  const rows = [
    row('a', { latencyMs: 300 }),
    row('b', { status: 'failed', latencyMs: 900 }),
    row('c', { status: 'flaky', flakyInRun: true, attempts: 2 }),
    row('d', { status: 'skipped', latencyMs: null, skippedWithoutReason: true }),
    row('e', { status: 'skipped', latencyMs: null }),
    row('f', { latencyMs: 900 }),
  ];

  it('selects rows by status and keeps the canonical order', () => {
    expect(filterRows(rows, 'all').map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(filterRows(rows, 'failed').map((r) => r.id)).toEqual(['b']);
    expect(filterRows(rows, 'flaky').map((r) => r.id)).toEqual(['c']);
    expect(filterRows(rows, 'skip-unreasoned').map((r) => r.id)).toEqual(['d']);
  });

  it('sorts executed tests slowest first, ties by identity', () => {
    expect(filterRows(rows, 'slow').map((r) => r.id)).toEqual(['b', 'f', 'a', 'c']);
  });

  it('never mutates the input', () => {
    const before = rows.map((r) => r.id);
    filterRows(rows, 'slow');
    expect(rows.map((r) => r.id)).toEqual(before);
  });

  it('knows its filter names', () => {
    expect(isDiagnosticsFilter('slow')).toBe(true);
    expect(isDiagnosticsFilter('__proto__')).toBe(false);
    expect(MAX_TABLE_ROWS).toBeGreaterThan(0);
  });
});

describe('tab keys', () => {
  it('moves with arrows, wraps, and jumps with Home and End', () => {
    expect(nextTabIndex('ArrowRight', 0, 3)).toBe(1);
    expect(nextTabIndex('ArrowRight', 2, 3)).toBe(0);
    expect(nextTabIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(nextTabIndex('Home', 2, 3)).toBe(0);
    expect(nextTabIndex('End', 0, 3)).toBe(2);
    expect(nextTabIndex('Enter', 0, 3)).toBeNull();
  });
});

describe('message guards', () => {
  it('accept well-formed requests and responses only', () => {
    expect(isWorkerRequest({ type: 'analyze-sample', requestId: 1, sample: 'flaky' })).toBe(true);
    expect(isWorkerRequest({ type: 'analyze-sample', requestId: 1, sample: 'constructor' })).toBe(false);
    expect(isWorkerRequest({ type: 'analyze-file', requestId: 1, file: { name: 'a', size: 1, text: () => Promise.resolve('') } })).toBe(true);
    expect(isWorkerRequest({ type: 'analyze-file', requestId: 1, file: 'a.json' })).toBe(false);
    expect(isWorkerRequest({ type: 'eval', requestId: 1 })).toBe(false);
    expect(isWorkerRequest(null)).toBe(false);
    expect(isWorkerResponse({ type: 'error', requestId: 1, source: { kind: 'file', name: 'a' }, error: {} })).toBe(true);
    expect(isWorkerResponse({ type: 'analysis', requestId: '1', source: {}, view: {} })).toBe(false);
  });
});

describe('index.html', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  it('defaults to Night with the theme switch on', () => {
    expect(html).toMatch(/<html lang="en" data-theme="dark">/);
    expect(html).toMatch(/<button id="theme-switch"[^>]*role="switch"[^>]*aria-checked="true"/);
  });

  it('has no inline script, style element, or style attribute', () => {
    for (const script of html.match(/<script\b[^>]*>/g) ?? []) expect(script).toMatch(/\bsrc="/);
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle=/i);
  });

  it('uses the favicon file for the tab icon and the header logo', () => {
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    expect(html).toMatch(/<img src="\/favicon.svg"/);
  });

  it('has no price wording', () => {
    expect(html).not.toMatch(/\b(price|pricing|free|cost|euro|eur|usd|rsd)\b|€|\$/i);
  });

  it('links nothing but the support address in the footer until the legal pages exist', () => {
    const footer = /<footer[\s\S]*<\/footer>/.exec(html)?.[0] ?? '';
    expect([...footer.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual(['mailto:support@sorevalo.com']);
  });
});
