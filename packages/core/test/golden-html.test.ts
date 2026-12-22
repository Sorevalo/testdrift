// Golden tests over the paired fixtures in fixtures/reports-html/: each pair
// is one real run of examples/demo written by both of Playwright's reporters
// (see scripts/gen-html-fixtures.mjs). The HTML report must give the same
// verdict, rules, tests, and Markdown as its JSON twin; only the worker
// metrics differ (null for HTML). The expected numbers below were computed
// from the JSON twins, following docs/METRICS.md.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyzeReports, renderJson, type Analysis, type RunMetrics, type TestCase } from '../src/index.js';
import type { JsonRecord } from './helpers.js';
import { buildZip, decodeEntries, shell, type ZipInput } from './html-helpers.js';

function fixture(name: string): string {
  return readFileSync(new URL(`../../../fixtures/reports-html/${name}`, import.meta.url), 'utf8');
}

const WORKER_ROW = /^\| Worker restarts \(usually after failures\) \| .* \|$/m;
const HTML_WORKER_ROW = '| Worker restarts (usually after failures) | n/a (not recorded in HTML reports) |';

type Expected = Pick<
  RunMetrics,
  'total' | 'executed' | 'passed' | 'failed' | 'flaky' | 'skipped' | 'skippedWithoutReason' | 'retried' | 'p50Ms' | 'p95Ms' | 'ciTimeMs' | 'emptyRun'
>;

const GOLDEN: Record<string, { verdict: string; rules: string[]; metrics: Expected; fileMedians: Record<string, number>; outliers: string[] }> = {
  healthy: {
    verdict: 'PASS',
    rules: [],
    metrics: { total: 25, executed: 24, passed: 24, failed: 0, flaky: 0, skipped: 1, skippedWithoutReason: 0, retried: 0, p50Ms: 153, p95Ms: 305, ciTimeMs: 4185, emptyRun: null },
    fileMedians: { 'account.spec.ts': 274, 'cart.spec.ts': 176, 'catalog.spec.ts': 119, 'checkout.spec.ts': 175, 'home.spec.ts': 126 },
    outliers: [],
  },
  flaky: {
    verdict: 'FAIL',
    rules: ['failOn.failedTests', 'failOn.skippedWithoutReason', 'warnOn.flakyTests', 'warnOn.retriedShare'],
    metrics: { total: 25, executed: 23, passed: 21, failed: 1, flaky: 1, skipped: 2, skippedWithoutReason: 1, retried: 2, p50Ms: 176, p95Ms: 325, ciTimeMs: 10745, emptyRun: null },
    fileMedians: { 'account.spec.ts': 311, 'cart.spec.ts': 218, 'catalog.spec.ts': 117, 'checkout.spec.ts': 176, 'home.spec.ts': 101 },
    outliers: ['checkout.spec.ts › checkout › confirms the order after a valid submission [chromium]'],
  },
  empty: {
    verdict: 'FAIL',
    rules: ['failOn.emptyRun'],
    metrics: { total: 0, executed: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, skippedWithoutReason: 0, retried: 0, p50Ms: null, p95Ms: null, ciTimeMs: 0, emptyRun: 'no-tests' },
    fileMedians: {},
    outliers: [],
  },
  'all-skipped': {
    verdict: 'FAIL',
    rules: ['failOn.emptyRun', 'failOn.skippedWithoutReason'],
    metrics: { total: 2, executed: 0, passed: 0, failed: 0, flaky: 0, skipped: 2, skippedWithoutReason: 1, retried: 0, p50Ms: null, p95Ms: null, ciTimeMs: 184, emptyRun: 'all-skipped' },
    fileMedians: {},
    outliers: [],
  },
  'compare-baseline': {
    verdict: 'PASS',
    rules: [],
    metrics: { total: 25, executed: 24, passed: 24, failed: 0, flaky: 0, skipped: 1, skippedWithoutReason: 0, retried: 0, p50Ms: 154, p95Ms: 305, ciTimeMs: 4162, emptyRun: null },
    fileMedians: { 'account.spec.ts': 298, 'cart.spec.ts': 162, 'catalog.spec.ts': 117, 'checkout.spec.ts': 173, 'home.spec.ts': 105 },
    outliers: [],
  },
  'compare-pr': {
    verdict: 'PASS',
    rules: [],
    metrics: { total: 25, executed: 24, passed: 24, failed: 0, flaky: 0, skipped: 1, skippedWithoutReason: 0, retried: 0, p50Ms: 160, p95Ms: 2686, ciTimeMs: 9129, emptyRun: null },
    fileMedians: { 'account.spec.ts': 287, 'cart.spec.ts': 157, 'catalog.spec.ts': 129, 'checkout.spec.ts': 172, 'home.spec.ts': 101 },
    outliers: ['account.spec.ts › account › lists the recent orders [chromium]', 'catalog.spec.ts › catalog › finds products by name [chromium]'],
  },
  merged: {
    verdict: 'FAIL',
    rules: ['failOn.failedTests', 'failOn.skippedWithoutReason', 'warnOn.flakyTests', 'warnOn.retriedShare'],
    metrics: { total: 25, executed: 23, passed: 21, failed: 1, flaky: 1, skipped: 2, skippedWithoutReason: 1, retried: 2, p50Ms: 199, p95Ms: 424, ciTimeMs: 11447, emptyRun: null },
    fileMedians: { 'account.spec.ts': 399, 'cart.spec.ts': 196, 'catalog.spec.ts': 154, 'checkout.spec.ts': 269, 'home.spec.ts': 95 },
    outliers: ['checkout.spec.ts › checkout › confirms the order after a valid submission [chromium]'],
  },
};

/** The JSON output with the worker metrics of every run set to null, as an HTML report gives them. */
function jsonWithoutWorkers(analysis: Analysis): unknown {
  const value = JSON.parse(renderJson(analysis)) as { metrics: JsonRecord; baselineMetrics: JsonRecord | null };
  for (const metrics of [value.metrics, value.baselineMetrics]) {
    if (metrics === null) continue;
    metrics.workerLoad = null;
    metrics.workerRestarts = null;
  }
  return value;
}

function byId(tests: readonly TestCase[]): TestCase[] {
  return [...tests].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

describe.each(Object.entries(GOLDEN))('HTML fixture %s under the default policy', (name, expected) => {
  const html = analyzeReports({ reportText: fixture(`${name}.html`) });
  const json = analyzeReports({ reportText: fixture(`${name}.json`) });

  it(`is read as HTML and has the verdict ${expected.verdict}`, () => {
    expect(html.current.run.format).toBe('html');
    expect(html.evaluation.verdict).toBe(expected.verdict);
    expect(html.evaluation.rules.map((rule) => rule.id)).toEqual(expected.rules);
  });

  it('has the golden metric values, with null worker metrics', () => {
    expect(html.current.metrics).toMatchObject({ ...expected.metrics, workerLoad: null, workerRestarts: null });
    expect(Object.fromEntries(html.current.metrics.files.map((file) => [file.file, file.medianMs]))).toEqual(expected.fileMedians);
    expect(html.current.metrics.slowOutliers.map((outlier) => outlier.test.label)).toEqual(expected.outliers);
  });

  it('renders the golden Markdown', async () => {
    expect(html.markdown).toContain(HTML_WORKER_ROW);
    await expect(html.markdown).toMatchFileSnapshot(`./golden/html/${name}.md`);
  });

  it('matches its JSON twin: verdict, rules, and tests (slots aside)', () => {
    expect(json.current.run.format).toBe('json');
    expect(html.evaluation).toEqual(json.evaluation);
    // The sanitizer sets every attempt of an HTML fixture to the epoch, and only JSON errors carry a location.
    const comparable = (tests: readonly TestCase[]) =>
      byId(tests).map((test) => ({
        ...test,
        attempts: test.attempts.map((attempt) => ({ ...attempt, parallelIndex: null, startMs: null, errors: attempt.errors.map((error) => error.message) })),
      }));
    expect(comparable(html.current.run.tests)).toEqual(comparable(json.current.run.tests));
    expect(html.current.run.stats).toEqual({ ...json.current.run.stats, startTime: null });
  });

  it('matches its JSON twin: Markdown except the worker-restarts row, and JSON output except the worker metrics', () => {
    expect(html.markdown.replace(WORKER_ROW, '')).toBe(json.markdown.replace(WORKER_ROW, ''));
    expect(json.markdown).not.toContain(HTML_WORKER_ROW);
    expect(JSON.parse(renderJson(html))).toEqual(jsonWithoutWorkers(json));
  });
});

describe('the empty HTML fixture', () => {
  it('holds a 1-entry archive: report.json only', () => {
    expect(decodeEntries(fixture('empty.html')).map((entry) => entry.name)).toEqual(['report.json']);
  });
});

describe('the HTML compare pair', () => {
  const combinations = [
    ['html', 'html'],
    ['json', 'html'],
    ['html', 'json'],
    ['json', 'json'],
  ] as const;
  const results = combinations.map(([baseline, current]) =>
    analyzeReports({ reportText: fixture(`compare-pr.${current}`), baselineText: fixture(`compare-baseline.${baseline}`) }),
  );

  it('warns about the controlled P95 regression in every format combination', () => {
    for (const analysis of results) {
      expect(analysis.evaluation.verdict).toBe('WARN');
      expect(analysis.evaluation.rules.map((rule) => [rule.id, rule.observed])).toEqual([['compare.warnOn.p95Regression', 2381]]);
      expect(analysis.comparison).toMatchObject({ inBoth: 25, added: [], removed: [], newFailures: [], newFlaky: [] });
    }
  });

  it('renders the same Markdown in every combination, except the worker-restarts row', () => {
    const [first, ...rest] = results.map((analysis) => analysis.markdown.replace(WORKER_ROW, ''));
    for (const markdown of rest) expect(markdown).toBe(first);
  });

  it('renders the golden Markdown for HTML against HTML', async () => {
    await expect(results[0]?.markdown).toMatchFileSnapshot('./golden/html/compare-pair.md');
  });
});

/** Reverses files and tests: the HTML spec-file entries, report.json files[], and each entry's tests. */
function reversedHtml(text: string): string {
  const entries = decodeEntries(text);
  const report = entries.find((entry) => entry.name === 'report.json');
  const specFiles = entries.filter((entry) => entry.name !== 'report.json');
  const reversed: ZipInput[] = specFiles.reverse().map((entry) => {
    const value = JSON.parse(String(entry.data)) as { tests: unknown[] };
    return { name: entry.name, data: JSON.stringify({ ...value, tests: [...value.tests].reverse() }) };
  });
  const reportValue = JSON.parse(String(report?.data)) as { files: unknown[] };
  reversed.push({ name: 'report.json', data: JSON.stringify({ ...reportValue, files: [...reportValue.files].reverse() }) });
  return shell(buildZip(reversed).bytes);
}

/** Reverses every suites and specs array of a JSON report. */
function reversedJson(text: string): string {
  const reverse = (suite: JsonRecord): JsonRecord => ({
    ...suite,
    specs: [...((suite.specs as JsonRecord[] | undefined) ?? [])].reverse(),
    ...(suite.suites === undefined ? {} : { suites: [...(suite.suites as JsonRecord[])].reverse().map(reverse) }),
  });
  const report = JSON.parse(text) as JsonRecord;
  return JSON.stringify({ ...report, suites: [...(report.suites as JsonRecord[])].reverse().map(reverse) });
}

describe.each(['healthy', 'flaky', 'compare-pr', 'merged'])('order independence: %s', (name) => {
  it('gives byte-identical Markdown and JSON with files and tests reversed (HTML)', () => {
    const original = analyzeReports({ reportText: fixture(`${name}.html`) });
    const reversed = analyzeReports({ reportText: reversedHtml(fixture(`${name}.html`)) });
    expect(reversed.current.run.tests.map((test) => test.id)).not.toEqual(original.current.run.tests.map((test) => test.id));
    expect(reversed.markdown).toBe(original.markdown);
    expect(renderJson(reversed)).toBe(renderJson(original));
  });

  it('gives byte-identical Markdown and JSON with suites and specs reversed (JSON)', () => {
    const original = analyzeReports({ reportText: fixture(`${name}.json`) });
    const reversed = analyzeReports({ reportText: reversedJson(fixture(`${name}.json`)) });
    expect(reversed.markdown).toBe(original.markdown);
    expect(renderJson(reversed)).toBe(renderJson(original));
  });
});
