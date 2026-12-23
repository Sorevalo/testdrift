// The Playwright reporter: `reporter: [['testdrift/reporter']]` writes the
// TestDrift report at the end of every run, in place of Playwright's own HTML
// report. It hands the finished run to the same pipeline as `testdrift report`.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_POLICY, ParseError, analyzeReports, parsePolicy } from '@sorevalo/testdrift-core';
import { readBaselineText, readPolicyText } from './analyze.js';
import { DEFAULT_REPORT_DIR } from './args.js';
import { updateHistory } from './history.js';
import { InputError, SAVED_RUN } from './input.js';
import { openInBrowser } from './open.js';
import { runToJson, savedRun, type RunConfig, type RunError, type RunOutcome, type RunSuite } from './report/run-json.js';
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

export default class TestDriftReporter {
  readonly #options: TestDriftReporterOptions;
  #config: RunConfig | undefined;
  #root: RunSuite | undefined;
  readonly #errors: RunError[] = [];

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

  /** An error outside of tests. "No tests found" tells an empty run from a shard that got no tests. */
  onError(error: RunError): void {
    this.#errors.push(error);
  }

  async onEnd(result: Omit<RunOutcome, 'errors'>): Promise<{ status?: 'failed' } | undefined> {
    if (this.#config === undefined || this.#root === undefined) return undefined;
    try {
      return await this.#write(this.#config, this.#root, { status: result.status, startTime: result.startTime, duration: result.duration, errors: this.#errors });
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
    const reportText = JSON.stringify(runToJson(config, root, outcome));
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
    const saved = savedRun(config, root, outcome, analysis.current.run.info, { project: path.resolve(baseDir), report: outDir });
    await writeFile(path.join(outDir, SAVED_RUN), `${JSON.stringify(saved)}\n`, 'utf8');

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
