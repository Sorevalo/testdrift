import { describe, expect, it } from 'vitest';
import { UsageError, parseArgs, type Command } from '../src/args.js';

function usageError(args: readonly string[]): string {
  try {
    parseArgs(args);
  } catch (error) {
    if (error instanceof UsageError) return error.message;
    throw error;
  }
  throw new Error(`expected a usage error for ${JSON.stringify(args)}`);
}

const DEFAULTS = { baseline: undefined, policy: undefined, format: 'md', out: undefined, strict: false } as const;
const REPORT_DEFAULTS = { reports: [], baseline: undefined, policy: undefined, history: undefined, out: 'testdrift-report', title: undefined, theme: 'dark', singleFile: false, open: false } as const;

describe('parseArgs', () => {
  it.each<[readonly string[], Command]>([
    [['--help'], { kind: 'help' }],
    [['-h'], { kind: 'help' }],
    [['check', '--help'], { kind: 'help' }],
    [['check', '--report', 'r.json', '-h'], { kind: 'help' }],
    [['--version'], { kind: 'version' }],
    [['check', '--report', 'r.json'], { kind: 'check', options: { ...DEFAULTS, reports: ['r.json'] } }],
    [['check', '--report', '-'], { kind: 'check', options: { ...DEFAULTS, reports: ['-'] } }],
    [['check', '--report=-'], { kind: 'check', options: { ...DEFAULTS, reports: ['-'] } }],
    [['check', '--report=a=b.json'], { kind: 'check', options: { ...DEFAULTS, reports: ['a=b.json'] } }],
    [
      ['check', '--strict', '--format', 'github', '--out=summary.txt', '--policy', 'p.json', '--baseline', 'b.json', '--report', 'r.json'],
      { kind: 'check', options: { reports: ['r.json'], baseline: 'b.json', policy: 'p.json', format: 'github', out: 'summary.txt', strict: true } },
    ],
    [['check', '--report', 'r.json', '--format', 'json'], { kind: 'check', options: { ...DEFAULTS, reports: ['r.json'], format: 'json' } }],
    // A path without a name is the report; without any path the CLI looks for one.
    [['check'], { kind: 'check', options: { ...DEFAULTS, reports: [] } }],
    [['check', 'playwright-report', '--strict'], { kind: 'check', options: { ...DEFAULTS, reports: ['playwright-report'], strict: true } }],
    [['check', 'shard-1', 'shard-2', '--strict', 'shard-3'], { kind: 'check', options: { ...DEFAULTS, reports: ['shard-1', 'shard-2', 'shard-3'], strict: true } }],
    [['report', 'shard-1', 'shard-2'], { kind: 'report', options: { ...REPORT_DEFAULTS, reports: ['shard-1', 'shard-2'] } }],
    [['check', '-'], { kind: 'check', options: { ...DEFAULTS, reports: ['-'] } }],
    [['report'], { kind: 'report', options: REPORT_DEFAULTS }],
    [['report', '--help'], { kind: 'help' }],
    [
      ['report', 'r.json', '--baseline', 'main', '--policy=p.json', '--history', 'h.json', '--out', 'site', '--title', 'Shop e2e', '--theme', 'light', '--single-file', '--open'],
      { kind: 'report', options: { reports: ['r.json'], baseline: 'main', policy: 'p.json', history: 'h.json', out: 'site', title: 'Shop e2e', theme: 'light', singleFile: true, open: true } },
    ],
  ])('%j', (args, expected) => {
    expect(parseArgs(args)).toEqual(expected);
  });

  it.each<[readonly string[], string]>([
    [[], 'no command given.'],
    [['lint'], 'unknown command "lint".'],
    [['--verbose'], 'unknown option "--verbose".'],
    [['--version', 'check'], 'unexpected argument "check" after --version.'],
    [['check', '--report', 'r.json', 's.json'], 'unexpected argument "s.json": give the reports as paths or with --report, not both.'],
    [['check', 'r.json', '-'], '"-" (standard input) cannot be combined with other reports.'],
    [['report', '-'], '--report needs a path; testdrift report does not use standard input or output.'],
    [['check', ''], 'unexpected argument "".'],
    [['check', '-r', 'r.json'], 'unknown option "-r".'],
    [['report', '-'], '--report needs a path; testdrift report does not use standard input or output.'],
    [['report', '--out', '-'], '--out needs a path; testdrift report does not use standard input or output.'],
    [['report', '--theme', 'blue'], '--theme must be dark or light, found "blue".'],
    [['report', '--strict'], 'unknown option "--strict".'],
    [['report', '--open=yes'], '--open does not take a value.'],
    [['check', '--report'], '--report needs a value.'],
    [['check', '--report', '--strict'], '--report needs a value.'],
    [['check', '--report='], '--report needs a non-empty value.'],
    [['check', '--report', 'a', '--report', 'b'], '--report is given more than once.'],
    [['check', '--report', 'a', '--strict', '--strict'], '--strict is given more than once.'],
    [['check', '--report', 'a', '--strict=yes'], '--strict does not take a value.'],
    [['check', '--report', 'a', '--reporter', 'b'], 'unknown option "--reporter".'],
    [['check', '--report', 'a', '--format', 'html'], '--format must be md, json, or github, found "html".'],
    [['check', '--report', 'a', '--baseline', '-'], '--baseline cannot read standard input; only --report accepts "-".'],
    [['check', '--report', 'a', '--policy=-'], '--policy cannot read standard input; only --report accepts "-".'],
    [['check', '--report', 'a', '--out', '-'], '--out needs a file name; leave it out to write to standard output.'],
    [['check', '--report', 'a', 'extra\nline'], 'unexpected argument "extra\\nline": give the reports as paths or with --report, not both.'],
  ])('rejects %j', (args, message) => {
    expect(usageError(args)).toBe(message);
  });
});
