// Reads the inputs of a command and runs the shared pipeline.
import { stat } from 'node:fs/promises';
import path, { resolve } from 'node:path';
import { DEFAULT_POLICY, MAX_POLICY_CHARS, analyzeRuns, groupReports, mergeRuns, parsePolicy, parseReport, type Analysis, type PlaywrightRun } from '@sorevalo/testdrift-core';
import { STDIN_PATH, quote } from './args.js';
import { InputError, decodeUtf8, readCapped, readFileCapped, readReportCapped, type InputSource } from './input.js';

/**
 * A UTF-8 policy file with more bytes than this has more than
 * MAX_POLICY_CHARS UTF-16 code units, which core rejects anyway.
 */
const MAX_POLICY_BYTES = MAX_POLICY_CHARS * 3;

export interface AnalyzeInputsOptions {
  readonly cwd: string;
  /** Files, HTML report directories, or `-`. */
  readonly reports: readonly string[];
  readonly baseline: string | undefined;
  readonly policy: string | undefined;
  /** Read steps, attachments, and console output as well. */
  readonly details: boolean;
  readonly stdin: () => AsyncIterable<Uint8Array | string>;
}

/** One of the reports that a run was read from. */
export interface ReportPart {
  /** As the user wrote it. */
  readonly path: string;
  readonly run: PlaywrightRun;
}

export interface AnalyzedInputs {
  readonly analysis: Analysis;
  /** In the order in which their tests follow each other in the analyzed run. */
  readonly parts: readonly ReportPart[];
}

/** The text of a policy file; undefined when none is given. */
export async function readPolicyText(cwd: string, policy: string | undefined): Promise<string | undefined> {
  if (policy === undefined) return undefined;
  return decodeUtf8(await readFileCapped(resolve(cwd, policy), MAX_POLICY_BYTES, { subject: 'policy', displayPath: policy, limitName: 'the policy size limit' }));
}

/** The text of a baseline report; undefined when none is given. */
export async function readBaselineText(cwd: string, baseline: string | undefined, maxBytes: number): Promise<string | undefined> {
  if (baseline === undefined) return undefined;
  return decodeUtf8(await readReportCapped(resolve(cwd, baseline), maxBytes, { subject: 'baseline report', displayPath: baseline, limitName: 'limits.maxReportBytes' }));
}

/** The folder of a report: the one the user named, or the one that holds the file. */
export async function reportFolder(cwd: string, report: string): Promise<string> {
  const absolute = resolve(cwd, report);
  const isDirectory = await stat(absolute).then(
    (entry) => entry.isDirectory(),
    () => false,
  );
  return isDirectory ? absolute : path.dirname(absolute);
}

/** The TestDrift reporter saves the root directory relative to its report, so that the file names no local folder. */
async function withLocatedRoot(run: PlaywrightRun, cwd: string, report: string): Promise<PlaywrightRun> {
  const { rootDir } = run.info;
  if (rootDir === null || report === STDIN_PATH || path.isAbsolute(rootDir) || /^[A-Za-z]:/.test(rootDir)) return run;
  return { ...run, info: { ...run.info, rootDir: resolve(await reportFolder(cwd, report), rootDir) } };
}

/** `"a", "b", and "c"`, as the user wrote them. */
export function quotedList(parts: readonly ReportPart[]): string {
  const names = parts.map((part) => quote(part.path));
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1) ?? ''}`;
}

/** Several reports must be the parts of one run; runs that share tests are compared, not joined. */
function inOneRun(parts: readonly ReportPart[]): readonly ReportPart[] {
  const groups = groupReports(parts.map((part) => part.run)).map((runs) => runs.flatMap((run) => parts.find((part) => part.run === run) ?? []));
  const [first = [], second] = groups;
  if (second !== undefined) {
    const nothingRan = parts.filter(({ run }) => run.tests.length === 0 && run.info.errors > 0);
    if (nothingRan.length > 0) {
      throw new InputError(`No test ran in ${quotedList(nothingRan)}, and Playwright recorded an error there. Check the test filter (--grep, --project, shard) and the test directory, or leave the report out.`);
    }
    const names = groups.map((group) => group.map((part) => quote(part.path)).join(' and '));
    throw new InputError(`These reports are ${String(groups.length)} different runs: ${names.join('; ')}. Pass the reports of one run, and another run with --baseline.`);
  }
  return first;
}

export async function analyzeInputs(options: AnalyzeInputsOptions): Promise<AnalyzedInputs> {
  const { cwd, reports, details } = options;
  const policyText = await readPolicyText(cwd, options.policy);
  // The policy decides the report size limit, so it is parsed first.
  const policy = policyText === undefined ? DEFAULT_POLICY : parsePolicy(policyText);
  const { maxReportBytes } = policy.limits;
  const parts: ReportPart[] = [];
  for (const report of reports) {
    // With several reports, a message has to say which one it is about.
    const subject = reports.length === 1 ? 'report' : `report ${quote(report)}`;
    const source: InputSource = { subject: 'report', displayPath: report, limitName: 'limits.maxReportBytes' };
    const bytes = report === STDIN_PATH ? await readCapped(options.stdin(), maxReportBytes, source) : await readReportCapped(resolve(cwd, report), maxReportBytes, source);
    parts.push({ path: report, run: await withLocatedRoot(parseReport(decodeUtf8(bytes), { maxReportBytes, subject, details }), cwd, report) });
  }
  const baselineText = await readBaselineText(cwd, options.baseline, maxReportBytes);
  const baseline = baselineText === undefined ? null : parseReport(baselineText, { maxReportBytes, subject: 'baseline report' });
  const joined = parts.length === 1 ? parts : inOneRun(parts);
  return { analysis: analyzeRuns(mergeRuns(joined.map((part) => part.run)), baseline, policy), parts: joined };
}
