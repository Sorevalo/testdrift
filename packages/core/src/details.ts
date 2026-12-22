// What a person needs to understand one test: errors in full, steps,
// attachments, and console output. Verdicts never depend on it. Errors are
// always read; the rest only with `ParseReportOptions.details`, because
// `testdrift check` neither needs nor prints it (AGENTS.md §7.5).
//
// Playwright changes these fields between versions, so they are read
// leniently: a missing or oddly typed value is left out instead of rejecting
// the report. Sizes are capped.
import { keepColours, stripAnsi } from './ansi.js';
import { decodeBase64 } from './base64.js';
import { getOwn, isJsonObject, type JsonObject } from './json.js';
import { parseIsoTime } from './time.js';
import { decodeUtf8Strict } from './utf8.js';

export interface SourceLocation {
  /** Relative to Playwright's root directory when the report allows it, with `/` separators. */
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

/** One error of an attempt, as Playwright formatted it. */
export interface AttemptError {
  /** Full text. Colour sequences are kept; it may end with a code frame and a stack. */
  readonly message: string;
  /** Code frame, when the report stores it separately from the message. */
  readonly snippet: string | null;
  readonly location: SourceLocation | null;
}

export interface TestStep {
  readonly title: string;
  /** What the step acted on, for example a locator (Playwright 1.6x HTML reports). */
  readonly subtitle: string | null;
  readonly durationMs: number;
  /** Start, in milliseconds since the epoch. */
  readonly startMs: number | null;
  readonly location: SourceLocation | null;
  readonly error: string | null;
  /** How many identical consecutive steps this entry stands for. */
  readonly count: number;
  readonly skipped: boolean;
  readonly steps: readonly TestStep[];
}

export interface Attachment {
  readonly name: string;
  readonly contentType: string;
  /** Path as the report gives it: absolute in a JSON report, `data/<file>` in an HTML report. */
  readonly path: string | null;
  /** Inline text of a text attachment. */
  readonly text: string | null;
  /** Inline base64 content of any other attachment. */
  readonly base64: string | null;
}

export interface AttemptDetails {
  readonly steps: readonly TestStep[];
  readonly attachments: readonly Attachment[];
  readonly stdout: string;
  readonly stderr: string;
}

export const MAX_ERROR_CHARS = 20_000;
export const MAX_ERRORS_PER_ATTEMPT = 10;
export const MAX_STEPS_PER_ATTEMPT = 3000;
export const MAX_STEP_DEPTH = 32;
export const MAX_ATTACHMENTS_PER_ATTEMPT = 200;
export const MAX_TEXT_ATTACHMENT_CHARS = 200_000;
export const MAX_CONSOLE_CHARS = 100_000;

function stringOf(object: JsonObject, key: string): string | null {
  const value = getOwn(object, key);
  return typeof value === 'string' ? value : null;
}

function numberOf(object: JsonObject, key: string): number | null {
  const value = getOwn(object, key);
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function listOf(object: JsonObject, key: string): readonly unknown[] {
  const value = getOwn(object, key);
  return Array.isArray(value) ? value : [];
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… (${String(text.length - max)} more characters)` : text;
}

/** Keeps the end of console output: the last lines are the ones next to the failure. */
function keepEnd(text: string, max: number): string {
  return text.length > max ? `(${String(text.length - max)} earlier characters left out) …\n${text.slice(text.length - max)}` : text;
}

function posix(path: string): string {
  return path.replaceAll('\\', '/');
}

/**
 * Whether a root directory can be cut out of paths. A run that the TestDrift
 * reporter saved names its root relative to the report; the paths in it are
 * relative to the root already, and `../pages/cart.ts` has to stay that way.
 */
export function isAbsoluteDir(dir: string | null): dir is string {
  return dir !== null && /^(?:[\\/]|[A-Za-z]:)/.test(dir);
}

/** A path relative to `rootDir`; unchanged when it lies outside or `rootDir` is unknown. */
export function relativeTo(rootDir: string | null, file: string): string {
  const path = posix(file);
  if (!isAbsoluteDir(rootDir)) return path;
  const root = posix(rootDir).replace(/\/+$/, '');
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

export function readLocation(value: unknown, rootDir: string | null): SourceLocation | null {
  if (!isJsonObject(value)) return null;
  const file = stringOf(value, 'file');
  const line = numberOf(value, 'line');
  if (file === null || file === '' || line === null || line < 1) return null;
  return { file: relativeTo(rootDir, file), line: Math.floor(line), column: Math.floor(numberOf(value, 'column') ?? 0) };
}

/** Start time: ISO text or milliseconds since the epoch. */
export function readTime(object: JsonObject, key: string): number | null {
  const text = stringOf(object, key);
  return text === null ? numberOf(object, key) : parseIsoTime(text);
}

/**
 * The errors of an attempt. `errors` holds strings (HTML reports up to
 * Playwright 1.54) or objects; a JSON report also has `error`, used when
 * `errors` is missing.
 */
export function readErrors(result: JsonObject, rootDir: string | null): AttemptError[] {
  const listed = listOf(result, 'errors');
  const single = getOwn(result, 'error');
  const source = listed.length > 0 ? listed : single === undefined ? [] : [single];
  const errors: AttemptError[] = [];
  for (const value of source.slice(0, MAX_ERRORS_PER_ATTEMPT)) {
    if (typeof value === 'string') {
      errors.push({ message: cut(keepColours(value), MAX_ERROR_CHARS), snippet: null, location: null });
      continue;
    }
    if (!isJsonObject(value)) continue;
    const snippet = stringOf(value, 'snippet');
    errors.push({
      message: cut(keepColours(stringOf(value, 'message') ?? stringOf(value, 'value') ?? ''), MAX_ERROR_CHARS),
      snippet: snippet === null ? null : cut(stripAnsi(snippet), MAX_ERROR_CHARS),
      location: readLocation(getOwn(value, 'location'), rootDir),
    });
  }
  return errors;
}

interface StepBudget {
  left: number;
}

function readSteps(values: readonly unknown[], rootDir: string | null, depth: number, budget: StepBudget): TestStep[] {
  const steps: TestStep[] = [];
  if (depth > MAX_STEP_DEPTH) return steps;
  for (const value of values) {
    if (budget.left <= 0) break;
    if (!isJsonObject(value)) continue;
    budget.left--;
    const error = getOwn(value, 'error');
    const errorText = typeof error === 'string' ? error : isJsonObject(error) ? stringOf(error, 'message') : null;
    steps.push({
      title: cut(stripAnsi(stringOf(value, 'title') ?? ''), 2000),
      subtitle: stringOf(value, 'subtitle'),
      durationMs: numberOf(value, 'duration') ?? 0,
      startMs: readTime(value, 'startTime'),
      location: readLocation(getOwn(value, 'location'), rootDir),
      error: errorText === null ? null : cut(keepColours(errorText), MAX_ERROR_CHARS),
      count: Math.max(1, Math.floor(numberOf(value, 'count') ?? 1)),
      skipped: getOwn(value, 'skipped') === true,
      steps: readSteps(listOf(value, 'steps'), rootDir, depth + 1, budget),
    });
  }
  return steps;
}

/** True for content a person can read as text. */
export function isTextType(contentType: string): boolean {
  return contentType.startsWith('text/') || contentType.startsWith('application/json') || contentType.startsWith('application/xml');
}

class NotText extends Error {}

/** Decodes base64 UTF-8 text; null when it is not valid. */
function decodeText(base64: string): string | null {
  const fail = (): never => {
    throw new NotText();
  };
  try {
    return decodeUtf8Strict(decodeBase64(base64, 0, base64.length, fail), fail);
  } catch (error) {
    if (error instanceof NotText) return null;
    throw error;
  }
}

/** JSON reports store console output as `{ text }` or `{ buffer }` chunks. */
function consoleText(values: readonly unknown[]): string {
  const parts: string[] = [];
  for (const value of values) {
    if (typeof value === 'string') parts.push(value);
    else if (isJsonObject(value)) parts.push(stringOf(value, 'text') ?? decodeText(stringOf(value, 'buffer') ?? '') ?? '');
  }
  return keepEnd(keepColours(parts.join('')), MAX_CONSOLE_CHARS);
}

/**
 * Steps, attachments, and console output of an attempt.
 * @param base64Bodies whether attachment bodies are base64 (JSON reports) or plain text (HTML reports)
 */
export function readDetails(result: JsonObject, rootDir: string | null, base64Bodies: boolean): AttemptDetails {
  const attachments: Attachment[] = [];
  let htmlStdout = '';
  let htmlStderr = '';
  for (const value of listOf(result, 'attachments')) {
    if (!isJsonObject(value) || attachments.length >= MAX_ATTACHMENTS_PER_ATTEMPT) continue;
    const name = stringOf(value, 'name') ?? 'attachment';
    const contentType = stringOf(value, 'contentType') ?? 'application/octet-stream';
    const body = stringOf(value, 'body');
    // HTML reports store console output as text attachments.
    if (!base64Bodies && body !== null && (name === 'stdout' || name === 'stderr')) {
      if (name === 'stdout') htmlStdout += body;
      else htmlStderr += body;
      continue;
    }
    const path = stringOf(value, 'path');
    let text: string | null = null;
    let base64: string | null = null;
    if (body !== null) {
      text = base64Bodies ? (isTextType(contentType) ? decodeText(body) : null) : body;
      if (text === null) base64 = body;
      else text = cut(keepColours(text), MAX_TEXT_ATTACHMENT_CHARS);
    }
    attachments.push({ name: cut(stripAnsi(name), 500), contentType, path: path === null ? null : posix(path), text, base64 });
  }
  return {
    steps: readSteps(listOf(result, 'steps'), rootDir, 0, { left: MAX_STEPS_PER_ATTEMPT }),
    attachments,
    stdout: consoleText(base64Bodies ? listOf(result, 'stdout') : [htmlStdout]),
    stderr: consoleText(base64Bodies ? listOf(result, 'stderr') : [htmlStderr]),
  };
}
