// Turns a core Analysis into the plain, structured-cloneable view the page
// renders. Runs in the Worker: all metric logic comes from packages/core, and
// durations and shares are formatted here with core's deterministic helpers,
// so the page and the PR Markdown show the same numbers.
import {
  compareTests,
  formatDuration,
  formatPercent,
  isExecuted,
  isFlakyInRun,
  isSkippedWithoutReason,
  latencyMs,
  type Analysis,
  type Evaluation,
  type SlowOutlier,
  type TestCase,
} from '@sorevalo/testdrift-core';
import type { AnalysisView, MetricsView, RuleView, TestRow, WorkerLoadView } from '../protocol.js';

export function optionalDuration(ms: number | null): string {
  return ms === null ? 'n/a' : formatDuration(ms);
}

/** The first non-empty `skip` / `fixme` description on the test or its attempts. */
export function skipReason(test: TestCase): string | null {
  const annotations = [...test.annotations, ...test.attempts.flatMap((attempt) => attempt.annotations)];
  for (const annotation of annotations) {
    if (annotation.type !== 'skip' && annotation.type !== 'fixme') continue;
    const description = (annotation.description ?? '').trim();
    if (description !== '') return description;
  }
  return null;
}

function firstError(test: TestCase): string | null {
  return test.attempts.find((attempt) => attempt.errorMessage !== null)?.errorMessage ?? null;
}

/** A one-line explanation for the diagnostics table. */
export function testDetail(test: TestCase, outlier: SlowOutlier | undefined): string {
  if (test.status === 'skipped') {
    const reason = skipReason(test);
    return reason === null ? 'Skipped without a reason' : `Skipped: ${reason}`;
  }
  if (test.status === 'failed') {
    const last = test.attempts[test.attempts.length - 1];
    return last?.errorMessage ?? firstError(test) ?? 'Failed';
  }
  if (isFlakyInRun(test)) {
    const error = firstError(test);
    return error === null ? 'Passed on retry' : `Passed on retry; first error: ${error}`;
  }
  if (outlier !== undefined) {
    return `Slow outlier: ${formatDuration(outlier.latencyMs)} vs. a file median of ${formatDuration(outlier.fileMedianMs)}`;
  }
  return 'OK';
}

function testRow(test: TestCase, outliers: ReadonlyMap<string, SlowOutlier>): TestRow {
  const last = test.attempts[test.attempts.length - 1];
  const executed = isExecuted(test);
  const latency = executed ? latencyMs(test) : null;
  return {
    id: test.id,
    title: test.titlePath.join(' › '),
    file: test.file,
    projectName: test.projectName,
    status: test.status,
    tags: test.tags,
    latencyMs: latency,
    latencyText: latency === null ? '—' : formatDuration(latency),
    attempts: test.attempts.length,
    parallelIndex: last?.parallelIndex ?? null,
    workerIndex: last?.workerIndex ?? null,
    flakyInRun: isFlakyInRun(test),
    skippedWithoutReason: isSkippedWithoutReason(test),
    detail: testDetail(test, outliers.get(test.id)),
  };
}

/** Triggered rules with their offending tests as labels, in core's order. */
export function ruleViews(evaluation: Evaluation): RuleView[] {
  return evaluation.rules.map((rule) => ({
    id: rule.id,
    level: rule.level,
    message: rule.message,
    tests: rule.tests.map((test) => test.label),
    moreTests: rule.moreTests,
  }));
}

export function buildView(analysis: Analysis): AnalysisView {
  const { metrics, run } = analysis.current;
  const outliers = new Map(metrics.slowOutliers.map((outlier) => [outlier.test.id, outlier]));

  const metricsView: MetricsView = {
    total: metrics.total,
    executed: metrics.executed,
    passed: metrics.passed,
    failed: metrics.failed,
    flaky: metrics.flaky,
    skipped: metrics.skipped,
    skippedWithoutReason: metrics.skippedWithoutReason,
    workerRestarts: metrics.workerRestarts,
    minSampleForPercentiles: metrics.minSampleForPercentiles,
    percentilesAvailable: metrics.p95Ms !== null,
    retriedShareText: formatPercent(metrics.retriedShare),
    p50Text: optionalDuration(metrics.p50Ms),
    p95Text: optionalDuration(metrics.p95Ms),
    ciTimeText: formatDuration(metrics.ciTimeMs),
  };

  const workers: WorkerLoadView[] | null =
    metrics.workerLoad === null
      ? null
      : metrics.workerLoad.map((slot) => ({
          parallelIndex: slot.parallelIndex,
          latencyMs: slot.latencyMs,
          latencyText: formatDuration(slot.latencyMs),
          tests: slot.tests,
        }));

  return {
    verdict: analysis.evaluation.verdict,
    rules: ruleViews(analysis.evaluation),
    metrics: metricsView,
    workers,
    tests: [...run.tests].sort(compareTests).map((test) => testRow(test, outliers)),
    markdown: analysis.markdown,
  };
}
