// A finished run in the shape of Playwright's JSON report: once in full, with
// the steps that the JSON reporter leaves out, for the page, and once as the
// small copy that is saved next to it.
//
// Playwright's types are described here instead of imported, so the package
// has no dependency on it; test/reporter.test.ts checks them against the
// installed version.
import path from 'node:path';
import type { RunInfo } from '@sorevalo/testdrift-core';

interface Location {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}
export interface RunError {
  readonly message?: string;
  readonly stack?: string;
  readonly value?: string;
  readonly snippet?: string;
  readonly location?: Location;
}
interface RunStep {
  readonly title: string;
  readonly startTime: Date;
  readonly duration: number;
  readonly error?: RunError;
  readonly location?: Location;
  readonly steps: readonly RunStep[];
}
interface RunAnnotation {
  readonly type: string;
  readonly description?: string;
}
interface RunResult {
  readonly retry: number;
  readonly workerIndex: number;
  readonly parallelIndex: number;
  readonly status: string;
  readonly startTime: Date;
  readonly duration: number;
  readonly errors: readonly RunError[];
  readonly attachments: readonly { readonly name: string; readonly contentType: string; readonly path?: string; readonly body?: Uint8Array }[];
  readonly stdout: readonly (string | Uint8Array)[];
  readonly stderr: readonly (string | Uint8Array)[];
  readonly steps: readonly RunStep[];
  readonly annotations?: readonly RunAnnotation[];
}
interface RunTest {
  readonly id: string;
  readonly title: string;
  readonly location: Location;
  readonly annotations: readonly RunAnnotation[];
  readonly tags?: readonly string[];
  readonly results: readonly RunResult[];
  outcome(): string;
}
export interface RunSuite {
  readonly title: string;
  readonly suites: readonly RunSuite[];
  readonly tests: readonly RunTest[];
  readonly location?: Location;
}
export interface RunConfig {
  readonly rootDir: string;
  readonly version: string;
  readonly workers: number;
  readonly metadata?: unknown;
  readonly shard?: { readonly current: number; readonly total: number } | null;
}
export interface RunOutcome {
  readonly status: string;
  readonly startTime: Date;
  readonly duration: number;
  /** What went wrong outside of tests, such as "No tests found". */
  readonly errors: readonly RunError[];
}

type Json = Record<string, unknown>;

const posix = (file: string): string => file.split(path.sep).join('/');

/**
 * How a run is written. Every field is named here, never copied as it comes:
 * on CI Playwright hands a reporter much more than TestDrift reads, such as
 * the author's e-mail address and the diff of the pull request.
 */
interface Form {
  readonly rootDir: string | null;
  readonly metadata: unknown;
  /** Steps, attachments, and console output. */
  readonly details: boolean;
  readonly file: (file: string) => string;
  /** Rewrites a text that may name files, such as an error with its stack. */
  readonly text: (text: string) => string;
}

/** Playwright wraps the message and the code frame in one text; so do its other reporters. */
function errorJson(error: RunError, form: Form): Json {
  const text = error.message ?? error.value ?? '';
  const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 10);
  const { location } = error;
  return {
    message: form.text([text, error.snippet, frames.join('\n')].filter((part) => part !== undefined && part !== '').join('\n\n')),
    ...(location === undefined ? {} : { location: { file: form.file(location.file), line: location.line, column: location.column } }),
  };
}

/** Playwright adds the place of an annotation, which nothing here needs. */
function annotationJson({ type, description }: RunAnnotation): Json {
  return { type, ...(description === undefined ? {} : { description }) };
}

function stepJson(step: RunStep): Json {
  return {
    title: step.title,
    startTime: step.startTime.toISOString(),
    duration: Math.max(0, step.duration),
    ...(step.error === undefined ? {} : { error: { message: step.error.message ?? step.error.value ?? '' } }),
    ...(step.location === undefined ? {} : { location: step.location }),
    steps: step.steps.map(stepJson),
  };
}

function outputJson(chunks: readonly (string | Uint8Array)[]): Json[] {
  return chunks.map((chunk) => (typeof chunk === 'string' ? { text: chunk } : { buffer: Buffer.from(chunk).toString('base64') }));
}

function resultJson(result: RunResult, form: Form): Json {
  const errors = result.errors.map((error) => errorJson(error, form));
  const { details } = form;
  return {
    workerIndex: result.workerIndex,
    parallelIndex: result.parallelIndex,
    status: result.status,
    duration: Math.max(0, result.duration),
    retry: result.retry,
    startTime: result.startTime.toISOString(),
    ...(errors[0] === undefined ? {} : { error: { message: form.text(result.errors[0]?.message ?? result.errors[0]?.value ?? '') } }),
    errors,
    annotations: (result.annotations ?? []).map(annotationJson),
    steps: details ? result.steps.map(stepJson) : [],
    stdout: details ? outputJson(result.stdout) : [],
    stderr: details ? outputJson(result.stderr) : [],
    attachments: (details ? result.attachments : []).map(({ name, contentType, path: file, body }) => ({ name, contentType, ...(file === undefined ? {} : { path: file }), ...(body === undefined ? {} : { body: Buffer.from(body).toString('base64') }) })),
  };
}

function suiteJson(suite: RunSuite, projectName: string, rootDir: string, form: Form): Json {
  return {
    title: suite.title,
    specs: suite.tests.map((test) => ({
      id: test.id,
      title: test.title,
      file: posix(path.relative(rootDir, test.location.file)),
      line: test.location.line,
      column: test.location.column,
      tags: (test.tags ?? []).map((tag) => tag.replace(/^@/, '')),
      tests: [{ projectName, status: test.outcome(), annotations: test.annotations.map(annotationJson), results: test.results.map((result) => resultJson(result, form)) }],
    })),
    suites: suite.suites.map((child) => suiteJson(child, projectName, rootDir, form)),
  };
}

function countOutcomes(suite: RunSuite, counts: Record<string, number>): Record<string, number> {
  for (const test of suite.tests) counts[test.outcome()] = (counts[test.outcome()] ?? 0) + 1;
  for (const child of suite.suites) countOutcomes(child, counts);
  return counts;
}

/** The finished run in the shape of Playwright's JSON report. The root suite holds projects, those hold files. */
function runJson(config: RunConfig, root: RunSuite, outcome: RunOutcome, form: Form): Json {
  const counts = countOutcomes(root, {});
  return {
    config: { rootDir: form.rootDir, version: config.version, workers: config.workers, shard: config.shard ?? null, metadata: form.metadata },
    suites: root.suites.flatMap((project) => project.suites.map((file) => suiteJson(file, project.title, config.rootDir, form))),
    errors: outcome.errors.map((error) => ({ message: form.text(error.message ?? error.value ?? '') })),
    stats: { startTime: outcome.startTime.toISOString(), duration: outcome.duration, expected: counts['expected'] ?? 0, skipped: counts['skipped'] ?? 0, unexpected: counts['unexpected'] ?? 0, flaky: counts['flaky'] ?? 0 },
  };
}

const same = (text: string): string => text;

/** The whole run, for the report. It stays in memory. */
export function runToJson(config: RunConfig, root: RunSuite, outcome: RunOutcome): Json {
  return runJson(config, root, outcome, { rootDir: config.rootDir, metadata: config.metadata ?? {}, details: true, file: same, text: same });
}

const homeFolder = (): string => process.env['HOME'] ?? process.env['USERPROFILE'] ?? '';

/** Rewrites paths of this machine: relative to the root directory inside the project, below `~` elsewhere. */
export function pathWriter(rootDir: string, projectDir: string, homeDir = homeFolder()): (text: string) => string {
  const folders: (readonly [from: string, to: string])[] = [[rootDir, '']];
  // `../pages/cart.ts` for a page object beside the folder of the tests.
  for (let [dir, up] = [rootDir, '']; dir !== projectDir && isInside(projectDir, dir); ) {
    [dir, up] = [path.dirname(dir), `${up}../`];
    folders.push([dir, up]);
  }
  const prefixes = folders.flatMap(([from, to]) => [...new Set([from + path.sep, `${posix(from)}/`])].map((prefix) => [prefix, to] as const));
  // `/Users/ana`, but not the beginning of `/Users/anastasia`.
  const ownHome = homeDir.replace(/[\\/]+$/, '');
  const home = [...new Set([ownHome, posix(ownHome)])].filter((dir) => dir !== '').map((dir) => new RegExp(`${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g'));
  return (text) => {
    const local = prefixes.reduce((result, [prefix, to]) => result.replaceAll(prefix, to), text);
    return home.reduce((result, pattern) => result.replace(pattern, '~'), local);
  };
}

function isInside(dir: string, target: string): boolean {
  const relative = path.relative(dir, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * What `report.json` keeps next to the page: enough to compare with, to judge
 * again, and to point at the failing line. The folder of a report is passed
 * on, so it holds the facts that TestDrift reads and nothing else about the
 * commit, and names no folder of this machine.
 */
export function savedRun(config: RunConfig, root: RunSuite, outcome: RunOutcome, info: RunInfo, dirs: { readonly project: string; readonly report: string }): Json {
  const write = pathWriter(config.rootDir, dirs.project);
  const located = isInside(dirs.project, config.rootDir) && isInside(dirs.project, dirs.report);
  return runJson(config, root, outcome, {
    rootDir: located ? posix(path.relative(dirs.report, config.rootDir)) || '.' : null,
    metadata: {
      ...(info.workers === null ? {} : { actualWorkers: info.workers }),
      gitCommit: { hash: info.commit, branch: info.branch, subject: info.commitSubject },
      ci: { prTitle: info.pullRequestTitle, prHref: info.pullRequestUrl, buildHref: info.buildUrl },
    },
    details: false,
    file: (file) => posix(write(file)),
    text: write,
  });
}
