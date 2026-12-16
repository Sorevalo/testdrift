import { describe, expect, it } from 'vitest';
import { computeMetrics, median, nearestRankPercentile } from '../src/index.js';
import { attempts, passing, run, spec } from './helpers.js';

const options = { minSampleForPercentiles: 20 };

function range(count: number, step = 10): number[] {
  return Array.from({ length: count }, (_, index) => (index + 1) * step);
}

describe('nearestRankPercentile', () => {
  it('takes index ceil(p/100 × n) − 1 of the ascending list', () => {
    const twenty = range(20);
    expect(nearestRankPercentile(twenty, 95)).toBe(190); // ceil(19) − 1 = 18
    expect(nearestRankPercentile(twenty, 50)).toBe(100); // ceil(10) − 1 = 9
    const twentyOne = range(21);
    expect(nearestRankPercentile(twentyOne, 95)).toBe(200); // ceil(19.95) − 1 = 19
    expect(nearestRankPercentile(twentyOne, 50)).toBe(110); // ceil(10.5) − 1 = 10
    expect(nearestRankPercentile([7], 95)).toBe(7);
    expect(nearestRankPercentile([], 95)).toBeNull();
  });

  it('does not suffer from floating-point error at exact ranks', () => {
    // 0.95 × 100 in floating point is 94.99999999999999; integer arithmetic keeps the rank exact.
    expect(nearestRankPercentile(range(100, 1), 95)).toBe(95);
    expect(nearestRankPercentile(range(60, 1), 95)).toBe(57);
  });
});

describe('median', () => {
  it('takes the middle value of an odd count', () => {
    expect(median([1, 5, 9])).toBe(5);
    expect(median([4])).toBe(4);
  });

  it('floors the mean of the two middle values of an even count', () => {
    expect(median([1, 2])).toBe(1);
    expect(median([100, 201])).toBe(150);
    expect(median([10, 20, 30, 40])).toBe(25);
  });

  it('is null for an empty list', () => {
    expect(median([])).toBeNull();
  });
});

describe('computeMetrics', () => {
  it('counts statuses, executed tests, and skips', () => {
    const metrics = computeMetrics(
      run([
        spec(),
        spec({ status: 'unexpected', results: [{ status: 'failed' }] }),
        spec({ status: 'flaky', results: attempts([50, 60]) }),
        spec({ status: 'skipped', results: [{ status: 'skipped' }] }),
      ]),
      options,
    );
    expect(metrics).toMatchObject({ total: 4, executed: 3, passed: 1, failed: 1, flaky: 1, skipped: 1, retried: 1 });
    expect(metrics.retriedShare).toBeCloseTo(1 / 3, 12);
  });

  it('uses the last attempt for latency and the sum of attempts for CI time', () => {
    const tests = [...passing(range(19)), spec({ status: 'flaky', results: attempts([5000, 300]) })];
    const metrics = computeMetrics(run(tests), options);
    expect(metrics.p95Ms).toBe(190); // the flaky test counts with 300 ms, not 5300 ms
    expect(metrics.ciTimeMs).toBe(range(19).reduce((sum, value) => sum + value, 0) + 5300);
  });

  it('returns n/a percentiles below the minimum sample', () => {
    const metrics = computeMetrics(run(passing(range(19))), options);
    expect(metrics.p50Ms).toBeNull();
    expect(metrics.p95Ms).toBeNull();
    expect(computeMetrics(run(passing(range(19))), { minSampleForPercentiles: 19 }).p95Ms).toBe(190);
  });

  it('excludes skipped tests from percentiles', () => {
    const tests = [...passing(range(20)), spec({ status: 'skipped', results: [{ status: 'skipped', duration: 99_999 }] })];
    expect(computeMetrics(run(tests), options).p95Ms).toBe(190);
  });

  it('counts a test as flaky by status or by a passing last attempt after retries', () => {
    const metrics = computeMetrics(
      run([
        spec({ status: 'flaky', results: [{ status: 'passed' }] }),
        spec({ status: 'expected', results: attempts([10, 20]) }),
        spec({ status: 'unexpected', results: attempts([10, 20], 'failed') }),
      ]),
      options,
    );
    expect(metrics.flaky).toBe(2);
    expect(metrics.retried).toBe(2);
  });

  it('finds skips without a reason on the test or on its attempts', () => {
    const skipped = { status: 'skipped', results: [{ status: 'skipped' }] } as const;
    const metrics = computeMetrics(
      run([
        spec({ ...skipped, annotations: [{ type: 'skip' }] }),
        spec({ ...skipped, annotations: [{ type: 'skip', description: '   ' }] }),
        spec({ ...skipped, annotations: [{ type: 'issue', description: 'not a skip reason' }] }),
        spec({ ...skipped, annotations: [{ type: 'skip', description: 'JIRA-1' }] }),
        spec({ ...skipped, annotations: [{ type: 'fixme', description: 'flaky on CI' }] }),
        spec({ status: 'skipped', results: [{ status: 'skipped', annotations: [{ type: 'skip', description: 'inside the body' }] }] }),
      ]),
      options,
    );
    expect(metrics.skipped).toBe(6);
    expect(metrics.skippedWithoutReason).toBe(3);
  });

  it('labels empty runs: no tests, or all skipped', () => {
    expect(computeMetrics(run([]), options).emptyRun).toBe('no-tests');
    const allSkipped = computeMetrics(run([spec({ status: 'skipped', results: [{ status: 'skipped' }] })]), options);
    expect(allSkipped.emptyRun).toBe('all-skipped');
    expect(allSkipped.retriedShare).toBe(0);
    expect(computeMetrics(run([spec()]), options).emptyRun).toBeNull();
  });

  it('sums latency per parallel slot and counts worker restarts', () => {
    const metrics = computeMetrics(
      run([
        spec({ results: [{ duration: 100, parallelIndex: 0, workerIndex: 0 }] }),
        spec({ results: [{ duration: 250, parallelIndex: 1, workerIndex: 1 }] }),
        spec({ results: [{ duration: 50, parallelIndex: 0, workerIndex: 0 }] }),
        spec({
          status: 'flaky',
          results: [
            { status: 'failed', duration: 999, parallelIndex: 1, workerIndex: 1 },
            { status: 'passed', duration: 40, parallelIndex: 1, workerIndex: 3, retry: 1 },
          ],
        }),
      ]),
      options,
    );
    expect(metrics.workerLoad).toEqual([
      { parallelIndex: 0, latencyMs: 150, tests: 2 },
      { parallelIndex: 1, latencyMs: 290, tests: 2 },
    ]);
    expect(metrics.workerRestarts).toBe(1);
  });

  it('reports slow outliers only above 3 × the file median and above 2000 ms', () => {
    const metrics = computeMetrics(
      run([
        // a.spec.ts: median 700 → 2101 qualifies; b.spec.ts: 2100 is exactly 3 × and does not.
        ...passing([500, 700, 2101], 'a.spec.ts'),
        ...passing([500, 700, 2100], 'b.spec.ts'),
        // c.spec.ts: median 500 → 1900 is above 3 × but not above 2000 ms.
        ...passing([400, 500, 1900], 'c.spec.ts'),
        // d.spec.ts: two tests only, so no outliers are computed.
        ...passing([100, 9000], 'd.spec.ts'),
      ]),
      options,
    );
    expect(metrics.slowOutliers.map((outlier) => [outlier.test.label.split(' › ')[0], outlier.latencyMs, outlier.fileMedianMs])).toEqual([
      ['a.spec.ts', 2101, 700],
    ]);
    expect(metrics.files).toEqual([
      { file: 'a.spec.ts', executed: 3, medianMs: 700 },
      { file: 'b.spec.ts', executed: 3, medianMs: 700 },
      { file: 'c.spec.ts', executed: 3, medianMs: 500 },
      { file: 'd.spec.ts', executed: 2, medianMs: 4550 },
    ]);
  });

  it('groups files after normalizing backslashes', () => {
    const metrics = computeMetrics(run([...passing([10], 'dir\\x.spec.ts'), ...passing([30], 'dir/x.spec.ts')]), options);
    expect(metrics.files).toEqual([{ file: 'dir/x.spec.ts', executed: 2, medianMs: 20 }]);
  });
});
