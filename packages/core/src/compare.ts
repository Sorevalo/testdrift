import { byMatchKey, matchKeys } from './identity.js';
import { compareTests, isFlakyInRun, latencyMs, latencyPercentiles, toTestRef, isExecuted, type TestRef } from './metrics.js';
import { compareStrings } from './order.js';
import type { PlaywrightRun, TestCase } from './report.js';

export interface P95Change {
  readonly baselineMs: number | null;
  readonly currentMs: number | null;
  /** current − baseline; null unless both are known. */
  readonly deltaMs: number | null;
  /** Relative change in percent; null unless both are known and the baseline is above 0. */
  readonly deltaPct: number | null;
}

export interface LatencyChange {
  readonly test: TestRef;
  readonly baselineMs: number;
  readonly currentMs: number;
  readonly deltaMs: number;
}

/** Result of pairing a baseline run with the current run by file, titles, and project (see identity.ts). */
export interface RunComparison {
  /** In the current run only. */
  readonly added: readonly TestRef[];
  /** In the baseline only. */
  readonly removed: readonly TestRef[];
  /** Number of tests present in both runs. */
  readonly inBoth: number;
  /** Failed now; absent from the baseline or not failed there. */
  readonly newFailures: readonly TestRef[];
  /** Flaky now; absent from the baseline or not flaky there. */
  readonly newFlaky: readonly TestRef[];
  readonly p95: P95Change;
  /** Tests executed in both runs whose latency grew, largest growth first. */
  readonly slowerTests: readonly LatencyChange[];
}

export interface CompareOptions {
  readonly minSampleForPercentiles: number;
}

function sortedRefs(tests: readonly TestCase[]): TestRef[] {
  return [...tests].sort(compareTests).map(toTestRef);
}

/** Pairs tests by file, titles, and project, and reports what changed. */
export function compareRuns(baseline: PlaywrightRun, current: PlaywrightRun, options: CompareOptions): RunComparison {
  const baselineByKey = byMatchKey(baseline.tests);
  const currentKeys = matchKeys(current.tests);
  const present = new Set(currentKeys.values());
  const beforeOf = (test: TestCase): TestCase | undefined => baselineByKey.get(currentKeys.get(test) ?? '');

  const added = current.tests.filter((test) => beforeOf(test) === undefined);
  const removed = [...baselineByKey].filter(([key]) => !present.has(key)).map(([, test]) => test);
  const newFailures = current.tests.filter((test) => test.status === 'failed' && beforeOf(test)?.status !== 'failed');
  const newFlaky = current.tests.filter((test) => {
    if (!isFlakyInRun(test)) return false;
    const before = beforeOf(test);
    return before === undefined || !isFlakyInRun(before);
  });

  const slowerTests: LatencyChange[] = [];
  for (const test of current.tests) {
    const before = beforeOf(test);
    if (before === undefined || !isExecuted(test) || !isExecuted(before)) continue;
    const deltaMs = latencyMs(test) - latencyMs(before);
    if (deltaMs > 0) slowerTests.push({ test: toTestRef(test), baselineMs: latencyMs(before), currentMs: latencyMs(test), deltaMs });
  }
  slowerTests.sort((a, b) => b.deltaMs - a.deltaMs || compareStrings(a.test.label, b.test.label) || compareStrings(a.test.id, b.test.id));

  const baselineMs = latencyPercentiles(baseline, options.minSampleForPercentiles).p95Ms;
  const currentMs = latencyPercentiles(current, options.minSampleForPercentiles).p95Ms;
  const deltaMs = baselineMs === null || currentMs === null ? null : currentMs - baselineMs;
  const deltaPct = deltaMs === null || baselineMs === null || baselineMs <= 0 ? null : (deltaMs * 100) / baselineMs;

  return {
    added: sortedRefs(added),
    removed: sortedRefs(removed),
    inBoth: current.tests.length - added.length,
    newFailures: sortedRefs(newFailures),
    newFlaky: sortedRefs(newFlaky),
    p95: { baselineMs, currentMs, deltaMs, deltaPct },
    slowerTests,
  };
}
