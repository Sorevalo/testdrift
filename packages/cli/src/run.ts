// `testdrift` without process globals: every input and output goes through
// CliIo, so tests run the whole command in memory.
import { appendFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  DEFAULT_POLICY,
  MAX_POLICY_CHARS,
  ParseError,
  analyzeReports,
  parsePolicy,
  renderJson,
  type Analysis,
  type Verdict,
} from '@sorevalo/testdrift-core';
import { HELP_TEXT, STDIN_PATH, UsageError, parseArgs, quote, type CheckOptions, type OutputFormat } from './args.js';
import { capStepSummary, renderGithub } from './github.js';
import { InputError, decodeUtf8, readCapped, readFileCapped, readReportCapped, type InputSource } from './input.js';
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
  readonly writeStdout: (text: string) => Promise<void>;
  readonly writeStderr: (text: string) => Promise<void>;
}

/**
 * A UTF-8 policy file with more bytes than this has more than
 * MAX_POLICY_CHARS UTF-16 code units, which core rejects anyway.
 */
const MAX_POLICY_BYTES = MAX_POLICY_CHARS * 3;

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

function render(format: OutputFormat, analysis: Analysis): string {
  switch (format) {
    case 'md':
      return analysis.markdown;
    case 'json':
      return renderJson(analysis);
    case 'github':
      return renderGithub(analysis);
  }
}

function plural(count: number, singular: string): string {
  return `${String(count)} ${count === 1 ? singular : `${singular}s`}`;
}

function statusLine(analysis: Analysis, exitCode: ExitCode, options: CheckOptions, color: boolean): string {
  const { verdict, rules } = analysis.evaluation;
  const failRules = rules.filter((rule) => rule.level === 'FAIL').length;
  const detail = rules.length === 0 ? 'no policy rule triggered' : `${plural(failRules, 'FAIL rule')} and ${plural(rules.length - failRules, 'WARN rule')} triggered`;
  const colorName = verdict === 'PASS' ? 'green' : verdict === 'WARN' ? 'yellow' : 'red';
  const strictNote = verdict === 'WARN' ? (options.strict ? ', --strict' : ', WARN passes without --strict') : '';
  const written = options.out === undefined ? '' : `; ${options.format} report written to ${quote(options.out)}`;
  return `testdrift: ${paint(verdict, colorName, color)}: ${detail} (exit code ${String(exitCode)}${strictNote})${written}.\n`;
}

async function readInputs(options: CheckOptions, io: CliIo): Promise<Analysis> {
  const policyText =
    options.policy === undefined
      ? undefined
      : decodeUtf8(
          await readFileCapped(resolve(io.cwd, options.policy), MAX_POLICY_BYTES, {
            subject: 'policy',
            displayPath: options.policy,
            limitName: 'the policy size limit',
          }),
        );
  // The policy decides the report size limit, so it is parsed first.
  const policy = policyText === undefined ? DEFAULT_POLICY : parsePolicy(policyText);
  const maxBytes = policy.limits.maxReportBytes;
  const reportSource: InputSource = { subject: 'report', displayPath: options.report, limitName: 'limits.maxReportBytes' };

  let reportBytes: Uint8Array;
  if (options.report === STDIN_PATH) {
    if (io.stdinIsTTY) throw new UsageError('--report - reads the report from standard input, but standard input is a terminal; pipe a report into testdrift.');
    reportBytes = await readCapped(io.stdin(), maxBytes, reportSource);
  } else {
    reportBytes = await readReportCapped(resolve(io.cwd, options.report), maxBytes, reportSource);
  }
  const baselineText =
    options.baseline === undefined
      ? undefined
      : decodeUtf8(
          await readReportCapped(resolve(io.cwd, options.baseline), maxBytes, {
            subject: 'baseline report',
            displayPath: options.baseline,
            limitName: 'limits.maxReportBytes',
          }),
        );
  return analyzeReports({ reportText: decodeUtf8(reportBytes), baselineText, policyText });
}

async function writeOutputs(options: CheckOptions, io: CliIo, analysis: Analysis): Promise<void> {
  const output = render(options.format, analysis);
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
  let analysis: Analysis;
  try {
    analysis = await readInputs(options, io);
    await writeOutputs(options, io, analysis);
  } catch (error) {
    if (!(error instanceof ParseError || error instanceof InputError || error instanceof UsageError)) throw error;
    await writeError(io, error.message);
    return EXIT_ERROR;
  }
  const exitCode = exitCodeFor(analysis.evaluation.verdict, options.strict);
  await io.writeStderr(statusLine(analysis, exitCode, options, colorEnabled(io)));
  return exitCode;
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
  switch (command.kind) {
    case 'help':
      await io.writeStdout(HELP_TEXT);
      return EXIT_OK;
    case 'version':
      await io.writeStdout(`${VERSION}\n`);
      return EXIT_OK;
    case 'check':
      return runCheck(command.options, io);
  }
}
