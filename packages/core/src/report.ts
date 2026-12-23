import { stripAnsi } from './ansi.js';
import { readDetails, readErrors, readTime, type AttemptDetails, type AttemptError } from './details.js';
import { ParseError } from './errors.js';
import { describeJsonType, getOwn, isJsonObject, parseJsonText, pathIndex, pathKey, type JsonObject } from './json.js';
import { DEFAULT_POLICY } from './policy.js';
import { parseIsoTime } from './time.js';

/** Normalized test status (AGENTS.md §7.2). */
export type TestStatus = 'passed' | 'failed' | 'flaky' | 'skipped';

/** Status of one attempt, as Playwright reports it. */
export type AttemptStatus = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';

export interface Annotation {
  readonly type: string;
  readonly description?: string;
}

/** One run of a test (Playwright: a result). Retries add attempts. */
export interface Attempt {
  readonly status: AttemptStatus;
  readonly durationMs: number;
  readonly retry: number;
  readonly workerIndex: number;
  /** Parallel slot of the worker; null for HTML reports, which do not record it. */
  readonly parallelIndex: number | null;
  readonly annotations: readonly Annotation[];
  /** First line of the error message, without ANSI colour codes; null when the attempt has no error. */
  readonly errorMessage: string | null;
  /** Start in milliseconds since the epoch; null when the report does not record it. */
  readonly startMs: number | null;
  /** Every error in full, for grouping failures and for the report viewer. */
  readonly errors: readonly AttemptError[];
  /** Steps, attachments, and console output; null unless {@link ParseReportOptions.details} asked for them. */
  readonly details: AttemptDetails | null;
}

/** One test in one project. Identity: `spec.id` + `projectName`. */
export interface TestCase {
  /** Stable identity: `<spec.id>|<projectName>`, with `#2`, `#3`, ... appended to repeated identities. */
  readonly id: string;
  readonly specId: string;
  readonly projectName: string;
  /** Spec file with `\` normalized to `/`. */
  readonly file: string;
  /** One-based line of the test in its file; null when the report does not record it. */
  readonly line: number | null;
  /** Spec title. */
  readonly title: string;
  /** Titles of the enclosing `describe` blocks followed by the spec title. */
  readonly titlePath: readonly string[];
  readonly tags: readonly string[];
  readonly status: TestStatus;
  readonly annotations: readonly Annotation[];
  readonly attempts: readonly Attempt[];
}

export interface RunStats {
  /** ISO start time from a JSON report; null when absent and for HTML reports. */
  readonly startTime: string | null;
  /** Wall-clock duration of the whole run. */
  readonly durationMs: number;
  readonly expected: number;
  readonly skipped: number;
  readonly unexpected: number;
  readonly flaky: number;
}

/** What is known about the run itself. Commit and pull request data are read only with details. */
export interface RunInfo {
  /** Version of Playwright that wrote the report; null for HTML reports, which do not record it. */
  readonly playwrightVersion: string | null;
  /** Absolute root directory of a JSON report. For resolving paths only; never written to any output. */
  readonly rootDir: string | null;
  readonly startMs: number | null;
  /** Workers the run used at the same time, when recorded. */
  readonly workers: number | null;
  readonly branch: string | null;
  readonly commit: string | null;
  readonly commitSubject: string | null;
  readonly pullRequestTitle: string | null;
  /** `https:` links only. */
  readonly pullRequestUrl: string | null;
  readonly buildUrl: string | null;
  /** How many reports the run was read from; more than one after mergeRuns(). */
  readonly reports: number;
  /** Shards that a merged run has no report for. */
  readonly missingShards: readonly number[];
  /** How many errors Playwright recorded outside of tests, such as "No tests found". */
  readonly errors: number;
}

export interface Shard {
  readonly current: number;
  readonly total: number;
}

/** The report format a run was read from. */
export type ReportFormat = 'json' | 'html';

/** A parsed and normalized Playwright JSON or HTML report. Tests are in report order. */
export interface PlaywrightRun {
  readonly tests: readonly TestCase[];
  readonly stats: RunStats;
  /** `config.shard` of a JSON report; null when absent and for HTML reports. */
  readonly shard: Shard | null;
  /** The input format. HTML reports do not record parallel slots, so worker metrics are null for them. */
  readonly format: ReportFormat;
  readonly info: RunInfo;
}

export interface ParseReportOptions {
  /** Upper bound for `text.length` (default: the built-in policy's `limits.maxReportBytes`). */
  readonly maxReportBytes?: number;
  /** What the text is, for error messages (default: "report"). */
  readonly subject?: string;
  /**
   * Also read steps, attachments, console output, and commit data (default:
   * false). The report viewer needs them; a verdict never does.
   */
  readonly details?: boolean;
}

/** Deepest `describe` nesting accepted; real suites stay far below it. */
export const MAX_SUITE_DEPTH = 256;
const MAX_ERROR_MESSAGE_CHARS = 1000;

/** Playwright test status (`test.status`, HTML `outcome`) → normalized status. */
export const TEST_STATUSES: ReadonlyMap<string, TestStatus> = new Map([
  ['expected', 'passed'],
  ['unexpected', 'failed'],
  ['flaky', 'flaky'],
  ['skipped', 'skipped'],
]);
export const ATTEMPT_STATUSES: ReadonlySet<string> = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted']);

/**
 * Detail for a status value this version does not know. Playwright may add
 * statuses in a later release, so the message names the value, the known
 * ones, and the fix.
 */
export function unknownStatus(kind: 'test' | 'result', value: string, known: Iterable<string>): string {
  const knownList = [...known].map((status) => JSON.stringify(status)).join(', ');
  return `unknown ${kind} status ${JSON.stringify(value)} (known: ${knownList}); if a newer Playwright version writes it, upgrade TestDrift`;
}

/**
 * Typed reads from parsed JSON with exact paths in errors. Internal to core:
 * shared by the JSON and HTML report readers, not exported from the index.
 */
export class ShapeReader {
  /**
   * @param subject what is being read, for messages ("report", "report (HTML entry report.json)")
   * @param entry the HTML report entry being read, recorded on every error
   */
  constructor(
    private readonly subject: string,
    private readonly entry?: string,
  ) {}

  fail(path: string, detail: string): ParseError {
    const message = `Invalid ${this.subject} at ${path}: ${detail}.`;
    return new ParseError(message, this.entry === undefined ? { kind: 'shape', path } : { kind: 'shape', path, entry: this.entry });
  }

  object(value: unknown, path: string): JsonObject {
    if (!isJsonObject(value)) throw this.fail(path, `expected an object, found ${describeJsonType(value)}`);
    return value;
  }

  array(value: unknown, path: string): readonly unknown[] {
    if (!Array.isArray(value)) throw this.fail(path, `expected an array, found ${describeJsonType(value)}`);
    return value;
  }

  requiredKey(object: JsonObject, key: string, path: string): unknown {
    if (!Object.hasOwn(object, key)) throw this.fail(pathKey(path, key), 'missing required field');
    return getOwn(object, key);
  }

  string(object: JsonObject, key: string, path: string): string {
    const value = this.requiredKey(object, key, path);
    if (typeof value !== 'string') throw this.fail(pathKey(path, key), `expected a string, found ${describeJsonType(value)}`);
    return value;
  }

  optionalString(object: JsonObject, key: string, path: string): string | undefined {
    const value = getOwn(object, key);
    if (value === undefined) return undefined;
    if (typeof value !== 'string') throw this.fail(pathKey(path, key), `expected a string, found ${describeJsonType(value)}`);
    return value;
  }

  number(object: JsonObject, key: string, path: string, options: { readonly min: number; readonly integer: boolean }): number {
    const value = this.requiredKey(object, key, path);
    const where = pathKey(path, key);
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw this.fail(where, `expected a finite number, found ${describeJsonType(value)}`);
    }
    if (options.integer && !Number.isInteger(value)) throw this.fail(where, `expected a whole number, found ${String(value)}`);
    if (value < options.min) throw this.fail(where, `expected a number of at least ${String(options.min)}, found ${String(value)}`);
    // Keeps sums of durations finite and exact enough; no real report comes near it.
    if (value > Number.MAX_SAFE_INTEGER) throw this.fail(where, `expected a number of at most ${String(Number.MAX_SAFE_INTEGER)}, found ${String(value)}`);
    return value;
  }

  annotations(object: JsonObject, path: string): Annotation[] {
    const value = getOwn(object, 'annotations');
    if (value === undefined) return [];
    const where = pathKey(path, 'annotations');
    return this.array(value, where).map((entry, index) => {
      const entryPath = pathIndex(where, index);
      const annotation = this.object(entry, entryPath);
      const type = this.string(annotation, 'type', entryPath);
      const description = this.optionalString(annotation, 'description', entryPath);
      return description === undefined ? { type } : { type, description };
    });
  }
}

/** First line of an error message without ANSI colour codes, trimmed and cut at 1 000 characters. */
export function firstLine(message: string): string {
  const line = stripAnsi(message).split('\n', 1)[0] ?? '';
  const trimmed = line.trim();
  return trimmed.length > MAX_ERROR_MESSAGE_CHARS ? `${trimmed.slice(0, MAX_ERROR_MESSAGE_CHARS)}…` : trimmed;
}

interface ReadContext {
  readonly rootDir: string | null;
  readonly details: boolean;
}

function readAttempt(reader: ShapeReader, value: unknown, path: string, context: ReadContext): Attempt {
  const result = reader.object(value, path);
  const status = reader.string(result, 'status', path);
  if (!ATTEMPT_STATUSES.has(status)) {
    throw reader.fail(pathKey(path, 'status'), unknownStatus('result', status, ATTEMPT_STATUSES));
  }
  const durationMs = reader.number(result, 'duration', path, { min: 0, integer: false });
  const retry = reader.number(result, 'retry', path, { min: 0, integer: true });
  const workerIndex = reader.number(result, 'workerIndex', path, { min: -1, integer: true });
  const parallelIndex = reader.number(result, 'parallelIndex', path, { min: -1, integer: true });
  const annotations = reader.annotations(result, path);
  let errorMessage: string | null = null;
  const error = getOwn(result, 'error');
  if (error !== undefined) {
    const errorPath = pathKey(path, 'error');
    const message = reader.optionalString(reader.object(error, errorPath), 'message', errorPath);
    errorMessage = message === undefined ? '' : firstLine(message);
  }
  return {
    status: status as AttemptStatus,
    durationMs,
    retry,
    workerIndex,
    parallelIndex,
    annotations,
    errorMessage,
    startMs: readTime(result, 'startTime'),
    errors: readErrors(result, context.rootDir),
    details: context.details ? readDetails(result, context.rootDir, true) : null,
  };
}

/** A one-based line number; null when it is missing or not a positive whole number. */
export function readLine(object: JsonObject, key: string): number | null {
  const value = getOwn(object, key);
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** The number of errors at the top level of a report; both formats keep them in a list. */
export function countErrors(root: JsonObject): number {
  const errors = getOwn(root, 'errors');
  return Array.isArray(errors) ? errors.length : 0;
}

function textOf(value: unknown, key: string): string | null {
  if (!isJsonObject(value)) return null;
  const text = getOwn(value, key);
  return typeof text === 'string' && text.trim() !== '' ? stripAnsi(text).trim().slice(0, 300) : null;
}

/** An `https:` link, so a report cannot plant another scheme. */
function linkOf(value: unknown, key: string): string | null {
  const text = textOf(value, key);
  return text !== null && /^https:\/\/[^\s"'<>]+$/.test(text) ? text : null;
}

/**
 * Run facts from Playwright's `metadata`: workers always, and with details an
 * allow-list of commit and pull request fields. Author names, e-mail
 * addresses, and diffs are never read.
 */
export function readRunInfo(
  metadata: unknown,
  base: Pick<RunInfo, 'playwrightVersion' | 'rootDir' | 'startMs' | 'workers' | 'errors'>,
  details: boolean,
): RunInfo {
  const actual = isJsonObject(metadata) ? getOwn(metadata, 'actualWorkers') : undefined;
  const git = details && isJsonObject(metadata) ? getOwn(metadata, 'gitCommit') : undefined;
  const ci = details && isJsonObject(metadata) ? getOwn(metadata, 'ci') : undefined;
  return {
    ...base,
    // Zero is what a cleaned report has in place of a start time.
    startMs: base.startMs !== null && base.startMs > 0 ? base.startMs : null,
    workers: typeof actual === 'number' && Number.isInteger(actual) && actual > 0 ? actual : base.workers,
    branch: textOf(ci, 'branch') ?? textOf(git, 'branch'),
    commit: (textOf(git, 'hash') ?? textOf(ci, 'commitHash') ?? textOf(git, 'shortHash'))?.slice(0, 7) ?? null,
    commitSubject: textOf(git, 'subject'),
    pullRequestTitle: textOf(ci, 'prTitle'),
    pullRequestUrl: linkOf(ci, 'prHref'),
    buildUrl: linkOf(ci, 'buildHref'),
    reports: 1,
    missingShards: [],
  };
}

/** Status from the last attempt, for reports without `test.status` (AGENTS.md §7.2). */
function deriveStatus(attempts: readonly Attempt[]): TestStatus {
  const last = attempts[attempts.length - 1];
  if (last === undefined || last.status === 'skipped') return 'skipped';
  if (last.status === 'passed') return attempts.length > 1 ? 'flaky' : 'passed';
  return 'failed';
}

interface PendingSuite {
  readonly value: unknown;
  readonly path: string;
  readonly titles: readonly string[];
  readonly depth: number;
}

interface SpecContext extends ReadContext {
  readonly reader: ShapeReader;
  readonly identities: Map<string, number>;
  readonly tests: TestCase[];
}

function readSpec(context: SpecContext, value: unknown, path: string, titles: readonly string[]): void {
  const { reader } = context;
  const spec = reader.object(value, path);
  const specId = reader.string(spec, 'id', path);
  if (specId === '') throw reader.fail(pathKey(path, 'id'), 'expected a non-empty string');
  const file = reader.string(spec, 'file', path).replaceAll('\\', '/');
  const title = reader.string(spec, 'title', path);
  const line = readLine(spec, 'line');
  const tagsPath = pathKey(path, 'tags');
  const tags = reader.array(reader.requiredKey(spec, 'tags', path), tagsPath).map((tag, index) => {
    if (typeof tag !== 'string') throw reader.fail(pathIndex(tagsPath, index), `expected a string, found ${describeJsonType(tag)}`);
    return tag;
  });
  const testsPath = pathKey(path, 'tests');
  reader.array(reader.requiredKey(spec, 'tests', path), testsPath).forEach((entry, index) => {
    const testPath = pathIndex(testsPath, index);
    const test = reader.object(entry, testPath);
    const projectName = reader.string(test, 'projectName', testPath);
    const annotations = reader.annotations(test, testPath);
    const resultsPath = pathKey(testPath, 'results');
    const attempts = reader
      .array(reader.requiredKey(test, 'results', testPath), resultsPath)
      .map((result, resultIndex) => readAttempt(reader, result, pathIndex(resultsPath, resultIndex), context));
    const rawStatus = reader.optionalString(test, 'status', testPath);
    let status: TestStatus;
    if (rawStatus === undefined) {
      status = deriveStatus(attempts);
    } else {
      const mapped = TEST_STATUSES.get(rawStatus);
      if (mapped === undefined) throw reader.fail(pathKey(testPath, 'status'), unknownStatus('test', rawStatus, TEST_STATUSES.keys()));
      status = mapped;
    }
    const baseId = `${specId}|${projectName}`;
    const seen = (context.identities.get(baseId) ?? 0) + 1;
    context.identities.set(baseId, seen);
    context.tests.push({
      id: seen === 1 ? baseId : `${baseId}#${String(seen)}`,
      specId,
      projectName,
      file,
      line,
      title,
      titlePath: [...titles, title],
      tags,
      status,
      annotations,
      attempts,
    });
  });
}

function readShard(reader: ShapeReader, root: JsonObject): Shard | null {
  const config = getOwn(root, 'config');
  if (config === undefined) return null;
  const configObject = reader.object(config, '$.config');
  const shard = getOwn(configObject, 'shard');
  if (shard === undefined || shard === null) return null;
  const shardObject = reader.object(shard, '$.config.shard');
  return {
    current: reader.number(shardObject, 'current', '$.config.shard', { min: 1, integer: true }),
    total: reader.number(shardObject, 'total', '$.config.shard', { min: 1, integer: true }),
  };
}

function readStats(reader: ShapeReader, root: JsonObject): RunStats {
  const stats = reader.object(reader.requiredKey(root, 'stats', '$'), '$.stats');
  const count = (key: string): number => reader.number(stats, key, '$.stats', { min: 0, integer: true });
  return {
    startTime: reader.optionalString(stats, 'startTime', '$.stats') ?? null,
    durationMs: reader.number(stats, 'duration', '$.stats', { min: 0, integer: false }),
    expected: count('expected'),
    skipped: count('skipped'),
    unexpected: count('unexpected'),
    flaky: count('flaky'),
  };
}

/**
 * Normalizes an already parsed Playwright JSON report. Unknown fields are
 * ignored; a missing required field or a wrong type is a {@link ParseError}
 * with the exact JSON path.
 */
export function readPlaywrightReport(value: unknown, subject = 'report', details = false): PlaywrightRun {
  const reader = new ShapeReader(subject);
  const root = reader.object(value, '$');
  const shard = readShard(reader, root);
  const stats = readStats(reader, root);
  const configValue = getOwn(root, 'config');
  const config: JsonObject = isJsonObject(configValue) ? configValue : {};
  const rootDirValue = getOwn(config, 'rootDir');
  const rootDir = typeof rootDirValue === 'string' && rootDirValue !== '' ? rootDirValue : null;
  const version = getOwn(config, 'version');
  const info = readRunInfo(
    getOwn(config, 'metadata'),
    {
      playwrightVersion: typeof version === 'string' && /^[\w.+-]{1,40}$/.test(version) ? version : null,
      rootDir,
      startMs: stats.startTime === null ? null : parseIsoTime(stats.startTime),
      workers: readLine(config, 'workers'),
      errors: countErrors(root),
    },
    details,
  );
  const context: SpecContext = { reader, identities: new Map(), tests: [], rootDir, details };

  const rootSuites = reader.array(reader.requiredKey(root, 'suites', '$'), '$.suites');
  const pending: PendingSuite[] = [];
  for (let index = rootSuites.length - 1; index >= 0; index--) {
    pending.push({ value: rootSuites[index], path: pathIndex('$.suites', index), titles: [], depth: 0 });
  }
  // Iterative pre-order walk: deeply nested input cannot overflow the stack.
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { path, depth } = next;
    if (depth > MAX_SUITE_DEPTH) throw reader.fail(path, `suites are nested more than ${String(MAX_SUITE_DEPTH)} levels deep`);
    const suite = reader.object(next.value, path);
    const suiteTitle = reader.string(suite, 'title', path);
    // Root suites are files; nested suites are describe blocks and contribute their title.
    const titles = depth === 0 ? next.titles : [...next.titles, suiteTitle];
    const specsPath = pathKey(path, 'specs');
    reader.array(reader.requiredKey(suite, 'specs', path), specsPath).forEach((spec, index) => {
      readSpec(context, spec, pathIndex(specsPath, index), titles);
    });
    const children = getOwn(suite, 'suites');
    if (children !== undefined) {
      const childrenPath = pathKey(path, 'suites');
      const list = reader.array(children, childrenPath);
      for (let index = list.length - 1; index >= 0; index--) {
        pending.push({ value: list[index], path: pathIndex(childrenPath, index), titles, depth: depth + 1 });
      }
    }
  }
  return { tests: context.tests, stats, shard, format: 'json', info };
}

/**
 * Parses Playwright `--reporter=json` output. Applies a secondary size guard
 * on `text.length` (UTF-16 code units; callers check the byte size before
 * reading), then reports JSON syntax errors with their position and shape
 * errors with their JSON path, both as {@link ParseError}.
 */
export function parsePlaywrightReport(text: string, options: ParseReportOptions = {}): PlaywrightRun {
  const subject = options.subject ?? 'report';
  const limit = options.maxReportBytes ?? DEFAULT_POLICY.limits.maxReportBytes;
  if (text.length > limit) {
    throw new ParseError(`The ${subject} is larger than the limit of ${String(limit)} bytes.`, { kind: 'size', path: '$' });
  }
  return readPlaywrightReport(parseJsonText(text, subject), subject, options.details ?? false);
}
