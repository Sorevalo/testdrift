import type { RunComparison } from './compare.js';
import type { Evaluation, TriggeredRule } from './evaluate.js';
import { formatDuration, formatOptionalDuration, formatPercent } from './format.js';
import type { RunMetrics, TestRef } from './metrics.js';

export interface MarkdownInput {
  readonly metrics: RunMetrics;
  readonly evaluation: Evaluation;
  readonly comparison?: RunComparison | undefined;
}

/** The rendered Markdown is always shorter than this many characters. */
export const MAX_MARKDOWN_CHARS = 60_000;
/** Longest piece of input text (a test label) rendered before it is cut with "…". */
export const MAX_LABEL_CHARS = 300;
const MAX_LISTED = 20;
const TRUNCATION_RESERVE = 200;

const ZERO_WIDTH_SPACE = '\u200B';
// C0 and C1 controls, DEL, line and paragraph separators, and bidirectional
// formatting characters (which can make text read differently than it is).
// eslint-disable-next-line no-control-regex -- the point is to match control characters.
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const MARKDOWN_PUNCTUATION = /[\\`*_{}[\]()#!|~$]/g;

/** Cuts text to at most `max` UTF-16 code units without splitting a surrogate pair. */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max - 1;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--;
  return `${text.slice(0, end)}…`;
}

/**
 * Makes untrusted text (test titles, file names, project names) safe to embed
 * in GitHub-flavoured Markdown: one line, no HTML, no Markdown syntax, no
 * links, images, or autolinks, and no @mentions (U+200B after every `@`).
 */
export function escapeMarkdown(text: string): string {
  return cutText(text.replace(UNSAFE_CHARACTERS, ' '), MAX_LABEL_CHARS)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(MARKDOWN_PUNCTUATION, (character) => `\\${character}`)
    .replaceAll('@', `@${ZERO_WIDTH_SPACE}`)
    .replaceAll('://', `:${ZERO_WIDTH_SPACE}//`)
    .replace(/www\./gi, (match) => `${match.slice(0, 3)}${ZERO_WIDTH_SPACE}.`);
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}

function formatRuleValue(rule: TriggeredRule, value: number | boolean, role: 'observed' | 'threshold'): string {
  if (typeof value === 'boolean') {
    if (role === 'threshold') return value ? 'enabled' : 'disabled';
    return value ? 'yes' : 'no';
  }
  switch (rule.unit) {
    case 'share':
      return formatPercent(value);
    case 'ms':
      return formatDuration(value);
    case 'tests':
    case 'flag':
      return String(value);
  }
}

function formatSigned(ms: number): string {
  return ms < 0 ? `-${formatDuration(-ms)}` : `+${formatDuration(ms)}`;
}

function testList(tests: readonly TestRef[], moreTests: number): string[] {
  const lines = tests.map((test) => `- ${escapeMarkdown(test.label)}`);
  if (moreTests > 0) lines.push(`- …and ${String(moreTests)} more`);
  return lines;
}

function summaryRows(metrics: RunMetrics): string[] {
  const percentiles =
    metrics.p50Ms === null || metrics.p95Ms === null
      ? `n/a (needs at least ${String(metrics.minSampleForPercentiles)} executed tests)`
      : `${formatOptionalDuration(metrics.p50Ms)} · ${formatOptionalDuration(metrics.p95Ms)}`;
  return [
    '| Metric | Value |',
    '| --- | --- |',
    `| Tests | ${String(metrics.total)} (${String(metrics.executed)} executed, ${String(metrics.skipped)} skipped) |`,
    `| Passed · failed · flaky in this run | ${String(metrics.passed)} · ${String(metrics.failed)} · ${String(metrics.flaky)} |`,
    `| Skipped without reason | ${String(metrics.skippedWithoutReason)} |`,
    `| Retried | ${String(metrics.retried)} (${formatPercent(metrics.retriedShare)} of executed) |`,
    `| P50 · P95 latency (last attempt) | ${percentiles} |`,
    `| CI time (all attempts) | ${formatDuration(metrics.ciTimeMs)} |`,
    `| Wall time | ${formatDuration(metrics.wallTimeMs)} |`,
    `| Worker restarts (usually after failures) | ${String(metrics.workerRestarts)} |`,
  ];
}

function ruleSections(evaluation: Evaluation): string[] {
  if (evaluation.rules.length === 0) return [];
  const lines = ['', '### Triggered rules', '', '| Level | Rule | Observed | Threshold |', '| --- | --- | --- | --- |'];
  for (const rule of evaluation.rules) {
    lines.push(`| ${rule.level} | \`${rule.id}\` | ${formatRuleValue(rule, rule.observed, 'observed')} | ${formatRuleValue(rule, rule.threshold, 'threshold')} |`);
  }
  for (const rule of evaluation.rules) {
    lines.push('', `#### ${rule.level} · \`${rule.id}\``, '', rule.message);
    if (rule.tests.length > 0) lines.push('', ...testList(rule.tests, rule.moreTests));
  }
  return lines;
}

function compareSection(comparison: RunComparison): string[] {
  const { p95 } = comparison;
  const change =
    p95.deltaMs === null ? 'n/a' : `${formatSigned(p95.deltaMs)}${p95.deltaPct === null ? '' : ` (${p95.deltaPct >= 0 ? '+' : ''}${p95.deltaPct.toFixed(1)}%)`}`;
  const lines = [
    '',
    '### Compare with baseline',
    '',
    '| Metric | Baseline | Current | Change |',
    '| --- | --- | --- | --- |',
    `| P95 latency (last attempt) | ${formatOptionalDuration(p95.baselineMs)} | ${formatOptionalDuration(p95.currentMs)} | ${change} |`,
    '',
    `In both runs: ${String(comparison.inBoth)} · added: ${String(comparison.added.length)} · removed: ${String(comparison.removed.length)} · new failures: ${String(comparison.newFailures.length)} · new flaky: ${String(comparison.newFlaky.length)}`,
  ];
  const lists: [string, readonly TestRef[]][] = [
    ['Added tests', comparison.added],
    ['Removed tests', comparison.removed],
  ];
  for (const [title, tests] of lists) {
    if (tests.length === 0) continue;
    lines.push('', `#### ${title}`, '', ...testList(tests.slice(0, MAX_LISTED), Math.max(0, tests.length - MAX_LISTED)));
  }
  return lines;
}

function outlierSection(metrics: RunMetrics): string[] {
  if (metrics.slowOutliers.length === 0) return [];
  const shown = metrics.slowOutliers.slice(0, MAX_LISTED);
  const lines = ['', '### Slow outliers (informational)', '', 'Slower than 3 × the median of their file and than 2 s.', ''];
  for (const outlier of shown) {
    lines.push(`- ${escapeMarkdown(outlier.test.label)}: ${formatDuration(outlier.latencyMs)} (file median ${formatDuration(outlier.fileMedianMs)})`);
  }
  const more = metrics.slowOutliers.length - shown.length;
  if (more > 0) lines.push(`- …and ${String(more)} more`);
  return lines;
}

/** Keeps whole lines until the budget is used, then appends "…and K more" (K = omitted non-empty lines). */
function truncate(lines: readonly string[]): string {
  const full = `${lines.join('\n')}\n`;
  if (full.length < MAX_MARKDOWN_CHARS) return full;
  const budget = MAX_MARKDOWN_CHARS - TRUNCATION_RESERVE;
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 > budget) break;
    kept.push(line);
    used += line.length + 1;
  }
  const omitted = lines.slice(kept.length).filter((line) => line.trim() !== '').length;
  return `${[...kept, '', `…and ${String(omitted)} more`].join('\n')}\n`;
}

/**
 * Renders the verdict as a GitHub-flavoured Markdown PR summary. Output
 * depends only on the input: identical input gives byte-identical Markdown.
 */
export function renderMarkdown({ metrics, evaluation, comparison }: MarkdownInput): string {
  const failCount = evaluation.rules.filter((rule) => rule.level === 'FAIL').length;
  const warnCount = evaluation.rules.length - failCount;
  const headline =
    evaluation.rules.length === 0
      ? 'No policy rule triggered.'
      : `${plural(failCount, 'FAIL rule')} and ${plural(warnCount, 'WARN rule')} triggered.`;
  const lines = [
    `## TestDrift verdict: ${evaluation.verdict}`,
    '',
    headline,
    '',
    ...summaryRows(metrics),
    ...ruleSections(evaluation),
    ...(comparison ? compareSection(comparison) : []),
    ...outlierSection(metrics),
    '',
    '---',
    '',
    '_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._',
  ];
  return truncate(lines);
}
