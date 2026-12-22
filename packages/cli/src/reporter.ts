// The Playwright reporter: `reporter: [['testdrift/reporter']]` writes the
// TestDrift report at the end of every run, in place of Playwright's own HTML
// report. It turns the finished run into the shape of Playwright's JSON
// report, with the steps that the JSON reporter leaves out, and hands it to
// the same pipeline as `testdrift report`.
//
// Playwright's types are described here instead of imported, so the package
// has no dependency on it; test/reporter.test.ts checks them against the
// installed version.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_POLICY, ParseError, analyzeReports, parsePolicy } from '@sorevalo/testdrift-core';
import { readBaselineText, readPolicyText } from './analyze.js';
import { DEFAULT_REPORT_DIR } from './args.js';
import { updateHistory } from './history.js';
import { InputError } from './input.js';
import { openInBrowser } from './open.js';
import { reportSummary } from './report/summary.js';
import { writeReport } from './report/write.js';

export interface TestDriftReporterOptions {
  /** Folder of the report, relative to the config file (default: `testdrift-report`). */
  readonly outputFolder?: string;
  /** Title of the report (default: the name of the config file's folder). */
  readonly title?: string;
  /** A report of another run, for example of the main branch, to show what changed. */
  readonly baseline?: string;
  /** Policy file (version 1). */
  readonly policy?: string;
  /** File that remembers earlier runs; this run is added. */
  readonly history?: string;
  /** Put screenshots into the page, without a `data` folder. */
  readonly singleFile?: boolean;
  /** When to open the report in the browser (default: `never`). Never on CI. */
  readonly open?: 'never' | 'on-failure' | 'always';
  readonly theme?: 'dark' | 'light';
  /** Fail the run when the policy verdict is FAIL, for example for a skip without a reason (default: false). */
  readonly failOnVerdict?: boolean;
  /** Set by Playwright: the folder of the config file. */
  readonly configDir?: string;
}

interface Location {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}
interface RunError {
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
interface RunSuite {
  readonly title: string;
  readonly suites: readonly RunSuite[];
  readonly tests: readonly RunTest[];
  readonly location?: Location;
}
interface RunConfig {
  readonly rootDir: string;
  readonly version: string;
  readonly workers: number;
  readonly metadata?: unknown;
  readonly shard?: { readonly current: number; readonly total: number } | null;
}
interface RunOutcome {
  readonly status: string;
  readonly startTime: Date;
  readonly duration: number;
}

type Json = Record<string, unknown>;

const posix = (file: string): string => file.split(path.sep).join('/');

/** Playwright wraps the message and the code frame in one text; so do its other reporters. */
function errorJson(error: RunError): Json {
  const text = error.message ?? error.value ?? '';
  const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 10);
  return {
    message: [text, error.snippet, frames.join('\n')].filter((part) => part !== undefined && part !== '').join('\n\n'),
    ...(error.location === undefined ? {} : { location: error.location }),
  };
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

function resultJson(result: RunResult): Json {
  const errors = result.errors.map(errorJson);
  return {
    workerIndex: result.workerIndex,
    parallelIndex: result.parallelIndex,
    status: result.status,
    duration: Math.max(0, result.duration),
    retry: result.retry,
    startTime: result.startTime.toISOString(),
    ...(errors[0] === undefined ? {} : { error: { message: result.errors[0]?.message ?? result.errors[0]?.value ?? '' } }),
    errors,
    annotations: result.annotations ?? [],
    steps: result.steps.map(stepJson),
    stdout: outputJson(result.stdout),
    stderr: outputJson(result.stderr),
    attachments: result.attachments.map(({ name, contentType, path: file, body }) => ({ name, contentType, ...(file === undefined ? {} : { path: file }), ...(body === undefined ? {} : { body: Buffer.from(body).toString('base64') }) })),
  };
}

function suiteJson(suite: RunSuite, projectName: string, rootDir: string): Json {
  return {
    title: suite.title,
    specs: suite.tests.map((test) => ({
      id: test.id,
      title: test.title,
      file: posix(path.relative(rootDir, test.location.file)),
      line: test.location.line,
      column: test.location.column,
      tags: (test.tags ?? []).map((tag) => tag.replace(/^@/, '')),
      tests: [{ projectName, status: test.outcome(), annotations: test.annotations, results: test.results.map(resultJson) }],
    })),
    suites: suite.suites.map((child) => suiteJson(child, projectName, rootDir)),
  };
}

function countOutcomes(suite: RunSuite, counts: Record<string, number>): Record<string, number> {
  for (const test of suite.tests) counts[test.outcome()] = (counts[test.outcome()] ?? 0) + 1;
  for (const child of suite.suites) countOutcomes(child, counts);
  return counts;
}

/** The finished run in the shape of Playwright's JSON report. The root suite holds projects, those hold files. */
export function runToJson(config: RunConfig, root: RunSuite, outcome: RunOutcome): Json {
  const counts = countOutcomes(root, {});
  return {
    config: { rootDir: config.rootDir, version: config.version, workers: config.workers, shard: config.shard ?? null, metadata: config.metadata ?? {} },
    suites: root.suites.flatMap((project) => project.suites.map((file) => suiteJson(file, project.title, config.rootDir))),
    errors: [],
    stats: { startTime: outcome.startTime.toISOString(), duration: outcome.duration, expected: counts['expected'] ?? 0, skipped: counts['skipped'] ?? 0, unexpected: counts['unexpected'] ?? 0, flaky: counts['flaky'] ?? 0 },
  };
}

/** Leaves out what only the viewer needs, so the saved file stays small enough to keep as a baseline. */
function withoutDetails(report: Json): Json {
  const heavy = new Set(['steps', 'stdout', 'stderr', 'attachments']);
  return JSON.parse(JSON.stringify(report, (key, value: unknown) => (heavy.has(key) ? [] : value))) as Json;
}

export default class TestDriftReporter {
  readonly #options: TestDriftReporterOptions;
  #config: RunConfig | undefined;
  #root: RunSuite | undefined;

  constructor(options: TestDriftReporterOptions = {}) {
    this.#options = options;
  }

  /** Lets Playwright add its own terminal reporter when this is the only one. */
  printsToStdio(): boolean {
    return false;
  }

  onBegin(config: RunConfig, suite: RunSuite): void {
    this.#config = config;
    this.#root = suite;
  }

  async onEnd(result: RunOutcome): Promise<{ status?: 'failed' } | undefined> {
    if (this.#config === undefined || this.#root === undefined) return undefined;
    try {
      return await this.#write(this.#config, this.#root, result);
    } catch (error) {
      // A report that cannot be written must not hide the result of the tests.
      const known = error instanceof ParseError || error instanceof InputError;
      process.stderr.write(`testdrift: the report was not written: ${known ? error.message : error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      return undefined;
    }
  }

  async #write(config: RunConfig, root: RunSuite, outcome: RunOutcome): Promise<{ status?: 'failed' } | undefined> {
    const options = this.#options;
    const baseDir = options.configDir ?? process.cwd();
    const displayDir = options.outputFolder ?? DEFAULT_REPORT_DIR;
    const outDir = path.resolve(baseDir, displayDir);
    const report = runToJson(config, root, outcome);
    const reportText = JSON.stringify(report);
    const policyText = await readPolicyText(baseDir, options.policy);
    const policy = policyText === undefined ? DEFAULT_POLICY : parsePolicy(policyText);
    const baselineText = await readBaselineText(baseDir, options.baseline, policy.limits.maxReportBytes);
    // The size limit guards against foreign files; this run is our own.
    const unlimited = JSON.stringify({ ...policy, limits: { ...policy.limits, maxReportBytes: Math.max(policy.limits.maxReportBytes, reportText.length) } });
    const analysis = analyzeReports({ reportText, baselineText, policyText: unlimited, details: true });
    const history = options.history === undefined ? undefined : await updateHistory(path.resolve(baseDir, options.history), options.history, analysis, 'this run');
    const written = await writeReport({
      analysis,
      title: options.title ?? path.basename(path.resolve(baseDir)),
      history,
      sourceOf: () => ({ kind: 'live' }),
      outDir,
      displayDir,
      embed: options.singleFile ?? false,
      theme: options.theme ?? 'dark',
    });
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'report.json'), `${JSON.stringify(withoutDetails(report))}\n`, 'utf8');

    const color = process.stdout.isTTY && (process.env['NO_COLOR'] ?? '') === '';
    const codes = { red: 31, yellow: 33, green: 32 } as const;
    process.stdout.write(
      reportSummary(written, { path: path.join(path.relative(process.cwd(), outDir), 'index.html'), paint: (text, name) => (color ? `\u001b[${String(codes[name])}m${text}\u001b[39m` : text) }),
    );
    const failed = outcome.status !== 'passed';
    const open = options.open ?? 'never';
    if ((process.env['CI'] ?? '') === '' && (open === 'always' || (open === 'on-failure' && failed))) openInBrowser(written.indexPath);
    return options.failOnVerdict === true && written.model.verdict === 'FAIL' ? { status: 'failed' } : undefined;
  }
}
