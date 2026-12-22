// The run in one or two sentences: the first thing the pull request summary
// and the report say.
import { formatDuration } from './format.js';
import { isExecuted, isFlakyInRun, isSkippedWithoutReason } from './metrics.js';
import type { Problem } from './problems.js';
import type { PlaywrightRun } from './report.js';

function plural(count: number, singular: string): string {
  return `${String(count)} ${count === 1 ? singular : `${singular}s`}`;
}

/** What happened, in plain words, for example `14 of 46 tests failed, and they come down to 7 problems.` */
export function describeRun(run: PlaywrightRun, problems: readonly Problem[]): string {
  const total = run.tests.length;
  const executed = run.tests.filter(isExecuted).length;
  if (total === 0) return 'The report contains no tests, so nothing was checked.';
  if (executed === 0) return `${total === 1 ? 'The only test was' : `All ${String(total)} tests were`} skipped, so nothing was checked.`;
  const failed = run.tests.filter((test) => test.status === 'failed').length;
  const flaky = run.tests.filter((test) => test.status !== 'failed' && isFlakyInRun(test)).length;
  const causes = problems.filter((problem) => problem.failed.length > 0).length;
  const sentences: string[] = [];
  if (failed === 0) {
    const all = executed === 1 ? 'The test' : `All ${String(executed)} tests`;
    sentences.push(flaky === 0 ? `${all} passed in ${formatDuration(run.stats.durationMs)}.` : `${all} passed, ${String(flaky)} only on a retry.`);
  } else {
    sentences.push(`${String(failed)} of ${plural(executed, 'test')} failed${causes < failed ? `, and they come down to ${plural(causes, 'problem')}` : ''}.`);
    if (flaky > 0) sentences.push(`${String(flaky)} more passed only on a retry.`);
  }
  const unexplained = run.tests.filter(isSkippedWithoutReason).length;
  if (unexplained > 0) sentences.push(`${String(unexplained)} ${unexplained === 1 ? 'is' : 'are'} skipped without a reason.`);
  return sentences.join(' ');
}
