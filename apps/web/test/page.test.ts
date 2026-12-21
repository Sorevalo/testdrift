// Main-thread logic that needs no DOM (filters, tab keys, message guards,
// request tracking, policy fields) and static checks of the page markup,
// including the static pages (Terms, Privacy, 404).
import { readFileSync } from 'node:fs';
import { DEFAULT_POLICY, parsePolicy, type Policy } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { RequestTracker } from '../src/client.js';
import { MAX_TABLE_ROWS, filterRows, isDiagnosticsFilter } from '../src/diagnostics.js';
import { POLICY_FIELDS, fieldForPath, inputText, parseInput, policyJson, valuesFromPolicy } from '../src/policy-form.js';
import { SINGLE_SAMPLES, isWorkerRequest, isWorkerResponse, type TestRow } from '../src/protocol.js';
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
  const file = { name: 'a.json', size: 1, text: () => Promise.resolve('') };

  it('accept well-formed requests only', () => {
    expect(isWorkerRequest({ type: 'analyze', requestId: 1, report: { kind: 'sample', sample: 'flaky' }, policyText: null })).toBe(true);
    expect(isWorkerRequest({ type: 'analyze', requestId: 1, report: { kind: 'file', file }, policyText: '{}' })).toBe(true);
    expect(isWorkerRequest({ type: 'analyze', requestId: 1, report: { kind: 'sample', sample: 'constructor' }, policyText: null })).toBe(false);
    expect(isWorkerRequest({ type: 'analyze', requestId: 1, report: { kind: 'file', file: 'a.json' }, policyText: null })).toBe(false);
    expect(isWorkerRequest({ type: 'analyze', requestId: 1, report: { kind: 'sample', sample: 'flaky' } })).toBe(false);
    expect(
      isWorkerRequest({
        type: 'compare',
        requestId: 1,
        baseline: { kind: 'sample', sample: 'compare-baseline' },
        current: { kind: 'file', file },
        policyText: null,
      }),
    ).toBe(true);
    expect(isWorkerRequest({ type: 'compare', requestId: 1, baseline: { kind: 'sample', sample: 'flaky' }, policyText: null })).toBe(false);
    expect(isWorkerRequest({ type: 'policy', requestId: 1, input: { kind: 'default' } })).toBe(true);
    expect(isWorkerRequest({ type: 'policy', requestId: 1, input: { kind: 'text', text: '{}' } })).toBe(true);
    expect(isWorkerRequest({ type: 'policy', requestId: 1, input: { kind: 'file', file } })).toBe(true);
    expect(isWorkerRequest({ type: 'policy', requestId: 1, input: { kind: 'text', text: 1 } })).toBe(false);
    expect(isWorkerRequest({ type: 'scan-spec', requestId: 1, source: 'test()' })).toBe(true);
    expect(isWorkerRequest({ type: 'scan-spec', requestId: 1 })).toBe(false);
    expect(isWorkerRequest({ type: 'eval', requestId: 1 })).toBe(false);
    expect(isWorkerRequest(null)).toBe(false);
  });

  it('accept well-formed responses only', () => {
    expect(isWorkerResponse({ type: 'error', requestId: 1, error: {} })).toBe(true);
    expect(isWorkerResponse({ type: 'analysis', requestId: '1', source: {}, view: {} })).toBe(false);
    expect(isWorkerResponse({ type: 'comparison', requestId: 1, baseline: {}, current: {}, view: {} })).toBe(true);
    expect(isWorkerResponse({ type: 'comparison', requestId: 1, baseline: {}, view: {} })).toBe(false);
    expect(isWorkerResponse({ type: 'policy', requestId: 1, policy: {}, fileText: '{}' })).toBe(true);
    expect(isWorkerResponse({ type: 'policy', requestId: 1, policy: {} })).toBe(false);
    expect(isWorkerResponse({ type: 'spec-scan', requestId: 1, result: {} })).toBe(true);
    expect(isWorkerResponse({ type: 'unknown', requestId: 1 })).toBe(false);
  });
});

describe('request tracking', () => {
  it('delivers only the latest answer per channel, once', () => {
    const tracker = new RequestTracker();
    const first = tracker.start('single');
    const policy = tracker.start('policy');
    const second = tracker.start('single');
    expect(tracker.isPending('single')).toBe(true);
    expect(tracker.finish(first)).toBeNull();
    expect(tracker.finish(second)).toBe('single');
    expect(tracker.finish(second)).toBeNull();
    expect(tracker.isPending('single')).toBe(false);
    expect(tracker.finish(policy)).toBe('policy');
    expect(tracker.finish(999)).toBeNull();
  });
});

describe('policy fields', () => {
  /** A policy where every value differs from the default and from every other value. */
  const custom: Policy = {
    version: 1,
    failOn: { failedTests: 1, emptyRun: false, skippedWithoutReason: 2 },
    warnOn: { flakyTests: 3, retriedShare: 0.07, p95DurationMs: 4500 },
    compare: { failOn: { newFailures: 5 }, warnOn: { newFlaky: 6, p95RegressionPct: 7.5, p95RegressionMinMs: 800 } },
    limits: { minSampleForPercentiles: 9, maxReportBytes: 1_000_000 },
  };

  it('cover every value of a policy, with paths that core accepts', () => {
    for (const policy of [DEFAULT_POLICY, custom]) {
      const json = policyJson(valuesFromPolicy(policy));
      expect(JSON.parse(json)).toEqual(policy);
      expect(parsePolicy(json)).toEqual(policy);
    }
    expect(new Set(POLICY_FIELDS.map((field) => field.inputId)).size).toBe(POLICY_FIELDS.length);
  });

  it('turn an empty input into null, which core rejects with the path', () => {
    const values = valuesFromPolicy(DEFAULT_POLICY);
    values.set('pol-p95', null);
    expect(() => parsePolicy(policyJson(values))).toThrow('Invalid policy at $.warnOn.p95DurationMs: expected a number, found null.');
  });

  it('show the retried share as a percentage without float noise', () => {
    const retried = fieldForPath('$.warnOn.retriedShare');
    if (retried === undefined) throw new Error('no retried share field');
    expect(retried.kind).toBe('percent');
    expect(inputText(retried, 0.07)).toBe('7');
    expect(inputText(retried, 0.05)).toBe('5');
    expect(inputText(retried, 0.123)).toBe('12.3');
    expect(parseInput(retried, '7')).toBe(0.07);
    expect(parseInput(retried, '150')).toBe(1.5);
  });

  it('read number inputs strictly', () => {
    const failed = fieldForPath('$.failOn.failedTests');
    if (failed === undefined) throw new Error('no failed tests field');
    expect(parseInput(failed, ' 3 ')).toBe(3);
    expect(parseInput(failed, '')).toBeNull();
    expect(parseInput(failed, 'abc')).toBeNull();
    expect(parseInput(failed, '1e400')).toBeNull();
    expect(parseInput(failed, '-1')).toBe(-1);
    expect(inputText(failed, 30000)).toBe('30000');
    expect(inputText(failed, null)).toBe('');
  });

  it('find the field a core error points at', () => {
    expect(fieldForPath('$.compare.warnOn.p95RegressionMinMs')?.inputId).toBe('pol-p95-growth-ms');
    expect(fieldForPath('$.warnOn.slowTests')).toBeUndefined();
    expect(fieldForPath('$')).toBeUndefined();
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

  it('offers comparing a PR with its baseline in the hero', () => {
    const hero = /<section class="hero">[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(hero.replace(/\s+/g, ' ')).toContain('Drop a Playwright JSON or HTML report, or two to compare a PR with its baseline, and get a PASS / WARN / FAIL verdict');
    expect(hero).toMatch(/<br \/>\s*Nothing is uploaded: this page cannot make network requests\./);
  });

  it('accepts JSON and HTML reports in every report input, and only JSON for a policy', () => {
    const acceptOf = (id: string): string | undefined => new RegExp(`<input id="${id}" type="file" accept="([^"]*)"`).exec(html)?.[1];
    for (const id of ['file-single', 'file-base', 'file-curr']) expect(acceptOf(id)).toBe('.json,application/json,.html,text/html');
    expect(acceptOf('file-policy')).toBe('.json,application/json');
  });

  it('names both report formats and calls no report input JSON-only', () => {
    expect(html).toMatch(/<meta\s+name="description"\s+content="Drop a Playwright JSON or HTML report and get/);
    expect(html).toContain("<p>Generated with <code>--reporter=json</code>, or the HTML report's <code>index.html</code></p>");
    expect(html).not.toMatch(/Playwright JSON report|Choose (?:baseline |PR )?JSON/);
  });

  it('has a labelled input for every policy field and no default-policy placeholder', () => {
    for (const field of POLICY_FIELDS) {
      const type = field.kind === 'boolean' ? 'checkbox' : 'number';
      expect(html).toMatch(new RegExp(`<label for="${field.inputId}">[^<]+</label\\s*><input id="${field.inputId}"[^>]* type="${type}"`));
    }
    expect(html).not.toContain('Judged with the built-in default policy');
    expect([...html.matchAll(/<fieldset class="field-group" disabled>/g)]).toHaveLength(5);
  });

  it('offers the single-run samples and a policy slot in the Single and Compare tabs', () => {
    expect([...html.matchAll(/data-sample="([^"]+)"/g)].map((match) => match[1])).toEqual([...SINGLE_SAMPLES]);
    expect([...html.matchAll(/data-policy-slot/g)]).toHaveLength(2);
    expect(html).toMatch(/<section id="panel-compare"[\s\S]*data-policy-slot[\s\S]*<\/section>/);
  });

  it('labels Spec Scan as heuristic and names the ESLint plugin as authoritative', () => {
    const panel = /<section id="panel-spec"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(panel).toContain('<strong>Heuristic preview.</strong>');
    expect(panel.replace(/\s+/g, ' ')).toContain('<code>@sorevalo/eslint-plugin-testdrift</code> in your editor and CI is authoritative.');
  });

  it('has no price wording', () => {
    expect(html).not.toMatch(/\b(price|pricing|free|cost|euro|eur|usd|rsd)\b|€|\$/i);
  });

  it('has the one-line footer with only the legal links and the contact', () => {
    const footer = /<footer[\s\S]*<\/footer>/.exec(html)?.[0] ?? '';
    expect([...footer.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual(['/terms', '/privacy', 'mailto:support@sorevalo.com']);
    const legal = /<p class="legal">([\s\S]*?)<\/p>/.exec(footer)?.[1] ?? '';
    expect(legal.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).toBe('© 2026 TestDrift · Terms · Privacy · support@sorevalo.com');
    expect(footer).not.toMatch(/<button/);
  });
});

describe('static pages', () => {
  const read = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const index = read('index.html');
  const block = (html: string, tag: 'header' | 'footer'): string => new RegExp(`<${tag} class="site-${tag}">[\\s\\S]*?</${tag}>`).exec(html)?.[0] ?? '';
  const pages = { terms: read('terms.html'), privacy: read('privacy.html'), notFound: read('404.html') };

  it('share the header and footer of the analyzer, byte for byte', () => {
    expect(block(index, 'header')).not.toBe('');
    expect(block(index, 'footer')).not.toBe('');
    for (const html of Object.values(pages)) {
      expect(block(html, 'header')).toBe(block(index, 'header'));
      expect(block(html, 'footer')).toBe(block(index, 'footer'));
    }
  });

  it('open in Night and load only the stylesheet and the small page script', () => {
    for (const html of Object.values(pages)) {
      expect(html).toMatch(/<html lang="en" data-theme="dark">/);
      expect([...html.matchAll(/<script\b[^>]*>/g)].map((match) => match[0])).toEqual(['<script type="module" src="/src/page.ts">']);
      expect(html).toContain('<link rel="stylesheet" href="/src/styles.css" />');
      expect(html).not.toMatch(/<style\b|\sstyle=/i);
    }
  });

  it('name the operator, city, country, and contact, with no placeholder', () => {
    for (const html of [pages.terms, pages.privacy]) {
      expect(html).toContain('Milan Ivanović');
      expect(html).toContain('Niš, Republic of Serbia');
      expect(html).toContain('<a href="mailto:support@sorevalo.com">support@sorevalo.com</a>');
      expect(html).not.toContain('[FILL IN');
    }
  });

  it('say in plain words that reports never leave the browser and no data is collected', () => {
    const privacy = pages.privacy.replace(/\s+/g, ' ');
    expect(privacy).toContain('The page cannot make network requests');
    expect(privacy).toContain('Your files and results are therefore never uploaded, and we never receive them.');
    expect(privacy).toContain('We collect no data through the analyzer.');
    expect(privacy).not.toMatch(/connect-src/);
  });

  it('keep the 404 page out of search results and link back to the analyzer', () => {
    expect(pages.notFound).toContain('<meta name="robots" content="noindex" />');
    expect(pages.notFound).toContain('<a href="/">Back to the analyzer</a>');
  });

  it('have no price wording', () => {
    for (const html of Object.values(pages)) expect(html).not.toMatch(/\b(price|pricing|free|cost|euro|eur|usd|rsd)\b|€|\$/i);
  });
});
