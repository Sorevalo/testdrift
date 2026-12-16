import type { RunComparison } from './compare.js';
import { formatDuration, formatPercent } from './format.js';
import {
  compareTests,
  isFlakyInRun,
  isRetried,
  isSkippedWithoutReason,
  latencyMs,
  isExecuted,
  toTestRef,
  type RunMetrics,
  type TestRef,
} from './metrics.js';
import { compareStrings } from './order.js';
import type { Policy } from './policy.js';
import type { PlaywrightRun, TestCase } from './report.js';

export type Verdict = 'PASS' | 'WARN' | 'FAIL';
export type RuleLevel = 'FAIL' | 'WARN';

export type RuleId =
  | 'failOn.failedTests'
  | 'failOn.emptyRun'
  | 'failOn.skippedWithoutReason'
  | 'warnOn.flakyTests'
  | 'warnOn.retriedShare'
  | 'warnOn.p95DurationMs'
  | 'compare.failOn.newFailures'
  | 'compare.warnOn.newFlaky'
  | 'compare.warnOn.p95Regression';

/** How to read a rule's observed value and threshold. */
export type RuleUnit = 'tests' | 'share' | 'ms' | 'flag';

export interface TriggeredRule {
  readonly id: RuleId;
  readonly level: RuleLevel;
  readonly unit: RuleUnit;
  readonly observed: number | boolean;
  readonly threshold: number | boolean;
  readonly message: string;
  /** Up to {@link MAX_LISTED_TESTS} offending tests. */
  readonly tests: readonly TestRef[];
  /** How many offending tests are not listed. */
  readonly moreTests: number;
}

export interface Evaluation {
  readonly verdict: Verdict;
  /** FAIL rules before WARN rules, then by rule id. */
  readonly rules: readonly TriggeredRule[];
}

export interface EvaluateInput {
  readonly run: PlaywrightRun;
  readonly metrics: RunMetrics;
  readonly policy: Policy;
  /** Present only when a baseline was given; compare rules apply only then. */
  readonly comparison?: RunComparison | undefined;
}

/** Offending tests listed per rule. */
export const MAX_LISTED_TESTS = 20;

function listed(tests: readonly TestRef[]): { tests: TestRef[]; moreTests: number } {
  return { tests: tests.slice(0, MAX_LISTED_TESTS), moreTests: Math.max(0, tests.length - MAX_LISTED_TESTS) };
}

function refs(tests: readonly TestCase[]): TestRef[] {
  return [...tests].sort(compareTests).map(toTestRef);
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}

function singleRunRules(run: PlaywrightRun, metrics: RunMetrics, policy: Policy): TriggeredRule[] {
  const rules: TriggeredRule[] = [];
  const { failOn, warnOn } = policy;

  if (metrics.failed > failOn.failedTests) {
    rules.push({
      id: 'failOn.failedTests',
      level: 'FAIL',
      unit: 'tests',
      observed: metrics.failed,
      threshold: failOn.failedTests,
      message: `${plural(metrics.failed, 'test')} failed (allowed: ${String(failOn.failedTests)}).`,
      ...listed(refs(run.tests.filter((test) => test.status === 'failed'))),
    });
  }
  if (failOn.emptyRun && metrics.emptyRun !== null) {
    rules.push({
      id: 'failOn.emptyRun',
      level: 'FAIL',
      unit: 'flag',
      observed: true,
      threshold: true,
      message:
        metrics.emptyRun === 'no-tests'
          ? 'The report contains no tests. Check the test filter (--grep, --project, shard) and the test directory.'
          : metrics.total === 1
            ? 'The only test was skipped; no test executed.'
            : `All ${String(metrics.total)} tests were skipped; no test executed.`,
      tests: [],
      moreTests: 0,
    });
  }
  if (metrics.skippedWithoutReason > failOn.skippedWithoutReason) {
    rules.push({
      id: 'failOn.skippedWithoutReason',
      level: 'FAIL',
      unit: 'tests',
      observed: metrics.skippedWithoutReason,
      threshold: failOn.skippedWithoutReason,
      message: `${plural(metrics.skippedWithoutReason, 'test')} skipped without a reason (allowed: ${String(failOn.skippedWithoutReason)}).`,
      ...listed(refs(run.tests.filter(isSkippedWithoutReason))),
    });
  }
  if (metrics.flaky > warnOn.flakyTests) {
    rules.push({
      id: 'warnOn.flakyTests',
      level: 'WARN',
      unit: 'tests',
      observed: metrics.flaky,
      threshold: warnOn.flakyTests,
      message: `${plural(metrics.flaky, 'test')} flaky in this run (allowed: ${String(warnOn.flakyTests)}).`,
      ...listed(refs(run.tests.filter(isFlakyInRun))),
    });
  }
  if (metrics.retriedShare > warnOn.retriedShare) {
    rules.push({
      id: 'warnOn.retriedShare',
      level: 'WARN',
      unit: 'share',
      observed: metrics.retriedShare,
      threshold: warnOn.retriedShare,
      message: `${formatPercent(metrics.retriedShare)} of executed tests were retried (${String(metrics.retried)} of ${String(metrics.executed)}; allowed: ${formatPercent(warnOn.retriedShare)}).`,
      ...listed(refs(run.tests.filter((test) => isExecuted(test) && isRetried(test)))),
    });
  }
  if (metrics.p95Ms !== null && metrics.p95Ms > warnOn.p95DurationMs) {
    const slow = run.tests
      .filter((test) => isExecuted(test) && latencyMs(test) > warnOn.p95DurationMs)
      .sort((a, b) => latencyMs(b) - latencyMs(a) || compareTests(a, b))
      .map(toTestRef);
    rules.push({
      id: 'warnOn.p95DurationMs',
      level: 'WARN',
      unit: 'ms',
      observed: metrics.p95Ms,
      threshold: warnOn.p95DurationMs,
      message: `P95 latency is ${formatDuration(metrics.p95Ms)} (allowed: ${formatDuration(warnOn.p95DurationMs)}).`,
      ...listed(slow),
    });
  }
  return rules;
}

function compareRules(comparison: RunComparison, policy: Policy): TriggeredRule[] {
  const rules: TriggeredRule[] = [];
  const { failOn, warnOn } = policy.compare;

  if (comparison.newFailures.length > failOn.newFailures) {
    rules.push({
      id: 'compare.failOn.newFailures',
      level: 'FAIL',
      unit: 'tests',
      observed: comparison.newFailures.length,
      threshold: failOn.newFailures,
      message: `${plural(comparison.newFailures.length, 'test')} failed that did not fail in the baseline (allowed: ${String(failOn.newFailures)}).`,
      ...listed(comparison.newFailures),
    });
  }
  if (comparison.newFlaky.length > warnOn.newFlaky) {
    rules.push({
      id: 'compare.warnOn.newFlaky',
      level: 'WARN',
      unit: 'tests',
      observed: comparison.newFlaky.length,
      threshold: warnOn.newFlaky,
      message: `${plural(comparison.newFlaky.length, 'test')} flaky that were not flaky in the baseline (allowed: ${String(warnOn.newFlaky)}).`,
      ...listed(comparison.newFlaky),
    });
  }
  const { baselineMs, currentMs, deltaMs } = comparison.p95;
  if (baselineMs !== null && currentMs !== null && deltaMs !== null) {
    // Cross-multiplied so that an exact 20% growth never triggers through floating-point error.
    const aboveMs = deltaMs > warnOn.p95RegressionMinMs;
    const abovePct = baselineMs > 0 ? deltaMs * 100 > warnOn.p95RegressionPct * baselineMs : deltaMs > 0;
    if (aboveMs && abovePct) {
      const growth = comparison.p95.deltaPct === null ? '' : ` (+${comparison.p95.deltaPct.toFixed(1)}%)`;
      rules.push({
        id: 'compare.warnOn.p95Regression',
        level: 'WARN',
        unit: 'ms',
        observed: deltaMs,
        threshold: warnOn.p95RegressionMinMs,
        message: `P95 latency grew from ${formatDuration(baselineMs)} to ${formatDuration(currentMs)}, by ${formatDuration(deltaMs)}${growth}; allowed: ${formatDuration(warnOn.p95RegressionMinMs)} and ${String(warnOn.p95RegressionPct)}%.`,
        ...listed(comparison.slowerTests.filter((change) => change.deltaMs > warnOn.p95RegressionMinMs).map((change) => change.test)),
      });
    }
  }
  return rules;
}

function compareRulesOrder(a: TriggeredRule, b: TriggeredRule): number {
  const levelOrder = (rule: TriggeredRule): number => (rule.level === 'FAIL' ? 0 : 1);
  return levelOrder(a) - levelOrder(b) || compareStrings(a.id, b.id);
}

/**
 * Applies the policy. The verdict is the worse of the single-run and compare
 * results: FAIL when any FAIL rule triggered, else WARN when any WARN rule
 * triggered, else PASS.
 */
export function evaluatePolicy({ run, metrics, policy, comparison }: EvaluateInput): Evaluation {
  const rules = [...singleRunRules(run, metrics, policy), ...(comparison ? compareRules(comparison, policy) : [])].sort(compareRulesOrder);
  const verdict: Verdict = rules.some((rule) => rule.level === 'FAIL') ? 'FAIL' : rules.length > 0 ? 'WARN' : 'PASS';
  return { verdict, rules };
}
