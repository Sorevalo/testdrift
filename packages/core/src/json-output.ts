import type { Analysis } from './analyze.js';
import type { RunComparison } from './compare.js';
import type { TriggeredRule, Verdict } from './evaluate.js';
import type { FailureKind } from './error-text.js';
import { toTestRef, type RunMetrics, type TestRef } from './metrics.js';
import type { Policy } from './policy.js';

/**
 * Version of the JSON output format; it changes only when a field is removed or changes meaning.
 * `metrics.workerLoad` and `metrics.workerRestarts` (and the same fields of `baselineMetrics`) are
 * null when that report is a Playwright HTML report, which does not record parallel slots; for JSON
 * reports they are unchanged.
 */
export const JSON_FORMAT_VERSION = 1;

/** The machine-readable verdict that {@link renderJson} serializes. */
export interface JsonReport {
  readonly formatVersion: typeof JSON_FORMAT_VERSION;
  readonly verdict: Verdict;
  /** FAIL rules before WARN rules, then by rule id. */
  readonly rules: readonly TriggeredRule[];
  /** Why tests failed or were flaky; tests with the same cause are one problem. Most failed tests first. */
  readonly problems: readonly { readonly id: string; readonly kind: FailureKind; readonly title: string; readonly failed: readonly TestRef[]; readonly flaky: readonly TestRef[] }[];
  readonly metrics: RunMetrics;
  /** Metrics of the baseline report; null without a baseline. */
  readonly baselineMetrics: RunMetrics | null;
  /** Null without a baseline. */
  readonly comparison: RunComparison | null;
  /** The effective policy: the policy file with every omitted value filled from the defaults. */
  readonly policy: Policy;
}

/** The analysis as a {@link JsonReport} value. */
export function toJsonReport(analysis: Analysis): JsonReport {
  return {
    formatVersion: JSON_FORMAT_VERSION,
    verdict: analysis.evaluation.verdict,
    rules: analysis.evaluation.rules,
    problems: analysis.problems.map(({ id, kind, title, failed, flaky }) => ({ id, kind, title, failed: failed.map(toTestRef), flaky: flaky.map(toTestRef) })),
    metrics: analysis.current.metrics,
    baselineMetrics: analysis.baseline?.metrics ?? null,
    comparison: analysis.comparison,
    policy: analysis.policy,
  };
}

/**
 * Serializes the analysis as pretty-printed JSON with a trailing newline. Key
 * order is fixed by construction and number formatting is defined by the
 * language, so identical input gives byte-identical output in every engine.
 */
export function renderJson(analysis: Analysis): string {
  return `${JSON.stringify(toJsonReport(analysis), null, 2)}\n`;
}
