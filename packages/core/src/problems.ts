// Groups failures by cause: eighteen red tests are often a handful of
// problems. Failed tests are described by their last attempt, flaky tests by
// their first failed one, and tests with an equal fingerprint form a problem.
import { describeFailure, type FailureDescription, type FailureKind } from './error-text.js';
import { compareTests, isFlakyInRun } from './metrics.js';
import { compareStrings } from './order.js';
import type { Attempt, PlaywrightRun, TestCase } from './report.js';

export interface Problem {
  /** Stable across runs: derived from the fingerprint. */
  readonly id: string;
  readonly kind: FailureKind;
  /** Headline of the first test, in canonical order. */
  readonly title: string;
  /** Failed tests, in canonical order. */
  readonly failed: readonly TestCase[];
  /** Tests that hit the same error and passed on a retry. */
  readonly flaky: readonly TestCase[];
}

/** The attempt that explains why a test failed or was flaky; undefined when no attempt failed. */
export function failingAttempt(test: TestCase): Attempt | undefined {
  const failed = test.attempts.filter((attempt) => attempt.status !== 'passed' && attempt.status !== 'skipped');
  if (test.status === 'failed') return failed.findLast((attempt) => attempt.errors.length > 0) ?? failed.at(-1) ?? test.attempts.at(-1);
  return isFlakyInRun(test) ? failed[0] : undefined;
}

/** What went wrong in a failed or flaky test; null for every other test. */
export function describeTest(test: TestCase): FailureDescription | null {
  const attempt = failingAttempt(test);
  return attempt === undefined ? null : describeFailure(attempt.errors, attempt.status);
}

/** FNV-1a, 32 bits, as 8 hex digits: a short stable id for a fingerprint. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Every problem of a run: most failed tests first, then most flaky tests, then by title. */
export function groupProblems(run: PlaywrightRun): Problem[] {
  const groups = new Map<string, { description: FailureDescription; failed: TestCase[]; flaky: TestCase[] }>();
  for (const test of [...run.tests].sort(compareTests)) {
    const description = describeTest(test);
    if (description === null) continue;
    const group = groups.get(description.fingerprint) ?? { description, failed: [], flaky: [] };
    (test.status === 'failed' ? group.failed : group.flaky).push(test);
    groups.set(description.fingerprint, group);
  }
  return [...groups]
    .map(([fingerprint, { description, failed, flaky }]) => ({ id: shortHash(fingerprint), kind: description.kind, title: description.headline, failed, flaky }))
    .sort((a, b) => b.failed.length - a.failed.length || b.flaky.length - a.flaky.length || compareStrings(a.title, b.title) || compareStrings(a.id, b.id));
}
