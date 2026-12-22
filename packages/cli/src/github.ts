// `--format github`: GitHub Actions workflow commands and the step summary
// (AGENTS.md §6). An annotation says why a test failed and points at the line,
// so it appears next to the code of the pull request; tests that fail for the
// same reason share one. Test titles, errors, and file names are untrusted, so
// every value placed in a workflow command is encoded; otherwise a title with
// a line break could start a command of its own.
import path from 'node:path';
import { buildTestDetails, findRootDir, formatDuration, latencyMs, rerunCommand, testLabel, type Analysis, type Evaluation, type Problem, type TestCase, type TriggeredRule } from '@sorevalo/testdrift-core';

/** At most this many `::error::` and this many `::warning::` commands. */
export const MAX_ANNOTATIONS_PER_LEVEL = 10;
/** The step summary is cut below this many UTF-8 bytes (GitHub allows 1 MiB per step). */
export const MAX_STEP_SUMMARY_BYTES = 512 * 1024;
/** Longest annotation message, in UTF-16 code units, before it is cut with "…". */
export const MAX_ANNOTATION_MESSAGE_CHARS = 1000;
/** GitHub cuts titles at 255 characters. */
export const MAX_ANNOTATION_TITLE_CHARS = 200;

type AnnotationLevel = 'error' | 'warning';

interface Annotation {
  readonly level: AnnotationLevel;
  readonly title: string;
  readonly message: string;
  /** Relative to the root of the repository, with `/`. */
  readonly place?: { readonly file: string; readonly line: number } | undefined;
}

export interface GithubOptions {
  /** `$GITHUB_WORKSPACE`, or the working directory: annotations name files relative to it. */
  readonly workspace: string;
}

/** Encodes a workflow command's message (`%`, CR, LF), like @actions/core. */
export function escapeData(value: string): string {
  return value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

/** Encodes a workflow command property value: as {@link escapeData}, plus `:` and `,`. */
export function escapeProperty(value: string): string {
  return escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');
}

/** Cuts text to at most `max` UTF-16 code units without splitting a surrogate pair. */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max - 1;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--;
  return `${text.slice(0, end)}…`;
}

function plural(count: number, singular: string): string {
  return `${String(count)} ${count === 1 ? singular : `${singular}s`}`;
}

/** `file:line` below the workspace; undefined when the report does not say where the project is, or it is elsewhere. */
function placeOf(file: string, line: number, rootDir: string | null, workspace: string): Annotation['place'] {
  if (rootDir === null) return undefined;
  const relative = path.relative(workspace, path.resolve(rootDir, file)).split(path.sep).join('/');
  return relative === '' || relative.startsWith('../') || path.isAbsolute(relative) ? undefined : { file: relative, line };
}

/** The line that failed, else the line of the test. */
function testPlace(test: TestCase, rootDir: string | null, workspace: string): Annotation['place'] {
  const failing = buildTestDetails(test, rootDir).attempts.flatMap((attempt) => attempt.errors.flatMap((error) => error.location ?? []));
  const [, file = test.file, line = String(test.line ?? 1)] = /^(.*):(\d+)$/.exec(failing.at(test.status === 'failed' ? -1 : 0) ?? '') ?? [];
  return placeOf(file, Number(line), rootDir, workspace);
}

function problemAnnotation(problem: Problem, tests: readonly TestCase[], level: AnnotationLevel, rootDir: string | null, workspace: string): Annotation {
  const [first, ...others] = tests;
  if (first === undefined) return { level, title: problem.title, message: problem.title };
  const lines = [
    problem.title,
    ...(others.length === 0 ? [] : [`The same in ${plural(others.length, 'more test')}: ${others.slice(0, 3).map(testLabel).join('; ')}${others.length > 3 ? '; …' : ''}`]),
    ...(level === 'error' ? [`Run again: ${rerunCommand(tests.map((test) => ({ file: test.file, line: test.line, project: test.projectName })))}`] : []),
  ];
  return { level, title: `${level === 'error' ? 'Failed' : 'Flaky'}: ${testLabel(first)}`, message: lines.join('\n'), place: testPlace(first, rootDir, workspace) };
}

/** Rules about failed and flaky tests; their tests are annotated with the cause instead of the rule. */
const PROBLEM_RULES: Readonly<Partial<Record<TriggeredRule['id'], 'failed' | 'flaky'>>> = {
  'failOn.failedTests': 'failed',
  'compare.failOn.newFailures': 'failed',
  'warnOn.flakyTests': 'flaky',
  'compare.warnOn.newFlaky': 'flaky',
};

/** The tests that the triggered rules are about: all failed ones, or only the new failures when the policy allows the others. */
function testsInQuestion(analysis: Analysis, about: 'failed' | 'flaky'): (test: TestCase) => boolean {
  const triggered = new Set(analysis.evaluation.rules.map((rule) => rule.id));
  if (triggered.has(about === 'failed' ? 'failOn.failedTests' : 'warnOn.flakyTests')) return () => true;
  const fresh = new Set((about === 'failed' ? analysis.comparison?.newFailures : analysis.comparison?.newFlaky)?.map((test) => test.id));
  return (test) => fresh.has(test.id);
}

/** How long a test that a P95 rule names took, and before that in the baseline. */
function slowness(test: TestCase, analysis: Analysis): string {
  const before = analysis.comparison?.slowerTests.find((change) => change.test.id === test.id)?.baselineMs;
  return `${before === undefined ? '' : `${formatDuration(before)} → `}${formatDuration(latencyMs(test))}`;
}

/** One annotation per cause, per unexplained skip, per slow test, and per other rule about the run, in rule order. */
function annotationsOf(analysis: Analysis, workspace: string): Annotation[] {
  const { run } = analysis.current;
  const rootDir = findRootDir(run);
  const testById = new Map(run.tests.map((test) => [test.id, test]));
  const at = (test: TestCase | undefined): Annotation['place'] => (test === undefined ? undefined : placeOf(test.file, test.line ?? 1, rootDir, workspace));
  const annotations: Annotation[] = [];
  const done = new Set<string>();
  for (const rule of analysis.evaluation.rules) {
    const level: AnnotationLevel = rule.level === 'FAIL' ? 'error' : 'warning';
    const about = PROBLEM_RULES[rule.id];
    if (about !== undefined) {
      if (done.has(about)) continue;
      done.add(about);
      const inQuestion = testsInQuestion(analysis, about);
      const causes = analysis.problems.flatMap((problem) => {
        const tests = problem[about].filter(inQuestion);
        return tests.length === 0 ? [] : [problemAnnotation(problem, tests, level, rootDir, workspace)];
      });
      // Without an attempt that failed there is no cause to name, only the rule.
      annotations.push(...(causes.length > 0 ? causes : [{ level, title: `TestDrift ${rule.id}`, message: rule.message }]));
    } else if (rule.id === 'failOn.skippedWithoutReason') {
      for (const ref of rule.tests) {
        annotations.push({ level, title: `Skipped without a reason: ${ref.label}`, message: "Say why, for example test.skip(true, 'SHOP-123: waits for the new checkout').", place: at(testById.get(ref.id)) });
      }
      // The rule names its first tests only; the rest still count.
      for (let more = 0; more < rule.moreTests; more++) annotations.push({ level, title: 'Skipped without a reason', message: rule.message });
    } else {
      // A failed test is slow because it waited; its cause is annotated already.
      const slow = rule.unit === 'ms' ? rule.tests.flatMap((ref) => testById.get(ref.id) ?? []).filter((test) => test.status !== 'failed') : [];
      for (const test of slow) annotations.push({ level, title: `Slow: ${testLabel(test)}`, message: `Took ${slowness(test, analysis)}. ${rule.message}`, place: at(test) });
      if (slow.length === 0) annotations.push({ level, title: `TestDrift ${rule.id}`, message: rule.message });
    }
  }
  return annotations;
}

function formatCommand({ level, title, message, place }: Annotation): string {
  const properties = [...(place === undefined ? [] : [`file=${escapeProperty(place.file)}`, `line=${String(place.line)}`]), `title=${escapeProperty(cutText(title, MAX_ANNOTATION_TITLE_CHARS))}`];
  return `::${level} ${properties.join(',')}::${escapeData(cutText(message, MAX_ANNOTATION_MESSAGE_CHARS))}`;
}

function summaryLine(evaluation: Evaluation, shown: Record<AnnotationLevel, number>, total: Record<AnnotationLevel, number>): string {
  const failRules = evaluation.rules.filter((rule) => rule.level === 'FAIL').length;
  const warnRules = evaluation.rules.length - failRules;
  const head = `TestDrift verdict: ${evaluation.verdict}.`;
  if (evaluation.rules.length === 0) return `${head} No policy rule triggered.`;
  const counts = `${plural(failRules, 'FAIL rule')} and ${plural(warnRules, 'WARN rule')} triggered`;
  const capped = shown.error < total.error || shown.warning < total.warning;
  const parts = (['error', 'warning'] as const)
    .filter((level) => total[level] > 0)
    .map((level) => `${String(shown[level])} of ${plural(total[level], level)}`);
  const annotated = `annotated ${parts.join(' and ')}`;
  return capped
    ? `${head} ${counts}; ${annotated} (at most ${String(MAX_ANNOTATIONS_PER_LEVEL)} per level), see the Markdown summary for the rest.`
    : `${head} ${counts}; ${annotated}.`;
}

/**
 * Renders the workflow commands: at most {@link MAX_ANNOTATIONS_PER_LEVEL}
 * `::error` lines (FAIL rules) and as many `::warning` lines (WARN rules), in
 * rule order, followed by one plain summary line.
 */
export function renderGithub(analysis: Analysis, { workspace }: GithubOptions): string {
  const annotations = annotationsOf(analysis, workspace);
  const ofLevel = (level: AnnotationLevel): Annotation[] => annotations.filter((annotation) => annotation.level === level);
  const [errors, warnings] = [ofLevel('error'), ofLevel('warning')];
  const [shownErrors, shownWarnings] = [errors.slice(0, MAX_ANNOTATIONS_PER_LEVEL), warnings.slice(0, MAX_ANNOTATIONS_PER_LEVEL)];
  const lines = [...shownErrors, ...shownWarnings].map(formatCommand);
  lines.push(summaryLine(analysis.evaluation, { error: shownErrors.length, warning: shownWarnings.length }, { error: errors.length, warning: warnings.length }));
  return `${lines.join('\n')}\n`;
}

/**
 * The Markdown for `$GITHUB_STEP_SUMMARY`, cut at a line boundary below
 * `maxBytes` UTF-8 bytes with a final "…and K more" line. Core already keeps
 * the Markdown far below the default limit; this is the backstop.
 */
export function capStepSummary(markdown: string, maxBytes = MAX_STEP_SUMMARY_BYTES): string {
  const encoder = new TextEncoder();
  if (encoder.encode(markdown).byteLength < maxBytes) return markdown;
  const lines = markdown.replace(/\n$/, '').split('\n');
  const reserve = 64;
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const size = encoder.encode(line).byteLength + 1;
    if (used + size > maxBytes - reserve) break;
    kept.push(line);
    used += size;
  }
  const omitted = lines.slice(kept.length).filter((line) => line.trim() !== '').length;
  return `${[...kept, '', `…and ${String(omitted)} more`].join('\n')}\n`;
}
