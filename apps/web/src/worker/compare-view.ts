// Turns a core Analysis with a baseline into the Compare tab's view. Counts,
// the P95 change, and the verdict come from core (compareRuns and
// evaluatePolicy through analyzeReports); this module only pairs tests by
// identity to list what changed, and formats with core's helpers.
import {
  compareTests,
  formatDuration,
  formatSignedDuration,
  formatSignedPercent,
  isExecuted,
  isFlakyInRun,
  latencyMs,
  type Analysis,
  type RunComparison,
  type TestCase,
  type TestStatus,
} from '@sorevalo/testdrift-core';
import type { ChangeRow, ChangeTone, CompareView, ComparisonSummaryView } from '../protocol.js';
import { optionalDuration, ruleViews } from './view.js';

/** The status the page shows: a test that passed on a retry counts as flaky (AGENTS.md §7.2). */
export function shownStatus(test: TestCase): TestStatus {
  return test.status === 'passed' && isFlakyInRun(test) ? 'flaky' : test.status;
}

function runText(test: TestCase): string {
  const status = shownStatus(test).toUpperCase();
  return isExecuted(test) ? `${status} · ${formatDuration(latencyMs(test))}` : status;
}

const STATUS_TONE: Readonly<Record<TestStatus, ChangeTone>> = {
  failed: 'FAIL',
  flaky: 'WARN',
  passed: 'PASS',
  skipped: 'MUTED',
};

interface PairedChange {
  readonly test: TestCase;
  readonly baseline: TestCase | undefined;
  readonly current: TestCase | undefined;
}

/**
 * The row for one identity, or null when nothing worth listing changed. A test
 * is listed when it was added or removed, when its shown status changed, or
 * when its latency changed by more than `thresholdMs` in either direction.
 */
export function changeRow(pair: PairedChange, thresholdMs: number): ChangeRow | null {
  const { test, baseline, current } = pair;
  const base = {
    id: test.id,
    title: test.titlePath.join(' › '),
    file: test.file,
    projectName: test.projectName,
    baselineText: baseline === undefined ? '—' : runText(baseline),
    currentText: current === undefined ? '—' : runText(current),
  };
  if (baseline === undefined || current === undefined) {
    return { ...base, kind: baseline === undefined ? 'added' : 'removed', change: baseline === undefined ? 'added' : 'removed', tone: 'MUTED', deltaText: '—' };
  }
  const bothExecuted = isExecuted(baseline) && isExecuted(current);
  const deltaMs = bothExecuted ? latencyMs(current) - latencyMs(baseline) : null;
  const deltaText = deltaMs === null ? '—' : formatSignedDuration(deltaMs);
  const before = shownStatus(baseline);
  const after = shownStatus(current);
  if (before !== after) {
    return { ...base, kind: 'status', change: `${before} → ${after}`, tone: STATUS_TONE[after], deltaText };
  }
  if (deltaMs !== null && Math.abs(deltaMs) > thresholdMs) {
    return deltaMs > 0
      ? { ...base, kind: 'slower', change: 'slower', tone: 'WARN', deltaText }
      : { ...base, kind: 'faster', change: 'faster', tone: 'PASS', deltaText };
  }
  return null;
}

/** Rows for every changed identity, in core's canonical test order. */
export function changeRows(baselineTests: readonly TestCase[], currentTests: readonly TestCase[], thresholdMs: number): ChangeRow[] {
  const baselineById = new Map(baselineTests.map((test) => [test.id, test]));
  const currentIds = new Set(currentTests.map((test) => test.id));
  const pairs: PairedChange[] = [
    ...currentTests.map((test) => ({ test, baseline: baselineById.get(test.id), current: test })),
    ...baselineTests.filter((test) => !currentIds.has(test.id)).map((test) => ({ test, baseline: test, current: undefined })),
  ];
  pairs.sort((a, b) => compareTests(a.test, b.test));
  return pairs.flatMap((pair) => changeRow(pair, thresholdMs) ?? []);
}

function summaryView(comparison: RunComparison, minSampleForPercentiles: number): ComparisonSummaryView {
  const { p95 } = comparison;
  return {
    inBoth: comparison.inBoth,
    added: comparison.added.length,
    removed: comparison.removed.length,
    newFailures: comparison.newFailures.length,
    newFlaky: comparison.newFlaky.length,
    p95BaselineText: optionalDuration(p95.baselineMs),
    p95CurrentText: optionalDuration(p95.currentMs),
    p95DeltaText: p95.deltaMs === null ? 'n/a' : formatSignedDuration(p95.deltaMs),
    p95DeltaPctText: p95.deltaPct === null ? null : formatSignedPercent(p95.deltaPct),
    minSampleForPercentiles,
  };
}

/** The Compare tab's view of an analysis that was given a baseline. */
export function buildCompareView(analysis: Analysis): CompareView {
  const { baseline, comparison, policy } = analysis;
  if (baseline === null || comparison === null) throw new Error('buildCompareView needs an analysis with a baseline.');
  const thresholdMs = policy.compare.warnOn.p95RegressionMinMs;
  return {
    verdict: analysis.evaluation.verdict,
    rules: ruleViews(analysis.evaluation),
    summary: summaryView(comparison, policy.limits.minSampleForPercentiles),
    changes: changeRows(baseline.run.tests, analysis.current.run.tests, thresholdMs),
    latencyThresholdText: formatDuration(thresholdMs),
    markdown: analysis.markdown,
  };
}
