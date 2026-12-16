// `--format github`: GitHub Actions workflow commands and the step summary
// (AGENTS.md §6). Test titles and file names are untrusted, so every value
// placed in a workflow command is encoded; otherwise a title with a line break
// could start a command of its own.
import type { Analysis, Evaluation, TriggeredRule } from '@sorevalo/testdrift-core';

/** At most this many `::error::` and this many `::warning::` commands. */
export const MAX_ANNOTATIONS_PER_LEVEL = 10;
/** The step summary is cut below this many UTF-8 bytes (GitHub allows 1 MiB per step). */
export const MAX_STEP_SUMMARY_BYTES = 512 * 1024;
/** Longest annotation message, in UTF-16 code units, before it is cut with "…". */
export const MAX_ANNOTATION_MESSAGE_CHARS = 1000;

type AnnotationLevel = 'error' | 'warning';

interface Annotation {
  readonly level: AnnotationLevel;
  readonly title: string;
  readonly message: string;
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

function ruleAnnotations(rule: TriggeredRule): Annotation[] {
  const level: AnnotationLevel = rule.level === 'FAIL' ? 'error' : 'warning';
  const title = `TestDrift ${rule.id}`;
  if (rule.tests.length === 0) return [{ level, title, message: rule.message }];
  return rule.tests.map((test) => ({ level, title, message: `${test.label}: ${rule.message}` }));
}

/** How many annotations a rule stands for: one per offending test, listed or not, or one for the rule. */
function annotationCount(rule: TriggeredRule): number {
  return Math.max(1, rule.tests.length + rule.moreTests);
}

function formatCommand(annotation: Annotation): string {
  const message = cutText(annotation.message, MAX_ANNOTATION_MESSAGE_CHARS);
  return `::${annotation.level} title=${escapeProperty(annotation.title)}::${escapeData(message)}`;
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
export function renderGithub(analysis: Analysis): string {
  const { evaluation } = analysis;
  const annotations = evaluation.rules.flatMap(ruleAnnotations);
  const total: Record<AnnotationLevel, number> = { error: 0, warning: 0 };
  for (const rule of evaluation.rules) total[rule.level === 'FAIL' ? 'error' : 'warning'] += annotationCount(rule);
  const errors = annotations.filter((annotation) => annotation.level === 'error').slice(0, MAX_ANNOTATIONS_PER_LEVEL);
  const warnings = annotations.filter((annotation) => annotation.level === 'warning').slice(0, MAX_ANNOTATIONS_PER_LEVEL);
  const lines = [...errors, ...warnings].map(formatCommand);
  lines.push(summaryLine(evaluation, { error: errors.length, warning: warnings.length }, total));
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
