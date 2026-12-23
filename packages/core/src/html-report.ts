// Reads the Playwright HTML report (`playwright-report/index.html`): a base64
// ZIP archive at the end of the file, holding `report.json` and one
// `<fileId>.json` per spec file. The data is mapped into the same normalized
// model as the JSON report. Playwright changed the element around the archive
// twice, and a few fields with it; HTML_CONTAINERS lists the three forms.
// `options`, `machines`, and most of `metadata` are never read; steps,
// attachments, and commit data only with `details`.
import { decodeBase64 } from './base64.js';
import { containerError, containerFail } from './container.js';
import { readDetails, readErrors, readTime } from './details.js';
import { ParseError } from './errors.js';
import { describeJsonType, getOwn, isJsonObject, parseJsonText, pathIndex, pathKey, type JsonObject } from './json.js';
import { DEFAULT_POLICY } from './policy.js';
import {
  ATTEMPT_STATUSES,
  ShapeReader,
  TEST_STATUSES,
  countErrors,
  firstLine,
  readLine,
  readRunInfo,
  unknownStatus,
  type Attempt,
  type AttemptStatus,
  type ParseReportOptions,
  type PlaywrightRun,
  type RunStats,
  type TestCase,
} from './report.js';
import { REPORT_ENTRY, isFileId, readZipDirectory, readZipEntry, type ZipEntry } from './zip.js';

/** How Playwright wraps the archive: the exact text before and after the base64 data. */
interface HtmlContainer {
  readonly open: string;
  /** Contains a character that base64 cannot, so its first occurrence ends the data. */
  readonly close: string;
}

/**
 * The three forms, newest first. Read in Playwright's HTML reporter at the
 * release tags; the last one is a string in a script that the older viewers
 * decode themselves.
 */
const HTML_CONTAINERS: readonly HtmlContainer[] = [
  // Playwright 1.60 and later.
  { open: '<template id="playwrightReportBase64">data:application/zip;base64,', close: '</template>' },
  // Playwright 1.55 to 1.58.
  { open: '<script id="playwrightReportBase64" type="application/zip">data:application/zip;base64,', close: '</script>' },
  // Playwright 1.54 and earlier (read back to 1.30).
  { open: '<script>\nwindow.playwrightReportBase64 = "data:application/zip;base64,', close: '";</script>' },
];
/** The name alone, which also occurs inside Playwright's viewer code. */
export const HTML_REPORT_ID = 'playwrightReportBase64';

/** True when the text holds a data block in one of the supported forms. */
export function hasHtmlReportData(text: string): boolean {
  return HTML_CONTAINERS.some((container) => text.includes(container.open));
}

/** Finds the one data block; undefined when there is none. */
function findDataBlock(text: string, subject: string): { readonly start: number; readonly end: number } | undefined {
  let found: { readonly start: number; readonly close: string } | undefined;
  for (const { open, close } of HTML_CONTAINERS) {
    for (let at = text.indexOf(open); at !== -1; at = text.indexOf(open, at + open.length)) {
      if (found !== undefined) throw containerError(subject, 'ambiguous report: more than one data block');
      found = { start: at + open.length, close };
    }
  }
  if (found === undefined) return undefined;
  const end = text.indexOf(found.close, found.start);
  if (end === -1) throw containerError(subject, 'truncated report: the data block has no end');
  return { start: found.start, end };
}

/** The error for a `<`-document that names the data block but not in the supported form. */
export function unsupportedHtmlReport(): ParseError {
  return new ParseError(
    'This Playwright HTML report format is not supported (tested with Playwright 1.65.1). Use the JSON reporter: `--reporter=json`.',
    { kind: 'container', path: '$' },
  );
}

/** A spec file listed in `report.json` `files[]`, with its archive entry. */
interface FileReference {
  readonly fileName: string;
  readonly entry: ZipEntry;
  readonly path: string;
}

function readStringArray(reader: ShapeReader, object: JsonObject, key: string, path: string): string[] {
  const where = pathKey(path, key);
  return reader.array(reader.requiredKey(object, key, path), where).map((value, index) => {
    if (typeof value !== 'string') throw reader.fail(pathIndex(where, index), `expected a string, found ${describeJsonType(value)}`);
    return value;
  });
}

function readAttempt(reader: ShapeReader, value: unknown, path: string, details: boolean): Attempt {
  const result = reader.object(value, path);
  const status = reader.string(result, 'status', path);
  if (!ATTEMPT_STATUSES.has(status)) {
    throw reader.fail(pathKey(path, 'status'), unknownStatus('result', status, ATTEMPT_STATUSES));
  }
  const durationMs = reader.number(result, 'duration', path, { min: 0, integer: false });
  const retry = reader.number(result, 'retry', path, { min: 0, integer: true });
  // Recorded since Playwright 1.60; -1, as for an attempt that never ran on a worker, before that.
  const workerIndex = Object.hasOwn(result, 'workerIndex') ? reader.number(result, 'workerIndex', path, { min: -1, integer: true }) : -1;
  const annotations = reader.annotations(result, path);
  const errorsPath = pathKey(path, 'errors');
  const errors = reader.array(reader.requiredKey(result, 'errors', path), errorsPath);
  let errorMessage: string | null = null;
  if (errors.length > 0) {
    // A string up to Playwright 1.54, an object with a message since.
    const [first] = errors;
    const errorPath = pathIndex(errorsPath, 0);
    const message = typeof first === 'string' ? first : reader.optionalString(reader.object(first, errorPath), 'message', errorPath);
    errorMessage = message === undefined ? '' : firstLine(message);
  }
  return {
    status: status as AttemptStatus,
    durationMs,
    retry,
    workerIndex,
    parallelIndex: null,
    annotations,
    errorMessage,
    startMs: readTime(result, 'startTime'),
    errors: readErrors(result, null),
    details: details ? readDetails(result, null, false) : null,
  };
}

interface EntryContext {
  readonly reader: ShapeReader;
  readonly file: string;
  readonly details: boolean;
  readonly identities: Map<string, number>;
  readonly tests: TestCase[];
}

function readTest(context: EntryContext, value: unknown, path: string): void {
  const { reader } = context;
  const test = reader.object(value, path);
  const specId = reader.string(test, 'testId', path);
  if (specId === '') throw reader.fail(pathKey(path, 'testId'), 'expected a non-empty string');
  const title = reader.string(test, 'title', path);
  const projectName = reader.string(test, 'projectName', path);
  // `path` holds the describe titles; Playwright already leaves out the project, the file, and empty titles.
  const describeTitles = readStringArray(reader, test, 'path', path);
  // HTML tags carry a leading `@` (`@smoke`), JSON tags do not (`smoke`). Reports from before tags existed have none.
  const tags = (Object.hasOwn(test, 'tags') ? readStringArray(reader, test, 'tags', path) : []).map((tag) => (tag.startsWith('@') ? tag.slice(1) : tag));
  const outcome = reader.string(test, 'outcome', path);
  const status = TEST_STATUSES.get(outcome);
  if (status === undefined) throw reader.fail(pathKey(path, 'outcome'), unknownStatus('test', outcome, TEST_STATUSES.keys()));
  const annotations = reader.annotations(test, path);
  const resultsPath = pathKey(path, 'results');
  const attempts = reader
    .array(reader.requiredKey(test, 'results', path), resultsPath)
    .map((result, index) => readAttempt(reader, result, pathIndex(resultsPath, index), context.details));
  const location = getOwn(test, 'location');
  const baseId = `${specId}|${projectName}`;
  const seen = (context.identities.get(baseId) ?? 0) + 1;
  context.identities.set(baseId, seen);
  context.tests.push({
    id: seen === 1 ? baseId : `${baseId}#${String(seen)}`,
    specId,
    projectName,
    file: context.file,
    line: isJsonObject(location) ? readLine(location, 'line') : null,
    title,
    titlePath: [...describeTitles, title],
    tags,
    status,
    annotations,
    attempts,
  });
}

function entrySubject(subject: string, name: string): string {
  return `${subject} (HTML entry ${name})`;
}

function readStats(reader: ShapeReader, root: JsonObject): RunStats {
  const stats = reader.object(reader.requiredKey(root, 'stats', '$'), '$.stats');
  // The oldest reports keep the wall time in `stats`.
  const inStats = !Object.hasOwn(root, 'duration') && Object.hasOwn(stats, 'duration');
  const durationMs = inStats
    ? reader.number(stats, 'duration', '$.stats', { min: 0, integer: false })
    : reader.number(root, 'duration', '$', { min: 0, integer: false });
  const count = (key: string): number => reader.number(stats, key, '$.stats', { min: 0, integer: true });
  return { startTime: null, durationMs, expected: count('expected'), skipped: count('skipped'), unexpected: count('unexpected'), flaky: count('flaky') };
}

/**
 * Validates `files[]` of `report.json` before any spec entry is inflated:
 * well-formed, unique `fileId`s, each with its entry. Unique ids keep one
 * large entry from being referenced many times past the size limit.
 */
function readFileReferences(reader: ShapeReader, root: JsonObject, entries: ReadonlyMap<string, ZipEntry>): FileReference[] {
  const seen = new Set<string>();
  return reader.array(reader.requiredKey(root, 'files', '$'), '$.files').map((value, index) => {
    const path = pathIndex('$.files', index);
    const file = reader.object(value, path);
    const fileId = reader.string(file, 'fileId', path);
    const idPath = pathKey(path, 'fileId');
    if (!isFileId(fileId)) throw reader.fail(idPath, 'expected 20 lowercase hexadecimal characters');
    if (seen.has(fileId)) throw reader.fail(idPath, `duplicate file id ${fileId}`);
    seen.add(fileId);
    const fileName = reader.string(file, 'fileName', path);
    const entry = entries.get(`${fileId}.json`);
    if (entry === undefined) throw reader.fail(idPath, `the archive has no entry ${fileId}.json`);
    return { fileName, entry, path };
  });
}

/**
 * Parses the Playwright HTML report (`index.html`), tested with Playwright
 * 1.65.1; the older wrappers follow Playwright's source back to 1.30.
 * Applies the same secondary size guard as the JSON parser, then reads the
 * data block, the archive, and its entries one at a time. Every problem is a
 * {@link ParseError}: `container` for the data block and the archive, `size`
 * above `maxReportBytes` (compressed text or declared unpacked size), and
 * `syntax` / `shape` inside an entry, with {@link ParseError.entry} naming it.
 * Worker metrics are null for the result: the HTML report does not record
 * parallel slots.
 */
export function parsePlaywrightHtmlReport(text: string, options: ParseReportOptions = {}): PlaywrightRun {
  const subject = options.subject ?? 'report';
  const limit = options.maxReportBytes ?? DEFAULT_POLICY.limits.maxReportBytes;
  if (text.length > limit) {
    throw new ParseError(`The ${subject} is larger than the limit of ${String(limit)} bytes.`, { kind: 'size', path: '$' });
  }
  const block = findDataBlock(text, subject);
  if (block === undefined) {
    if (text.includes(HTML_REPORT_ID)) throw unsupportedHtmlReport();
    throw containerError(subject, 'no Playwright report data block found');
  }
  const details = options.details ?? false;
  const bytes = decodeBase64(text, block.start, block.end, containerFail(subject));
  const entries = readZipDirectory(bytes, limit, subject);

  const reportEntry = entries.get(REPORT_ENTRY);
  if (reportEntry === undefined) throw containerError(subject, `the archive has no ${REPORT_ENTRY}`, REPORT_ENTRY);
  const reportSubject = entrySubject(subject, REPORT_ENTRY);
  const reportReader = new ShapeReader(reportSubject, REPORT_ENTRY);
  const root = reportReader.object(parseJsonText(readZipEntry(bytes, reportEntry, subject), reportSubject, REPORT_ENTRY), '$');
  const stats = readStats(reportReader, root);
  const files = readFileReferences(reportReader, root, entries);
  const info = readRunInfo(
    getOwn(root, 'metadata'),
    { playwrightVersion: null, rootDir: null, startMs: readTime(root, 'startTime'), workers: null, errors: countErrors(root) },
    details,
  );

  const identities = new Map<string, number>();
  const tests: TestCase[] = [];
  // One entry at a time: its bytes, text, and parsed tree are dropped before the next one.
  for (const reference of files) {
    const { name } = reference.entry;
    const subjectOfEntry = entrySubject(subject, name);
    const reader = new ShapeReader(subjectOfEntry, name);
    const entryRoot = reader.object(parseJsonText(readZipEntry(bytes, reference.entry, subject), subjectOfEntry, name), '$');
    const fileName = reader.string(entryRoot, 'fileName', '$');
    if (fileName !== reference.fileName) {
      throw reportReader.fail(pathKey(reference.path, 'fileName'), `expected the fileName of entry ${name}, ${JSON.stringify(fileName)}`);
    }
    const context: EntryContext = { reader, file: fileName.replaceAll('\\', '/'), details, identities, tests };
    reader.array(reader.requiredKey(entryRoot, 'tests', '$'), '$.tests').forEach((test, index) => {
      readTest(context, test, pathIndex('$.tests', index));
    });
  }
  return { tests, stats, shard: null, format: 'html', info };
}
