// `testdrift` without process globals: every input and output goes through
// CliIo, so tests run the whole command in memory.
import { appendFile, writeFile } from 'node:fs/promises';
import path, { resolve } from 'node:path';
import { ParseError, renderJson, type Analysis, type Verdict } from '@sorevalo/testdrift-core';
import { HELP_TEXT, STDIN_PATH, UsageError, parseArgs, quote, type CheckOptions, type OutputFormat, type ReportOptions } from './args.js';
import { analyzeInputs, quotedList, reportFolder, type ReportPart } from './analyze.js';
import { SEARCHED_PLACES, findReport } from './find-report.js';
import { capStepSummary, renderGithub } from './github.js';
import { updateHistory } from './history.js';
import { InputError } from './input.js';
import { reportSummary } from './report/summary.js';
import type { AttachmentSource } from './report/files.js';
import { writeReport } from './report/write.js';
import { VERSION } from './version.js';

/** 0: PASS, or WARN without --strict. 1: FAIL, or WARN with --strict. 2: usage, file, policy, or parse error. */
export type ExitCode = 0 | 1 | 2;

export const EXIT_OK: ExitCode = 0;
export const EXIT_VERDICT_FAILED: ExitCode = 1;
export const EXIT_ERROR: ExitCode = 2;

/** Everything the command reads from and writes to its environment. */
export interface CliIo {
  /** Directory that relative paths resolve against. */
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Standard input, opened only when `--report -` asks for it. */
  readonly stdin: () => AsyncIterable<Uint8Array | string>;
  readonly stdinIsTTY: boolean;
  readonly stderrIsTTY: boolean;
  readonly stdoutIsTTY?: boolean;
  readonly writeStdout: (text: string) => Promise<void>;
  readonly writeStderr: (text: string) => Promise<void>;
  /** Opens a file in the default browser, for `testdrift report --open`. */
  readonly openFile?: ((file: string) => void) | undefined;
}

const ANSI = { red: '\u001b[31m', yellow: '\u001b[33m', green: '\u001b[32m', reset: '\u001b[39m' } as const;

/** Colour only on a terminal, and never when NO_COLOR is set to a non-empty value (https://no-color.org). */
function colorEnabled(io: CliIo): boolean {
  const noColor = io.env.NO_COLOR;
  return io.stderrIsTTY && (noColor === undefined || noColor === '') && io.env.TERM !== 'dumb';
}

function paint(text: string, color: keyof typeof ANSI, enabled: boolean): string {
  return enabled ? `${ANSI[color]}${text}${ANSI.reset}` : text;
}

async function writeError(io: CliIo, message: string): Promise<void> {
  await io.writeStderr(`testdrift: ${paint('error', 'red', colorEnabled(io))}: ${message}\n`);
}

function exitCodeFor(verdict: Verdict, strict: boolean): ExitCode {
  if (verdict === 'FAIL' || (verdict === 'WARN' && strict)) return EXIT_VERDICT_FAILED;
  return EXIT_OK;
}

function render(format: OutputFormat, analysis: Analysis, io: CliIo): string {
  switch (format) {
    case 'md':
      return analysis.markdown;
    case 'json':
      return renderJson(analysis);
    case 'github':
      return renderGithub(analysis, { workspace: io.env.GITHUB_WORKSPACE || io.cwd });
  }
}

function plural(count: number, singular: string): string {
  return `${String(count)} ${count === 1 ? singular : `${singular}s`}`;
}

const VERDICT_COLOR: Readonly<Record<Verdict, keyof typeof ANSI>> = { PASS: 'green', WARN: 'yellow', FAIL: 'red' };

function statusLine(analysis: Analysis, exitCode: ExitCode, options: CheckOptions, color: boolean): string {
  const { verdict, rules } = analysis.evaluation;
  const failRules = rules.filter((rule) => rule.level === 'FAIL').length;
  const detail = rules.length === 0 ? 'no policy rule triggered' : `${plural(failRules, 'FAIL rule')} and ${plural(rules.length - failRules, 'WARN rule')} triggered`;
  const strictNote = verdict === 'WARN' ? (options.strict ? ', --strict' : ', WARN passes without --strict') : '';
  const written = options.out === undefined ? '' : `; ${options.format} report written to ${quote(options.out)}`;
  return `testdrift: ${paint(verdict, VERDICT_COLOR[verdict], color)}: ${detail} (exit code ${String(exitCode)}${strictNote})${written}.\n`;
}

/** The reports the user named, or the first one in the default places. */
async function reportPaths(named: readonly string[], io: CliIo): Promise<readonly string[]> {
  if (named.length > 0) return named;
  const found = await findReport(io.cwd);
  if (found === undefined) throw new UsageError(`no report given and none found in ${SEARCHED_PLACES}. Pass the path of a Playwright JSON report, an HTML report folder, or its index.html.`);
  await io.writeStderr(`testdrift: reading ${quote(found)}.\n`);
  return [found];
}

/** A run that lacks a shard can look better than it is. */
async function warnIfIncomplete(io: CliIo, analysis: Analysis): Promise<void> {
  const { missingShards } = analysis.current.run.info;
  if (missingShards.length === 0) return;
  await io.writeStderr(`testdrift: ${paint('warning', 'yellow', colorEnabled(io))}: the run is not complete, no report covers ${missingShards.length === 1 ? 'shard' : 'shards'} ${missingShards.join(', ')}.\n`);
}

/** A shard can end up without tests. The reader learns which one, in case it was meant to have some. */
async function nameEmptyReports(io: CliIo, parts: readonly ReportPart[]): Promise<void> {
  const empty = parts.filter(({ run }) => run.tests.length === 0);
  if (empty.length === 0 || empty.length === parts.length) return;
  await io.writeStderr(`testdrift: ${quotedList(empty)} ${empty.length === 1 ? 'has' : 'have'} no tests.\n`);
}

async function writeOutputs(options: CheckOptions, io: CliIo, analysis: Analysis): Promise<void> {
  const output = render(options.format, analysis, io);
  if (options.out === undefined) {
    await io.writeStdout(output);
  } else {
    try {
      await writeFile(resolve(io.cwd, options.out), output, 'utf8');
    } catch (error) {
      throw new InputError(`Cannot write the output file ${quote(options.out)}: ${error instanceof Error ? error.message : String(error)}.`);
    }
  }
  if (options.format !== 'github') return;
  const summaryFile = io.env.GITHUB_STEP_SUMMARY;
  if (summaryFile === undefined || summaryFile === '') {
    await io.writeStderr('testdrift: GITHUB_STEP_SUMMARY is not set, so the Markdown summary was not written.\n');
    return;
  }
  try {
    await appendFile(summaryFile, capStepSummary(analysis.markdown), 'utf8');
  } catch (error) {
    throw new InputError(`Cannot append to GITHUB_STEP_SUMMARY: ${error instanceof Error ? error.message : String(error)}.`);
  }
}

async function runCheck(options: CheckOptions, io: CliIo): Promise<ExitCode> {
  const reports = await reportPaths(options.reports, io);
  if (reports.includes(STDIN_PATH) && io.stdinIsTTY) throw new UsageError('--report - reads the report from standard input, but standard input is a terminal; pipe a report into testdrift.');
  const { analysis, parts } = await analyzeInputs({ cwd: io.cwd, reports, baseline: options.baseline, policy: options.policy, details: false, stdin: io.stdin });
  await writeOutputs(options, io, analysis);
  await nameEmptyReports(io, parts);
  await warnIfIncomplete(io, analysis);
  const exitCode = exitCodeFor(analysis.evaluation.verdict, options.strict);
  await io.writeStderr(statusLine(analysis, exitCode, options, colorEnabled(io)));
  return exitCode;
}

/** Where the attachments of a report may come from (report/files.ts). */
async function attachmentSource({ path: report, run }: ReportPart, cwd: string): Promise<AttachmentSource> {
  const reportDir = await reportFolder(cwd, report);
  return run.format === 'html' ? { kind: 'html', reportDir } : { kind: 'json', reportDir, allowedDirs: [cwd] };
}

/** The source of every test's attachments: the report that the test came from. */
async function attachmentSources(parts: readonly ReportPart[], analysis: Analysis, cwd: string): Promise<ReadonlyMap<string, AttachmentSource>> {
  const sources = new Map<string, AttachmentSource>();
  // The analyzed run holds the tests of every part, in order.
  let at = 0;
  for (const part of parts) {
    const source = await attachmentSource(part, cwd);
    for (const test of analysis.current.run.tests.slice(at, at + part.run.tests.length)) sources.set(test.id, source);
    at += part.run.tests.length;
  }
  return sources;
}

async function runReport(options: ReportOptions, io: CliIo): Promise<ExitCode> {
  const reports = await reportPaths(options.reports, io);
  const { analysis, parts } = await analyzeInputs({ cwd: io.cwd, reports, baseline: options.baseline, policy: options.policy, details: true, stdin: io.stdin });
  const sources = await attachmentSources(parts, analysis, io.cwd);
  const outDir = resolve(io.cwd, options.out);
  const written = await writeReport({
    analysis,
    title: options.title ?? path.basename(io.cwd),
    history: options.history === undefined ? undefined : await updateHistory(resolve(io.cwd, options.history), options.history, analysis, path.basename(resolve(io.cwd, parts[0]?.path ?? ''))),
    sourceOf: (testId) => sources.get(testId) ?? { kind: 'json', reportDir: io.cwd, allowedDirs: [] },
    outDir,
    displayDir: options.out,
    embed: options.singleFile,
    theme: options.theme,
  });
  await nameEmptyReports(io, parts);
  await warnIfIncomplete(io, analysis);
  const color = colorEnabled(io);
  await io.writeStdout(reportSummary(written, { path: path.join(options.out, 'index.html'), paint: (text, name) => paint(text, name, color && io.stdoutIsTTY === true) }));
  if (options.open) io.openFile?.(written.indexPath);
  return EXIT_OK;
}

/**
 * Runs `testdrift` with the arguments after the executable name and returns
 * the exit code. Unexpected exceptions (bugs) propagate to the caller.
 */
export async function runCli(args: readonly string[], io: CliIo): Promise<ExitCode> {
  let command;
  try {
    command = parseArgs(args);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    await writeError(io, `${error.message}\nRun "testdrift --help" for usage.`);
    return EXIT_ERROR;
  }
  try {
    switch (command.kind) {
      case 'help':
        await io.writeStdout(HELP_TEXT);
        return EXIT_OK;
      case 'version':
        await io.writeStdout(`${VERSION}\n`);
        return EXIT_OK;
      case 'check':
        return await runCheck(command.options, io);
      case 'report':
        return await runReport(command.options, io);
    }
  } catch (error) {
    if (!(error instanceof ParseError || error instanceof InputError || error instanceof UsageError)) throw error;
    await writeError(io, error.message);
    return EXIT_ERROR;
  }
}
