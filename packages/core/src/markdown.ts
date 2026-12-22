// The pull request summary: what happened, why, and how to run it again. The
// numbers and the policy rules come after the problems, because the reader
// wants to know what to do first.
import { rerunCommand } from './commands.js';
import type { RunComparison } from './compare.js';
import type { Evaluation, TriggeredRule } from './evaluate.js';
import { formatDuration, formatOptionalDuration, formatPercent, formatSignedDuration, formatSignedPercent } from './format.js';
import { compareTests, isExecuted, isSkippedWithoutReason, latencyMs, testLabel, type RunMetrics, type TestRef } from './metrics.js';
import type { Problem } from './problems.js';
import type { PlaywrightRun, TestCase } from './report.js';
import { describeRun } from './summary.js';

export interface MarkdownInput {
  readonly run: PlaywrightRun;
  readonly metrics: RunMetrics;
  /** The causes behind failed and flaky tests, biggest first. */
  readonly problems: readonly Problem[];
  readonly evaluation: Evaluation;
  readonly comparison?: RunComparison | undefined;
}

/** The rendered Markdown is always shorter than this many characters. */
export const MAX_MARKDOWN_CHARS = 60_000;
/** Longest piece of input text (a test label) rendered before it is cut with "…". */
export const MAX_LABEL_CHARS = 300;
const MAX_LISTED = 20;
/** Tests named under one problem; the report has the rest. */
const MAX_TESTS_PER_PROBLEM = 5;
const MAX_COMMAND_CHARS = 1000;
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
    `| Worker restarts (usually after failures) | ${metrics.workerRestarts === null ? 'n/a (not recorded in HTML reports)' : String(metrics.workerRestarts)} |`,
  ];
}

/** One line per test, with the projects it failed in side by side. */
function groupedLabels(tests: readonly TestCase[]): string[] {
  const projects = new Map<string, string[]>();
  for (const test of tests) {
    const place = [test.file, ...test.titlePath].join(' › ');
    projects.set(place, [...(projects.get(place) ?? []), test.projectName]);
  }
  return [...projects].map(([place, names]) => {
    const named = names.filter((name) => name !== '');
    return escapeMarkdown(named.length === 0 ? place : `${place} [${named.join(', ')}]`);
  });
}

function problemList(problems: readonly Problem[], testsOf: (problem: Problem) => readonly TestCase[], isNew: ReadonlySet<string>): string[] {
  const lines: string[] = [];
  problems.slice(0, MAX_LISTED).forEach((problem, index) => {
    const tests = testsOf(problem);
    const fresh = tests.filter((test) => isNew.has(test.id)).length;
    const newness = fresh === 0 ? '' : fresh === tests.length ? ', new' : `, ${String(fresh)} new`;
    lines.push(`${String(index + 1)}. **${escapeMarkdown(problem.title)}** (${plural(tests.length, 'test')}${newness})`);
    const labels = groupedLabels(tests);
    for (const label of labels.slice(0, MAX_TESTS_PER_PROBLEM)) lines.push(`   - ${label}`);
    if (labels.length > MAX_TESTS_PER_PROBLEM) lines.push(`   - …and ${String(labels.length - MAX_TESTS_PER_PROBLEM)} more`);
  });
  if (problems.length > MAX_LISTED) lines.push('', `…and ${plural(problems.length - MAX_LISTED, 'more problem')}`);
  return lines;
}

/**
 * A command to paste into a terminal. File and project names are untrusted, so
 * one with anything that could end the code block, or read as something else
 * than a command, is left out.
 */
function rerunSection(tests: readonly TestCase[]): string[] {
  const command = rerunCommand(tests.map((test) => ({ file: test.file, line: test.line, project: test.projectName })));
  if (command.length > MAX_COMMAND_CHARS || !/^[\w ./:=+,%()[\]'\\-]+$/.test(command)) return [];
  return ['', 'Run the failed tests again:', '', '```sh', command, '```'];
}

function problemSections(problems: readonly Problem[], comparison: RunComparison | undefined): string[] {
  const failing = problems.filter((problem) => problem.failed.length > 0);
  const flaky = problems.filter((problem) => problem.failed.length === 0);
  const refs = [...(comparison?.newFailures ?? []), ...(comparison?.newFlaky ?? [])];
  const isNew = new Set(refs.map((test) => test.id));
  const lines: string[] = [];
  if (failing.length > 0) {
    lines.push('', `### ${failing.length === 1 ? 'The problem to fix' : `${String(failing.length)} problems to fix`}`, '', ...problemList(failing, (problem) => problem.failed, isNew));
    lines.push(...rerunSection(failing.flatMap((problem) => problem.failed)));
  }
  if (flaky.length > 0) lines.push('', '### Passed only on a retry', '', ...problemList(flaky, (problem) => problem.flaky, isNew));
  return lines;
}

function capped(items: readonly string[]): string[] {
  const lines = items.slice(0, MAX_LISTED).map((item) => `- ${item}`);
  if (items.length > MAX_LISTED) lines.push(`- …and ${String(items.length - MAX_LISTED)} more`);
  return lines;
}

/** The tests behind rules that no problem names. A failed test is slow because it waited, so it is not listed again. */
function findings(run: PlaywrightRun, evaluation: Evaluation, comparison: RunComparison | undefined): string[] {
  const failed = new Set(run.tests.filter((test) => test.status === 'failed').map((test) => test.id));
  const lines: string[] = [];
  for (const rule of evaluation.rules) {
    if (rule.id === 'failOn.skippedWithoutReason') {
      lines.push('', '### Skipped without a reason', '', ...capped(groupedLabels(run.tests.filter(isSkippedWithoutReason).sort(compareTests))));
    } else if (rule.id === 'warnOn.p95DurationMs') {
      const slow = run.tests.filter((test) => isExecuted(test) && !failed.has(test.id) && latencyMs(test) > Number(rule.threshold)).sort((a, b) => latencyMs(b) - latencyMs(a) || compareTests(a, b));
      if (slow.length > 0) lines.push('', '### Slow tests', '', ...capped(slow.map((test) => `${escapeMarkdown(testLabel(test))}: ${formatDuration(latencyMs(test))}`)));
    } else if (rule.id === 'compare.warnOn.p95Regression') {
      const slower = (comparison?.slowerTests ?? []).filter((change) => change.deltaMs > Number(rule.threshold) && !failed.has(change.test.id));
      if (slower.length > 0) lines.push('', '### Slower than in the baseline', '', ...capped(slower.map((change) => `${escapeMarkdown(change.test.label)}: ${formatDuration(change.baselineMs)} → ${formatDuration(change.currentMs)}`)));
    }
  }
  return lines;
}

function policySection(evaluation: Evaluation): string[] {
  if (evaluation.rules.length === 0) return [];
  const row = ({ level, id, message }: TriggeredRule): string => `| ${level} | ${message} | \`${id}\` |`;
  return ['', '### Policy', '', '| Level | Finding | Rule |', '| --- | --- | --- |', ...evaluation.rules.map(row)];
}

/** A run with a missing shard can look better than it is. */
function incompleteNote({ info }: PlaywrightRun): string[] {
  const { missingShards } = info;
  if (missingShards.length === 0) return [];
  return ['', `**This run is not complete: ${missingShards.length === 1 ? 'shard' : 'shards'} ${missingShards.join(', ')} ${missingShards.length === 1 ? 'has' : 'have'} no report here.**`];
}

function compareSection(comparison: RunComparison): string[] {
  const { p95 } = comparison;
  const change =
    p95.deltaMs === null ? 'n/a' : `${formatSignedDuration(p95.deltaMs)}${p95.deltaPct === null ? '' : ` (${formatSignedPercent(p95.deltaPct)})`}`;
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

function outlierSection(run: PlaywrightRun, metrics: RunMetrics): string[] {
  const failed = new Set(run.tests.filter((test) => test.status === 'failed').map((test) => test.id));
  const outliers = metrics.slowOutliers.filter((outlier) => !failed.has(outlier.test.id));
  if (outliers.length === 0) return [];
  const items = outliers.map((outlier) => `${escapeMarkdown(outlier.test.label)}: ${formatDuration(outlier.latencyMs)} (file median ${formatDuration(outlier.fileMedianMs)})`);
  return ['', '### Slow outliers (informational)', '', 'Slower than 3 × the median of their file and than 2 s.', '', ...capped(items)];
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
export function renderMarkdown({ run, metrics, problems, evaluation, comparison }: MarkdownInput): string {
  const lines = [
    `## TestDrift verdict: ${evaluation.verdict}`,
    '',
    `${describeRun(run, problems)}${evaluation.rules.length === 0 ? ' No policy rule triggered.' : ''}`,
    ...incompleteNote(run),
    ...problemSections(problems, comparison),
    ...findings(run, evaluation, comparison),
    ...policySection(evaluation),
    ...(comparison ? compareSection(comparison) : []),
    '',
    '### Numbers',
    '',
    ...summaryRows(metrics),
    ...outlierSection(run, metrics),
    '',
    '---',
    '',
    '_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._',
  ];
  return truncate(lines);
}
