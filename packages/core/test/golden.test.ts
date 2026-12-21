// Golden tests over the committed fixtures in fixtures/reports/. Each fixture
// is a real Playwright run of examples/demo (see scripts/gen-fixtures.mjs);
// the expected numbers below were computed independently from the fixture
// JSON, following docs/METRICS.md.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyzeReports, type RunMetrics } from '../src/index.js';

function fixture(name: string): string {
  return readFileSync(new URL(`../../../fixtures/reports/${name}.json`, import.meta.url), 'utf8');
}

type Expected = Pick<
  RunMetrics,
  'total' | 'executed' | 'passed' | 'failed' | 'flaky' | 'skipped' | 'skippedWithoutReason' | 'retried' | 'p50Ms' | 'p95Ms' | 'ciTimeMs' | 'workerRestarts' | 'emptyRun'
>;

const GOLDEN: Record<string, { verdict: string; rules: string[]; metrics: Expected; fileMedians: Record<string, number>; outliers: string[]; workerLoad: number[] }> = {
  healthy: {
    verdict: 'PASS',
    rules: [],
    metrics: { total: 25, executed: 24, passed: 24, failed: 0, flaky: 0, skipped: 1, skippedWithoutReason: 0, retried: 0, p50Ms: 135, p95Ms: 503, ciTimeMs: 4571, workerRestarts: 0, emptyRun: null },
    fileMedians: { 'account.spec.ts': 487, 'cart.spec.ts': 182, 'catalog.spec.ts': 109, 'checkout.spec.ts': 144, 'home.spec.ts': 79 },
    outliers: [],
    workerLoad: [1046, 1121, 1170, 1189],
  },
  flaky: {
    verdict: 'FAIL',
    rules: ['failOn.failedTests', 'failOn.skippedWithoutReason', 'warnOn.flakyTests', 'warnOn.retriedShare'],
    metrics: { total: 25, executed: 23, passed: 21, failed: 1, flaky: 1, skipped: 2, skippedWithoutReason: 1, retried: 2, p50Ms: 196, p95Ms: 388, ciTimeMs: 11304, workerRestarts: 2, emptyRun: null },
    fileMedians: { 'account.spec.ts': 328, 'cart.spec.ts': 213, 'catalog.spec.ts': 113, 'checkout.spec.ts': 167, 'home.spec.ts': 89 },
    outliers: ['checkout.spec.ts › checkout › confirms the order after a valid submission [chromium]'],
    workerLoad: [1736, 3144, 326, 1344],
  },
  slow: {
    verdict: 'WARN',
    rules: ['warnOn.p95DurationMs'],
    metrics: { total: 25, executed: 24, passed: 24, failed: 0, flaky: 0, skipped: 1, skippedWithoutReason: 0, retried: 0, p50Ms: 148, p95Ms: 32103, ciTimeMs: 68001, workerRestarts: 0, emptyRun: null },
    fileMedians: { 'account.spec.ts': 302, 'cart.spec.ts': 228, 'catalog.spec.ts': 130, 'checkout.spec.ts': 132, 'home.spec.ts': 77 },
    outliers: ['account.spec.ts › account › lists the recent orders [chromium]', 'catalog.spec.ts › catalog › finds products by name [chromium]'],
    workerLoad: [1424, 1519, 32828, 32180],
  },
  empty: {
    verdict: 'FAIL',
    rules: ['failOn.emptyRun'],
    metrics: { total: 0, executed: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, skippedWithoutReason: 0, retried: 0, p50Ms: null, p95Ms: null, ciTimeMs: 0, workerRestarts: 0, emptyRun: 'no-tests' },
    fileMedians: {},
    outliers: [],
    workerLoad: [],
  },
  'all-skipped': {
    verdict: 'FAIL',
    rules: ['failOn.emptyRun', 'failOn.skippedWithoutReason'],
    metrics: { total: 2, executed: 0, passed: 0, failed: 0, flaky: 0, skipped: 2, skippedWithoutReason: 1, retried: 0, p50Ms: null, p95Ms: null, ciTimeMs: 205, workerRestarts: 0, emptyRun: 'all-skipped' },
    fileMedians: {},
    outliers: [],
    workerLoad: [],
  },
  'compare-baseline': {
    verdict: 'PASS',
    rules: [],
    metrics: { total: 25, executed: 24, passed: 24, failed: 0, flaky: 0, skipped: 1, skippedWithoutReason: 0, retried: 0, p50Ms: 134, p95Ms: 287, ciTimeMs: 3941, workerRestarts: 0, emptyRun: null },
    fileMedians: { 'account.spec.ts': 287, 'cart.spec.ts': 190, 'catalog.spec.ts': 110, 'checkout.spec.ts': 134, 'home.spec.ts': 86 },
    outliers: [],
    workerLoad: [999, 1097, 989, 806],
  },
  'compare-pr': {
    verdict: 'PASS',
    rules: [],
    metrics: { total: 25, executed: 24, passed: 24, failed: 0, flaky: 0, skipped: 1, skippedWithoutReason: 0, retried: 0, p50Ms: 123, p95Ms: 2596, ciTimeMs: 8304, workerRestarts: 0, emptyRun: null },
    fileMedians: { 'account.spec.ts': 269, 'cart.spec.ts': 153, 'catalog.spec.ts': 89, 'checkout.spec.ts': 122, 'home.spec.ts': 67 },
    outliers: ['account.spec.ts › account › lists the recent orders [chromium]', 'catalog.spec.ts › catalog › finds products by name [chromium]'],
    workerLoad: [3223, 1226, 1129, 2680],
  },
};

describe.each(Object.entries(GOLDEN))('fixture %s under the default policy', (name, expected) => {
  const analysis = analyzeReports({ reportText: fixture(name) });

  it(`has the verdict ${expected.verdict}`, () => {
    expect(analysis.evaluation.verdict).toBe(expected.verdict);
    expect(analysis.evaluation.rules.map((rule) => rule.id)).toEqual(expected.rules);
  });

  it('has the golden metric values', () => {
    expect(analysis.current.metrics).toMatchObject(expected.metrics);
    expect(Object.fromEntries(analysis.current.metrics.files.map((file) => [file.file, file.medianMs]))).toEqual(expected.fileMedians);
    expect(analysis.current.metrics.slowOutliers.map((outlier) => outlier.test.label)).toEqual(expected.outliers);
    expect(analysis.current.metrics.workerLoad?.map((slot) => slot.latencyMs)).toEqual(expected.workerLoad);
  });

  it('renders the golden Markdown', async () => {
    await expect(analysis.markdown).toMatchFileSnapshot(`./golden/${name}.md`);
  });

  it('renders byte-identical Markdown on every run', () => {
    expect(analyzeReports({ reportText: fixture(name) }).markdown).toBe(analysis.markdown);
  });
});

describe('the compare fixture pair', () => {
  const analysis = analyzeReports({ reportText: fixture('compare-pr'), baselineText: fixture('compare-baseline') });

  it('warns about the controlled P95 regression and nothing else', () => {
    expect(analysis.evaluation.verdict).toBe('WARN');
    expect(analysis.evaluation.rules.map((rule) => [rule.id, rule.observed])).toEqual([['compare.warnOn.p95Regression', 2309]]);
    expect(analysis.comparison).toMatchObject({ inBoth: 25, added: [], removed: [], newFailures: [], newFlaky: [] });
    expect(analysis.comparison?.p95).toMatchObject({ baselineMs: 287, currentMs: 2596, deltaMs: 2309 });
  });

  it('names the two slowed tests', () => {
    expect(analysis.evaluation.rules[0]?.tests.map((test) => test.label)).toEqual([
      'account.spec.ts › account › lists the recent orders [chromium]',
      'catalog.spec.ts › catalog › finds products by name [chromium]',
    ]);
  });

  it('renders the golden Markdown', async () => {
    await expect(analysis.markdown).toMatchFileSnapshot('./golden/compare-pair.md');
  });
});

describe('the slow fixture', () => {
  it('meets the sample contract: 20+ executed, 2+ above 31 s, no failures, no flaky tests', () => {
    const { run, metrics } = analyzeReports({ reportText: fixture('slow') }).current;
    expect(metrics.executed).toBeGreaterThanOrEqual(20);
    expect(run.tests.filter((test) => (test.attempts.at(-1)?.durationMs ?? 0) > 31_000).length).toBeGreaterThanOrEqual(2);
    expect(metrics.failed).toBe(0);
    expect(metrics.flaky).toBe(0);
  });
});

describe('the flaky fixture', () => {
  const analysis = analyzeReports({ reportText: fixture('flaky') });

  it('fails the retry-dependent test only on its first attempt', () => {
    const test = analysis.current.run.tests.find((entry) => entry.title === 'applies a discount code to the total');
    expect(test?.status).toBe('flaky');
    expect(test?.attempts.map((attempt) => attempt.status)).toEqual(['failed', 'passed']);
  });

  it('keeps the first line of the failure message', () => {
    const test = analysis.current.run.tests.find((entry) => entry.status === 'failed');
    expect(test?.attempts.map((attempt) => attempt.errorMessage)).toEqual([
      expect.stringMatching(/^Error: /),
      expect.stringMatching(/^Error: /),
    ]);
  });
});
