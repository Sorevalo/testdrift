import { compareRuns, type RunComparison } from './compare.js';
import { evaluatePolicy, type Evaluation } from './evaluate.js';
import { renderMarkdown } from './markdown.js';
import { computeMetrics, type RunMetrics } from './metrics.js';
import { DEFAULT_POLICY, parsePolicy, type Policy } from './policy.js';
import { parseReport } from './detect.js';
import { groupProblems, type Problem } from './problems.js';
import type { PlaywrightRun } from './report.js';

export interface AnalyzeInput {
  /** The Playwright JSON (`--reporter=json`) or HTML (`index.html`) report of the run to judge; the format is detected from the content. */
  readonly reportText: string;
  /** Optional baseline report, JSON or HTML; enables the compare rules. */
  readonly baselineText?: string | undefined;
  /** Optional policy JSON; omitted values use {@link DEFAULT_POLICY}. */
  readonly policyText?: string | undefined;
  /** Also read steps, attachments, and console output of the judged report, for the report viewer. The verdict and the Markdown do not change. */
  readonly details?: boolean | undefined;
}

export interface AnalyzedRun {
  readonly run: PlaywrightRun;
  readonly metrics: RunMetrics;
}

export interface Analysis {
  readonly policy: Policy;
  readonly current: AnalyzedRun;
  readonly baseline: AnalyzedRun | null;
  readonly comparison: RunComparison | null;
  readonly evaluation: Evaluation;
  /** The causes behind the failed and flaky tests of the judged run, biggest first. */
  readonly problems: readonly Problem[];
  readonly markdown: string;
}

/**
 * Judges runs that are parsed already: measure, compare, evaluate, and render.
 * For a changed policy or a merged run; {@link analyzeReports} starts from text.
 */
export function analyzeRuns(run: PlaywrightRun, baselineRun: PlaywrightRun | null, policy: Policy): Analysis {
  const { minSampleForPercentiles } = policy.limits;
  const measure = (measured: PlaywrightRun): AnalyzedRun => ({ run: measured, metrics: computeMetrics(measured, { minSampleForPercentiles }) });
  const current = measure(run);
  const baseline = baselineRun === null ? null : measure(baselineRun);
  const comparison = baseline === null ? null : compareRuns(baseline.run, current.run, { minSampleForPercentiles });
  const evaluation = evaluatePolicy({ run: current.run, metrics: current.metrics, policy, comparison: comparison ?? undefined });
  const problems = groupProblems(run);
  const markdown = renderMarkdown({ run, metrics: current.metrics, problems, evaluation, comparison: comparison ?? undefined });
  return { policy, current, baseline, comparison, evaluation, problems, markdown };
}

/**
 * The whole pipeline in one call, shared by the CLI and the web app so both
 * produce identical verdicts and Markdown: parse the policy, parse the report
 * (and baseline), and judge them. Every input problem is a ParseError.
 */
export function analyzeReports(input: AnalyzeInput): Analysis {
  const policy = input.policyText === undefined ? DEFAULT_POLICY : parsePolicy(input.policyText);
  const { maxReportBytes } = policy.limits;
  const run = parseReport(input.reportText, { maxReportBytes, subject: 'report', details: input.details ?? false });
  const baseline = input.baselineText === undefined ? null : parseReport(input.baselineText, { maxReportBytes, subject: 'baseline report' });
  return analyzeRuns(run, baseline, policy);
}
