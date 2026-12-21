// Command-line parsing for `testdrift` (AGENTS.md §6). Hand-written rather than
// node:util parseArgs so that messages are identical on every supported Node.js
// version.

/** Output formats of `testdrift check`. */
export type OutputFormat = 'md' | 'json' | 'github';

export const OUTPUT_FORMATS: readonly OutputFormat[] = ['md', 'json', 'github'];

/** The value of `--report` that reads standard input. */
export const STDIN_PATH = '-';

export interface CheckOptions {
  /** Report file or HTML report directory, or {@link STDIN_PATH} for standard input. */
  readonly report: string;
  readonly baseline: string | undefined;
  readonly policy: string | undefined;
  readonly format: OutputFormat;
  /** Output file; standard output when undefined. */
  readonly out: string | undefined;
  /** WARN exits with 1 as well. */
  readonly strict: boolean;
}

export type Command =
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | { readonly kind: 'check'; readonly options: CheckOptions };

/** A command line that cannot be run; exit code 2. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

const VALUE_OPTIONS = ['--report', '--baseline', '--policy', '--format', '--out'] as const;
type ValueOption = (typeof VALUE_OPTIONS)[number];
const STRICT = '--strict';
const HELP_FLAGS: ReadonlySet<string> = new Set(['--help', '-h']);

/** Quotes a command-line value for a message, escaping control characters. */
export function quote(value: string): string {
  return JSON.stringify(value);
}

function isValueOption(name: string): name is ValueOption {
  return (VALUE_OPTIONS as readonly string[]).includes(name);
}

function isOutputFormat(value: string): value is OutputFormat {
  return (OUTPUT_FORMATS as readonly string[]).includes(value);
}

function parseCheck(args: readonly string[]): Command {
  if (args.some((arg) => HELP_FLAGS.has(arg))) return { kind: 'help' };
  const values = new Map<ValueOption, string>();
  let strict = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (!arg.startsWith('--')) throw new UsageError(`unexpected argument ${quote(arg)}.`);
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg : arg.slice(0, equals);
    if (name === STRICT) {
      if (equals !== -1) throw new UsageError(`${STRICT} does not take a value.`);
      if (strict) throw new UsageError(`${STRICT} is given more than once.`);
      strict = true;
      continue;
    }
    if (!isValueOption(name)) throw new UsageError(`unknown option ${quote(name)}.`);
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

  const report = values.get('--report');
  if (report === undefined) throw new UsageError('--report is required.');
  for (const name of ['--baseline', '--policy'] as const) {
    if (values.get(name) === STDIN_PATH) throw new UsageError(`${name} cannot read standard input; only --report accepts "-".`);
  }
  if (values.get('--out') === STDIN_PATH) throw new UsageError('--out needs a file name; leave it out to write to standard output.');
  const format = values.get('--format') ?? 'md';
  if (!isOutputFormat(format)) throw new UsageError(`--format must be md, json, or github, found ${quote(format)}.`);

  return {
    kind: 'check',
    options: {
      report,
      baseline: values.get('--baseline'),
      policy: values.get('--policy'),
      format,
      out: values.get('--out'),
      strict,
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
  if (first === 'check') return parseCheck(rest);
  throw new UsageError(first.startsWith('-') ? `unknown option ${quote(first)}.` : `unknown command ${quote(first)}.`);
}

export const HELP_TEXT = `Usage: testdrift check --report <file|dir|-> [options]
       testdrift --version
       testdrift --help

Turns a Playwright JSON or HTML report into a PASS / WARN / FAIL verdict
under a TestDrift policy, optionally against a baseline report. The format
is detected from the content, not from the file name.

Options of check:
  --report <file|dir|->  Playwright report to judge: a JSON report
                         (--reporter=json), an HTML report's index.html or
                         its directory, or "-" for standard input
  --baseline <file|dir>  Baseline report, in either format; enables the
                         compare rules
  --policy <file>        Policy file (version 1); omitted values use the
                         defaults
  --format <format>      md (default), json, or github
  --out <file>           Write the report to a file instead of standard output
  --strict               Exit with 1 on WARN as well

Exit codes:
  0  PASS, or WARN without --strict
  1  FAIL, or WARN with --strict
  2  Usage, file, policy, or parse error

--format github prints GitHub Actions annotations (at most 10 errors and
10 warnings) and appends the Markdown summary to $GITHUB_STEP_SUMMARY when
it is set. Diagnostics go to standard error; set NO_COLOR to turn off colour.
testdrift makes no network requests and never runs ESLint.
`;
