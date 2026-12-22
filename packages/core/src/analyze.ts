import { compareRuns, type RunComparison } from './compare.js';
import { evaluatePolicy, type Evaluation } from './evaluate.js';
import { renderMarkdown } from './markdown.js';
import { computeMetrics, type RunMetrics } from './metrics.js';
import { DEFAULT_POLICY, parsePolicy, type Policy } from './policy.js';
import { parseReport } from './detect.js';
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
  readonly markdown: string;
}

/**
 * The whole pipeline in one call, shared by the CLI and the web app so both
 * produce identical verdicts and Markdown: parse the policy, parse and measure
 * the report (and baseline), compare, evaluate, and render. Every input
 * problem is a ParseError.
 */
export function analyzeReports(input: AnalyzeInput): Analysis {
  const policy = input.policyText === undefined ? DEFAULT_POLICY : parsePolicy(input.policyText);
  const { maxReportBytes, minSampleForPercentiles } = policy.limits;
  const analyze = (text: string, subject: string, details: boolean): AnalyzedRun => {
    const run = parseReport(text, { maxReportBytes, subject, details });
    return { run, metrics: computeMetrics(run, { minSampleForPercentiles }) };
  };
  const current = analyze(input.reportText, 'report', input.details ?? false);
  const baseline = input.baselineText === undefined ? null : analyze(input.baselineText, 'baseline report', false);
  const comparison = baseline === null ? null : compareRuns(baseline.run, current.run, { minSampleForPercentiles });
  const evaluation = evaluatePolicy({ run: current.run, metrics: current.metrics, policy, comparison: comparison ?? undefined });
  const markdown = renderMarkdown({ metrics: current.metrics, evaluation, comparison: comparison ?? undefined });
  return { policy, current, baseline, comparison, evaluation, markdown };
}
