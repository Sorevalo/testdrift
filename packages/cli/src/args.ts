// Command-line parsing for `testdrift` (AGENTS.md §6). Hand-written rather than
// node:util parseArgs so that messages are identical on every supported Node.js
// version.

/** Output formats of `testdrift check`. */
export type OutputFormat = 'md' | 'json' | 'github';

export const OUTPUT_FORMATS: readonly OutputFormat[] = ['md', 'json', 'github'];

/** The value of `--report` that reads standard input. */
export const STDIN_PATH = '-';

/** Where `testdrift report` writes without `--out`. */
export const DEFAULT_REPORT_DIR = 'testdrift-report';

export interface CheckOptions {
  /**
   * Report files or HTML report directories, {@link STDIN_PATH} for standard
   * input, or empty to look in the default places. Several are the parts of
   * one run, such as its shards.
   */
  readonly reports: readonly string[];
  readonly baseline: string | undefined;
  readonly policy: string | undefined;
  readonly format: OutputFormat;
  /** Output file; standard output when undefined. */
  readonly out: string | undefined;
  /** WARN exits with 1 as well. */
  readonly strict: boolean;
}

export interface ReportOptions {
  /** Report files or HTML report directories, as in {@link CheckOptions}, but no standard input. */
  readonly reports: readonly string[];
  readonly baseline: string | undefined;
  readonly policy: string | undefined;
  /** History file to read, extend with this run, and write back. */
  readonly history: string | undefined;
  readonly out: string;
  readonly title: string | undefined;
  readonly theme: 'dark' | 'light';
  /** Put screenshots into the page, so one file can be passed on. */
  readonly singleFile: boolean;
  /** Open the report in the default browser. */
  readonly open: boolean;
}

export type Command =
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | { readonly kind: 'check'; readonly options: CheckOptions }
  | { readonly kind: 'report'; readonly options: ReportOptions };

/** A command line that cannot be run; exit code 2. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

const HELP_FLAGS: ReadonlySet<string> = new Set(['--help', '-h']);

/** Quotes a command-line value for a message, escaping control characters. */
export function quote(value: string): string {
  return JSON.stringify(value);
}

interface ParsedOptions {
  readonly values: ReadonlyMap<string, string>;
  readonly flags: ReadonlySet<string>;
  /** Arguments without a name, or the value of `--report`. */
  readonly reports: readonly string[];
}

/** Reads `--name value`, `--name=value`, flags, and the paths of reports. */
function parseOptions(args: readonly string[], valueNames: readonly string[], flagNames: readonly string[]): ParsedOptions {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const paths: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (arg === STDIN_PATH || !arg.startsWith('-')) {
      if (arg === '') throw new UsageError(`unexpected argument ${quote(arg)}.`);
      paths.push(arg);
      continue;
    }
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg : arg.slice(0, equals);
    if (flagNames.includes(name)) {
      if (equals !== -1) throw new UsageError(`${name} does not take a value.`);
      if (flags.has(name)) throw new UsageError(`${name} is given more than once.`);
      flags.add(name);
      continue;
    }
    if (!valueNames.includes(name)) throw new UsageError(`unknown option ${quote(name)}.`);
    if (values.has(name)) throw new UsageError(`${name} is given more than once.`);
    let value: string;
    if (equals !== -1) {
      value = arg.slice(equals + 1);
    } else {
      const next = args[index + 1];
      if (next === undefined || (next.startsWith('-') && next !== STDIN_PATH)) throw new UsageError(`${name} needs a value.`);
      value = next;
      index++;
    }
    if (value === '') throw new UsageError(`${name} needs a non-empty value.`);
    values.set(name, value);
  }
  const named = values.get('--report');
  const [extra] = paths;
  if (named !== undefined && extra !== undefined) throw new UsageError(`unexpected argument ${quote(extra)}: give the reports as paths or with --report, not both.`);
  const reports = named === undefined ? paths : [named];
  if (reports.length > 1 && reports.includes(STDIN_PATH)) throw new UsageError('"-" (standard input) cannot be combined with other reports.');
  return { values, flags, reports };
}

function parseCheck(args: readonly string[]): Command {
  const { values, flags, reports } = parseOptions(args, ['--report', '--baseline', '--policy', '--format', '--out'], ['--strict']);
  for (const name of ['--baseline', '--policy']) {
    if (values.get(name) === STDIN_PATH) throw new UsageError(`${name} cannot read standard input; only --report accepts "-".`);
  }
  if (values.get('--out') === STDIN_PATH) throw new UsageError('--out needs a file name; leave it out to write to standard output.');
  const format = OUTPUT_FORMATS.find((candidate) => candidate === (values.get('--format') ?? 'md'));
  if (format === undefined) throw new UsageError(`--format must be md, json, or github, found ${quote(values.get('--format') ?? '')}.`);
  return {
    kind: 'check',
    options: {
      reports,
      baseline: values.get('--baseline'),
      policy: values.get('--policy'),
      format,
      out: values.get('--out'),
      strict: flags.has('--strict'),
    },
  };
}

function parseReport(args: readonly string[]): Command {
  const { values, flags, reports } = parseOptions(args, ['--report', '--baseline', '--policy', '--history', '--out', '--title', '--theme'], ['--single-file', '--open']);
  for (const [name, value] of [['--report', reports[0]], ...['--baseline', '--policy', '--history', '--out'].map((name) => [name, values.get(name)] as const)] as const) {
    if (value === STDIN_PATH) throw new UsageError(`${name} needs a path; testdrift report does not use standard input or output.`);
  }
  const theme = values.get('--theme') ?? 'dark';
  if (theme !== 'dark' && theme !== 'light') throw new UsageError(`--theme must be dark or light, found ${quote(theme)}.`);
  return {
    kind: 'report',
    options: {
      reports,
      baseline: values.get('--baseline'),
      policy: values.get('--policy'),
      history: values.get('--history'),
      out: values.get('--out') ?? DEFAULT_REPORT_DIR,
      title: values.get('--title'),
      theme,
      singleFile: flags.has('--single-file'),
      open: flags.has('--open'),
    },
  };
}

/** Parses the arguments after the executable name. Throws {@link UsageError}. */
export function parseArgs(args: readonly string[]): Command {
  const [first, ...rest] = args;
  if (first === undefined) throw new UsageError('no command given.');
  if (HELP_FLAGS.has(first)) return { kind: 'help' };
  if (first === '--version') {
    const [extra] = rest;
    if (extra !== undefined) throw new UsageError(`unexpected argument ${quote(extra)} after --version.`);
    return { kind: 'version' };
  }
  if (first === 'check' || first === 'report') {
    if (rest.some((arg) => HELP_FLAGS.has(arg))) return { kind: 'help' };
    return first === 'check' ? parseCheck(rest) : parseReport(rest);
  }
  throw new UsageError(first.startsWith('-') ? `unknown option ${quote(first)}.` : `unknown command ${quote(first)}.`);
}

export const HELP_TEXT = `Usage: testdrift report [<file|dir>...] [options]
       testdrift check [<file|dir>...|-] [options]
       testdrift --version
       testdrift --help

Reads a Playwright JSON or HTML report. The format is detected from the
content. Without a path, testdrift looks in playwright-report/,
test-results/, and the current folder. Several paths are the parts of one
run, for example its shards: testdrift report shard-1 shard-2 shard-3

testdrift report   Writes an interactive HTML report: problems instead of a
                   list of failures, the code and page of each one, a
                   timeline, and what changed. It works offline.
  --out <dir>            Output folder (default: ${DEFAULT_REPORT_DIR})
  --baseline <file|dir>  Report of another run, for example of the main
                         branch, to show what changed
  --history <file>       File that remembers earlier runs; this run is added
  --policy <file>        Policy file (version 1)
  --title <text>         Title of the report
  --theme <theme>        dark (default) or light
  --single-file          Put screenshots into the page, without a data folder
  --open                 Open the report in the browser

testdrift check    Prints a PASS / WARN / FAIL verdict and sets the exit code.
  --report <file|dir|->  The same as the path; "-" is standard input
  --baseline <file|dir>  Baseline report; enables the compare rules
  --policy <file>        Policy file (version 1); omitted values use the
                         defaults
  --format <format>      md (default), json, or github
  --out <file>           Write the verdict to a file instead of standard output
  --strict               Exit with 1 on WARN as well

Exit codes:
  0  report: written. check: PASS, or WARN without --strict
  1  check: FAIL, or WARN with --strict
  2  Usage, file, policy, or parse error

--format github prints GitHub Actions annotations (at most 10 errors and
10 warnings) and appends the Markdown summary to $GITHUB_STEP_SUMMARY when
it is set. Diagnostics go to standard error; set NO_COLOR to turn off colour.
testdrift makes no network requests and never runs ESLint.
`;
