#!/usr/bin/env node
// @ts-check
/**
 * sanitize-fixture: turns a raw Playwright JSON report from examples/demo into
 * a committed fixture (AGENTS.md §9).
 *
 * It rebuilds the report from an allow-list of fields, so anything not listed
 * (metadata, configFile, webServer, attachments, stdout/stderr, stack traces,
 * annotation locations) is dropped. Paths under the demo directory become
 * `/work/demo/...`, error messages are cut to their first line without ANSI
 * colour codes, and URL origins are removed. The result is checked with
 * findLeaks() before it is written.
 *
 * sanitizeHtmlReport() does the same for a Playwright HTML report: it decodes
 * the data block with the reference tools in scripts/lib/html-report.mjs,
 * rebuilds every entry from an allow-list (metadata, options, machines, steps,
 * attachments, code frames, and annotation locations are dropped), and writes
 * a minimal shell without Playwright's viewer around the re-zipped data.
 *
 * Usage: node scripts/sanitize-fixture.mjs <raw.json> <out.json> --root <demo dir>
 */
import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildHtmlReport, decodeHtmlReport } from './lib/html-report.mjs';
import { isMainModule } from './lib/workspace.mjs';

/** The fixed root every demo path is rewritten to. */
export const FIXTURE_ROOT = '/work/demo';

// eslint-disable-next-line no-control-regex -- ANSI escape sequences start with ESC.
const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g;
const URL_ORIGIN_PATTERN = /\bhttps?:\/\/[^\s/"'`]+/g;

/**
 * @typedef {Record<string, unknown>} JsonObject
 * @typedef {{ root: string }} SanitizeOptions
 */

/**
 * @param {unknown} value
 * @returns {value is JsonObject}
 */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {unknown[]}
 */
function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * Copies the listed keys that are present.
 * @param {JsonObject} source
 * @param {readonly string[]} keys
 * @returns {JsonObject}
 */
function pick(source, keys) {
  /** @type {JsonObject} */
  const result = {};
  for (const key of keys) {
    if (Object.hasOwn(source, key)) result[key] = source[key];
  }
  return result;
}

/**
 * Builds the string cleaner for one demo root.
 * @param {string} root absolute path of the demo directory
 * @returns {(text: string) => string}
 */
function createCleaner(root) {
  const roots = [...new Set([root, root.replaceAll('\\', '/'), root.replaceAll('/', '\\')])].sort((a, b) => b.length - a.length);
  return (text) => {
    let result = text.replace(ANSI_PATTERN, '');
    for (const candidate of roots) result = result.split(candidate).join(FIXTURE_ROOT);
    return result.replace(URL_ORIGIN_PATTERN, '');
  };
}

/**
 * First line of an error message, cleaned.
 * @param {(text: string) => string} clean
 * @param {unknown} message
 * @returns {string}
 */
function firstLine(clean, message) {
  if (typeof message !== 'string') return '';
  return (clean(message).split(/\r?\n/, 1)[0] ?? '').trim();
}

/**
 * @param {(text: string) => string} clean
 * @param {unknown} value
 */
function sanitizeError(clean, value) {
  return isObject(value) ? { message: firstLine(clean, value.message) } : { message: '' };
}

/**
 * @param {(text: string) => string} clean
 * @param {unknown} annotations
 */
function sanitizeAnnotations(clean, annotations) {
  return asArray(annotations)
    .filter(isObject)
    .map((annotation) => {
      /** @type {JsonObject} */
      const result = { type: typeof annotation.type === 'string' ? annotation.type : '' };
      if (typeof annotation.description === 'string') result.description = clean(annotation.description);
      return result;
    });
}

/**
 * @param {(text: string) => string} clean
 * @param {unknown} location
 */
function sanitizeLocation(clean, location) {
  if (!isObject(location)) return undefined;
  const result = pick(location, ['line', 'column']);
  if (typeof location.file === 'string') result.file = clean(location.file).replaceAll('\\', '/');
  return result;
}

/**
 * @param {(text: string) => string} clean
 * @param {JsonObject} result
 */
function sanitizeResult(clean, result) {
  const output = pick(result, ['workerIndex', 'parallelIndex', 'status', 'duration']);
  if (Object.hasOwn(result, 'error')) output.error = sanitizeError(clean, result.error);
  output.errors = asArray(result.errors).map((error) => sanitizeError(clean, error));
  output.stdout = [];
  output.stderr = [];
  Object.assign(output, pick(result, ['retry', 'startTime']));
  output.annotations = sanitizeAnnotations(clean, result.annotations);
  output.attachments = [];
  const errorLocation = sanitizeLocation(clean, result.errorLocation);
  if (errorLocation) output.errorLocation = errorLocation;
  return output;
}

/**
 * @param {(text: string) => string} clean
 * @param {JsonObject} test
 */
function sanitizeTest(clean, test) {
  const output = pick(test, ['timeout']);
  output.annotations = sanitizeAnnotations(clean, test.annotations);
  Object.assign(output, pick(test, ['expectedStatus', 'projectId', 'projectName']));
  output.results = asArray(test.results).filter(isObject).map((result) => sanitizeResult(clean, result));
  Object.assign(output, pick(test, ['status']));
  return output;
}

/**
 * @param {(text: string) => string} clean
 * @param {JsonObject} spec
 */
function sanitizeSpec(clean, spec) {
  const output = pick(spec, ['title', 'ok', 'tags']);
  output.tests = asArray(spec.tests).filter(isObject).map((test) => sanitizeTest(clean, test));
  Object.assign(output, pick(spec, ['id', 'file', 'line', 'column']));
  return output;
}

/**
 * @param {(text: string) => string} clean
 * @param {JsonObject} suite
 * @returns {JsonObject}
 */
function sanitizeSuite(clean, suite) {
  const output = pick(suite, ['title', 'file', 'line', 'column']);
  output.specs = asArray(suite.specs).filter(isObject).map((spec) => sanitizeSpec(clean, spec));
  if (Array.isArray(suite.suites)) {
    output.suites = suite.suites.filter(isObject).map((child) => sanitizeSuite(clean, child));
  }
  return output;
}

/**
 * Rebuilds a raw Playwright JSON report from the allow-listed fields.
 * @param {unknown} report parsed raw report
 * @param {SanitizeOptions} options
 * @returns {JsonObject}
 */
export function sanitizeReport(report, { root }) {
  if (!isObject(report)) throw new Error('The report is not a JSON object');
  const clean = createCleaner(root);
  const config = isObject(report.config) ? report.config : {};
  const projects = asArray(config.projects)
    .filter(isObject)
    .map((project) => pick(project, ['id', 'name', 'retries', 'repeatEach', 'timeout']));
  return {
    config: {
      rootDir: typeof config.rootDir === 'string' ? clean(config.rootDir).replaceAll('\\', '/') : FIXTURE_ROOT,
      ...pick(config, ['version', 'workers', 'fullyParallel', 'forbidOnly', 'shard']),
      projects,
    },
    suites: asArray(report.suites).filter(isObject).map((suite) => sanitizeSuite(clean, suite)),
    errors: asArray(report.errors).map((error) => sanitizeError(clean, error)),
    stats: isObject(report.stats) ? pick(report.stats, ['startTime', 'duration', 'expected', 'skipped', 'unexpected', 'flaky']) : {},
  };
}

/** Start time of every attempt in a sanitized HTML report. */
const EPOCH_ISO = '1970-01-01T00:00:00.000Z';

/**
 * @param {(text: string) => string} clean
 * @param {unknown} value an HTML error (`{ message, codeframe? }`) or a string
 */
function sanitizeHtmlError(clean, value) {
  return { message: firstLine(clean, isObject(value) ? value.message : value) };
}

/**
 * @param {(text: string) => string} clean
 * @param {JsonObject} result
 */
function sanitizeHtmlResult(clean, result) {
  return {
    duration: result.duration,
    startTime: EPOCH_ISO,
    retry: result.retry,
    steps: [],
    errors: asArray(result.errors).map((error) => sanitizeHtmlError(clean, error)),
    status: result.status,
    annotations: sanitizeAnnotations(clean, result.annotations),
    attachments: [],
    workerIndex: result.workerIndex,
  };
}

/**
 * @param {(text: string) => string} clean
 * @param {JsonObject} test
 */
function sanitizeHtmlTest(clean, test) {
  return {
    testId: test.testId,
    title: test.title,
    projectName: test.projectName,
    location: sanitizeLocation(clean, test.location) ?? {},
    duration: test.duration,
    annotations: sanitizeAnnotations(clean, test.annotations),
    tags: asArray(test.tags),
    outcome: test.outcome,
    path: asArray(test.path),
    ok: test.ok,
    results: asArray(test.results).filter(isObject).map((result) => sanitizeHtmlResult(clean, result)),
  };
}

/**
 * Rebuilds a raw Playwright HTML report (`index.html`) from the allow-listed
 * fields of its entries and returns the minimal shell around them. Spec-file
 * entries keep their order; `report.json` is written last.
 * @param {string} text the raw `index.html`
 * @param {SanitizeOptions} options
 * @returns {string}
 */
export function sanitizeHtmlReport(text, { root }) {
  const clean = createCleaner(root);
  const entries = decodeHtmlReport(text);
  const report = entries.get('report.json');
  if (!isObject(report)) throw new Error('The HTML report has no report.json object');
  const files = asArray(report.files)
    .filter(isObject)
    .map((file) => ({
      fileId: file.fileId,
      fileName: typeof file.fileName === 'string' ? clean(file.fileName) : file.fileName,
      tests: [],
      stats: isObject(file.stats) ? pick(file.stats, ['total', 'expected', 'unexpected', 'flaky', 'skipped', 'ok']) : {},
    }));
  const sanitizedReport = {
    metadata: {},
    startTime: 0,
    duration: report.duration,
    files,
    projectNames: asArray(report.projectNames),
    stats: isObject(report.stats) ? pick(report.stats, ['total', 'expected', 'unexpected', 'flaky', 'skipped', 'ok']) : {},
    errors: asArray(report.errors).map((error) => firstLine(clean, isObject(error) ? error.message : error)),
    options: {},
    machines: [],
  };
  /** @type {{ fileId: string, value: unknown }[]} */
  const fileEntries = [];
  for (const [name, value] of entries) {
    if (name === 'report.json' || !isObject(value)) continue;
    fileEntries.push({
      fileId: String(value.fileId),
      value: {
        fileId: value.fileId,
        fileName: typeof value.fileName === 'string' ? clean(value.fileName) : value.fileName,
        tests: asArray(value.tests).filter(isObject).map((test) => sanitizeHtmlTest(clean, test)),
      },
    });
  }
  return buildHtmlReport(sanitizedReport, fileEntries);
}

/**
 * The decoded entries of an HTML report as one text per entry, for leak and
 * token scans: base64 hides the content from a scan of the raw file.
 * @param {string} text
 * @returns {string[]}
 */
export function htmlReportEntryTexts(text) {
  return [...decodeHtmlReport(text)].map(([name, value]) => `${name}\n${JSON.stringify(value, null, 2)}`);
}

/**
 * Lists privacy leaks in fixture text: local home paths, Windows drive paths,
 * URLs, loopback or private host names, and this machine's host name.
 * @param {string} text
 * @param {{ hostname?: string }} [options]
 * @returns {string[]} descriptions of the leaks found
 */
export function findLeaks(text, { hostname = os.hostname() } = {}) {
  /** @type {[string, RegExp][]} */
  const checks = [
    ['a /Users/ path', /\/Users\//],
    ['a /home/ path', /\/home\//],
    ['a Windows drive path', /\b[A-Za-z]:[\\/]/],
    ['a URL', /[a-z][a-z0-9+.-]*:\/\//i],
    ['localhost', /\blocalhost\b/i],
    ['an IPv4 address', /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/],
    ['a .local host name', /\b[\w-]+\.local\b/i],
  ];
  const leaks = checks.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
  const shortHost = hostname.split('.')[0] ?? '';
  if (shortHost.length >= 6 && text.toLowerCase().includes(shortHost.toLowerCase())) leaks.push('this machine\'s host name');
  return leaks;
}

/**
 * Serializes a sanitized report the way fixtures are committed.
 * @param {unknown} report
 */
export function formatFixture(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

async function main() {
  const args = process.argv.slice(2);
  const rootIndex = args.indexOf('--root');
  const root = rootIndex === -1 ? undefined : args[rootIndex + 1];
  const files = args.filter((_, index) => index !== rootIndex && index !== rootIndex + 1);
  const [input, output] = files;
  if (input === undefined || output === undefined || root === undefined || files.length !== 2) {
    console.error('Usage: node scripts/sanitize-fixture.mjs <raw.json> <out.json> --root <demo dir>');
    process.exitCode = 2;
    return;
  }
  const raw = /** @type {unknown} */ (JSON.parse(await readFile(input, 'utf8')));
  const text = formatFixture(sanitizeReport(raw, { root: path.resolve(root) }));
  const leaks = findLeaks(text);
  if (leaks.length > 0) {
    console.error(`error: the sanitized report still contains ${leaks.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  await writeFile(output, text, 'utf8');
  console.log(`sanitize-fixture: wrote ${output}`);
}

if (isMainModule(import.meta.url)) {
  await main();
}
