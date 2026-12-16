import { describe, expect, it } from 'vitest';
import { compareRuns } from '../src/index.js';
import { attempts, passing, run, spec } from './helpers.js';

const options = { minSampleForPercentiles: 20 };
const failed = { status: 'unexpected', results: [{ status: 'failed' }] } as const;
const flaky = { status: 'flaky', results: attempts([10, 20]) } as const;

describe('compareRuns', () => {
  it('pairs tests by spec id and project', () => {
    const baseline = run([spec({ id: 'a' }), spec({ id: 'b' }), spec({ id: 'c', project: 'firefox' })]);
    const current = run([spec({ id: 'a' }), spec({ id: 'c', project: 'chromium' }), spec({ id: 'd' })]);
    const comparison = compareRuns(baseline, current, options);
    expect(comparison.inBoth).toBe(1);
    expect(comparison.added.map((test) => test.id)).toEqual(['c|chromium', 'd|chromium']);
    expect(comparison.removed.map((test) => test.id)).toEqual(['b|chromium', 'c|firefox']);
  });

  it('counts new failures: failing now, and absent or not failed in the baseline', () => {
    const baseline = run([spec({ id: 'passed-before' }), spec({ id: 'failed-before', ...failed }), spec({ id: 'flaky-before', ...flaky })]);
    const current = run([
      spec({ id: 'passed-before', ...failed }),
      spec({ id: 'failed-before', ...failed }),
      spec({ id: 'flaky-before', ...failed }),
      spec({ id: 'brand-new', ...failed }),
    ]);
    const comparison = compareRuns(baseline, current, options);
    expect(comparison.newFailures.map((test) => test.id).sort()).toEqual(['brand-new|chromium', 'flaky-before|chromium', 'passed-before|chromium']);
  });

  it('counts new flaky tests the same way', () => {
    const baseline = run([spec({ id: 'stable' }), spec({ id: 'flaky-before', ...flaky })]);
    const current = run([spec({ id: 'stable', ...flaky }), spec({ id: 'flaky-before', ...flaky }), spec({ id: 'new', ...flaky })]);
    expect(compareRuns(baseline, current, options).newFlaky.map((test) => test.id).sort()).toEqual(['new|chromium', 'stable|chromium']);
  });

  it('computes the P95 change when both runs have enough executed tests', () => {
    const latencies = Array.from({ length: 20 }, (_, index) => (index + 1) * 100);
    const baseline = run(passing(latencies));
    const current = run(passing(latencies.map((value) => value * 2)));
    expect(compareRuns(baseline, current, options).p95).toEqual({ baselineMs: 1900, currentMs: 3800, deltaMs: 1900, deltaPct: 100 });
  });

  it('leaves the P95 change null when either sample is too small', () => {
    const baseline = run(passing([100, 200]));
    const current = run(passing(Array.from({ length: 20 }, () => 500)));
    expect(compareRuns(baseline, current, options).p95).toEqual({ baselineMs: null, currentMs: 500, deltaMs: null, deltaPct: null });
  });

  it('lists tests that got slower, largest growth first', () => {
    const baseline = run([spec({ id: 'x', results: [{ duration: 100 }] }), spec({ id: 'y', results: [{ duration: 100 }] }), spec({ id: 'z', results: [{ duration: 900 }] })]);
    const current = run([spec({ id: 'x', results: [{ duration: 400 }] }), spec({ id: 'y', results: [{ duration: 1100 }] }), spec({ id: 'z', results: [{ duration: 100 }] })]);
    expect(compareRuns(baseline, current, options).slowerTests.map((change) => [change.test.id, change.deltaMs])).toEqual([
      ['y|chromium', 1000],
      ['x|chromium', 300],
    ]);
  });
});
