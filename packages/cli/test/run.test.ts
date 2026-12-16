// runCli end to end with an in-memory CliIo: exit codes, streams, inputs,
// guards, outputs, and colour.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { analyzeReports, renderJson } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { HELP_TEXT } from '../src/args.js';
import { runCli } from '../src/index.js';
import { VERSION } from '../src/version.js';
import { fakeIo, fixturePath, fixtureText, tempDir } from './helpers.js';

const ESC = '\u001b';

async function run(args: readonly string[], options: Parameters<typeof fakeIo>[0] = {}) {
  const fake = fakeIo(options);
  const exitCode = await runCli(args, fake.io);
  return { exitCode, stdout: fake.stdout(), stderr: fake.stderr(), stdinOpened: fake.stdinOpened() };
}

describe('help and version', () => {
  it('prints the help to standard output with exit code 0', async () => {
    expect(await run(['--help'])).toEqual({ exitCode: 0, stdout: HELP_TEXT, stderr: '', stdinOpened: 0 });
    expect((await run(['check', '-h'])).stdout).toBe(HELP_TEXT);
  });

  it('prints the version with exit code 0', async () => {
    expect(await run(['--version'])).toMatchObject({ exitCode: 0, stdout: `${VERSION}\n`, stderr: '' });
  });

  it('keeps the version in step with package.json', () => {
    const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(VERSION).toBe(packageJson.version);
  });

  it('reports usage errors on standard error with exit code 2', async () => {
    expect(await run([])).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: 'testdrift: error: no command given.\nRun "testdrift --help" for usage.\n',
      stdinOpened: 0,
    });
  });
});

describe('verdicts and exit codes under the default policy', () => {
  it.each([
    ['healthy', [], 0, 'PASS'],
    ['flaky', [], 1, 'FAIL'],
    ['slow', [], 0, 'WARN'],
    ['slow', ['--strict'], 1, 'WARN'],
    ['empty', [], 1, 'FAIL'],
    ['all-skipped', [], 1, 'FAIL'],
    ['compare-pr', ['--baseline', fixturePath('compare-baseline')], 0, 'WARN'],
    ['compare-pr', ['--baseline', fixturePath('compare-baseline'), '--strict'], 1, 'WARN'],
    ['healthy', ['--strict'], 0, 'PASS'],
  ] as const)('%s %j → exit %i (%s)', async (name, extra, exitCode, verdict) => {
    const result = await run(['check', '--report', fixturePath(name), ...extra]);
    expect(result.exitCode).toBe(exitCode);
    expect(result.stdout.startsWith(`## TestDrift verdict: ${verdict}\n`)).toBe(true);
    expect(result.stderr).toMatch(new RegExp(`^testdrift: ${verdict}: .*\\(exit code ${String(exitCode)}`));
  });

  it('explains on standard error why WARN passes or fails', async () => {
    expect((await run(['check', '--report', fixturePath('slow')])).stderr).toBe(
      'testdrift: WARN: 0 FAIL rules and 1 WARN rule triggered (exit code 0, WARN passes without --strict).\n',
    );
    expect((await run(['check', '--report', fixturePath('slow'), '--strict'])).stderr).toBe(
      'testdrift: WARN: 0 FAIL rules and 1 WARN rule triggered (exit code 1, --strict).\n',
    );
  });
});

describe('inputs', () => {
  it('reads the report from standard input with --report -', async () => {
    const text = fixtureText('flaky');
    const chunks = [text.slice(0, 1000), new TextEncoder().encode(text.slice(1000))];
    const result = await run(['check', '--report', '-'], { stdin: chunks });
    expect(result.exitCode).toBe(1);
    expect(result.stdinOpened).toBe(1);
    expect(result.stdout).toBe(analyzeReports({ reportText: text }).markdown);
  });

  it('refuses to wait for a report typed on a terminal', async () => {
    const result = await run(['check', '--report', '-'], { stdinIsTTY: true });
    expect(result).toMatchObject({ exitCode: 2, stdout: '', stdinOpened: 0 });
    expect(result.stderr).toContain('standard input is a terminal');
  });

  it('resolves relative paths against the working directory', async () => {
    const result = await run(['check', '--report', 'healthy.json'], { cwd: path.dirname(fixturePath('healthy')) });
    expect(result.exitCode).toBe(0);
  });

  it('ignores a UTF-8 byte order mark, like a browser does', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'bom.json');
    writeFileSync(file, `\uFEFF${fixtureText('healthy')}`);
    expect((await run(['check', '--report', file])).stdout).toBe((await run(['check', '--report', fixturePath('healthy')])).stdout);
  });

  it.each([
    ['a missing report', ['--report', 'missing.json'], 'Cannot read the report file "missing.json": no such file.'],
    ['a directory', ['--report', '.'], 'Cannot read the report file ".": it is a directory.'],
    ['a missing baseline', ['--report', fixturePath('healthy'), '--baseline', 'nope.json'], 'Cannot read the baseline report file "nope.json": no such file.'],
    ['a missing policy', ['--report', fixturePath('healthy'), '--policy', 'nope.json'], 'Cannot read the policy file "nope.json": no such file.'],
  ])('reports %s with exit code 2', async (_name, args, message) => {
    const result = await run(['check', ...args]);
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toBe(`testdrift: error: ${message}\n`);
  });

  it('reports invalid JSON with its position and exit code 2', async () => {
    const result = await run(['check', '--report', '-'], { stdin: ['{"suites": [}'] });
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toBe('testdrift: error: The report is not valid JSON: unexpected character "}" at line 1, column 13 (position 12).\n');
  });

  it('reports a shape error with its JSON path and exit code 2', async () => {
    const result = await run(['check', '--report', '-'], { stdin: ['{"suites": [], "stats": {}}'] });
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toBe('testdrift: error: Invalid report at $.stats.duration: missing required field.\n');
  });

  it('names an unknown Playwright status and suggests an upgrade', async () => {
    // The fixture's file suites hold describe suites, which hold the specs.
    const report = JSON.parse(fixtureText('healthy')) as { suites: { suites: { specs: { tests: { status: string }[] }[] }[] }[] };
    const test = report.suites[0]?.suites[0]?.specs[0]?.tests[0];
    if (test === undefined) throw new Error('the fixture has no nested test');
    test.status = 'quarantined';
    const result = await run(['check', '--report', '-'], { stdin: [JSON.stringify(report)] });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('unknown test status "quarantined"');
    expect(result.stderr).toContain('upgrade TestDrift');
  });

  it('reports which baseline is invalid', async () => {
    const dir = tempDir();
    const baseline = path.join(dir, 'baseline.json');
    writeFileSync(baseline, '[]');
    const result = await run(['check', '--report', fixturePath('healthy'), '--baseline', baseline]);
    expect(result).toMatchObject({ exitCode: 2, stderr: 'testdrift: error: Invalid baseline report at $: expected an object, found an array.\n' });
  });
});

describe('policy', () => {
  it('applies a policy file', async () => {
    const dir = tempDir();
    const policy = path.join(dir, 'policy.json');
    writeFileSync(policy, JSON.stringify({ $schema: './testdrift.policy.schema.json', version: 1, failOn: { failedTests: 5, skippedWithoutReason: 5 }, warnOn: { flakyTests: 5, retriedShare: 1 } }));
    const result = await run(['check', '--report', fixturePath('flaky'), '--policy', policy]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.startsWith('## TestDrift verdict: PASS\n')).toBe(true);
  });

  it('rejects an invalid policy with its JSON path and exit code 2', async () => {
    const dir = tempDir();
    const policy = path.join(dir, 'policy.json');
    writeFileSync(policy, JSON.stringify({ version: 1, warnOn: { retriedShare: 2 } }));
    const result = await run(['check', '--report', fixturePath('healthy'), '--policy', policy]);
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toBe('testdrift: error: Invalid policy at $.warnOn.retriedShare: expected a number from 0 to 1, found 2.\n');
  });
});

describe('the byte-size guard', () => {
  function policyWithLimit(maxReportBytes: number): string {
    const file = path.join(tempDir(), 'policy.json');
    writeFileSync(file, JSON.stringify({ version: 1, limits: { maxReportBytes } }));
    return file;
  }

  it('rejects a report file above limits.maxReportBytes from its size, before reading it', async () => {
    const size = statSync(fixturePath('healthy')).size;
    const result = await run(['check', '--report', fixturePath('healthy'), '--policy', policyWithLimit(size - 1)]);
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toBe(
      `testdrift: error: The report file ${JSON.stringify(fixturePath('healthy'))} is ${String(size)} bytes, above limits.maxReportBytes (${String(size - 1)} bytes).\n`,
    );
  });

  it('accepts a report of exactly limits.maxReportBytes', async () => {
    const size = statSync(fixturePath('healthy')).size;
    expect((await run(['check', '--report', fixturePath('healthy'), '--policy', policyWithLimit(size)])).exitCode).toBe(0);
  });

  it('applies the limit to the baseline too', async () => {
    const size = statSync(fixturePath('compare-baseline')).size;
    const policy = policyWithLimit(size - 1);
    const small = path.join(tempDir(), 'small.json');
    writeFileSync(small, fixtureText('empty'));
    const result = await run(['check', '--report', small, '--baseline', fixturePath('compare-baseline'), '--policy', policy]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('The baseline report file');
  });

  it('stops reading standard input as soon as it exceeds the limit', async () => {
    let produced = 0;
    const fake = fakeIo();
    const io = {
      ...fake.io,
      stdin: () =>
        (async function* endless() {
          for (;;) {
            produced++;
            await Promise.resolve();
            yield new Uint8Array(1000);
          }
        })(),
    };
    const exitCode = await runCli(['check', '--report', '-', '--policy', policyWithLimit(4500)], io);
    expect(exitCode).toBe(2);
    expect(produced).toBe(5);
    expect(fake.stderr()).toBe('testdrift: error: The report on standard input is more than 4500 bytes, above limits.maxReportBytes (4500 bytes).\n');
  });
});

describe('outputs', () => {
  it('writes JSON from core with --format json', async () => {
    const result = await run(['check', '--report', fixturePath('flaky'), '--format', 'json']);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe(renderJson(analyzeReports({ reportText: fixtureText('flaky') })));
  });

  it('writes the report to --out and only the status to standard error', async () => {
    const dir = tempDir();
    const result = await run(['check', '--report', fixturePath('healthy'), '--out', 'out.md'], { cwd: dir });
    expect(result).toMatchObject({ exitCode: 0, stdout: '' });
    expect(readFileSync(path.join(dir, 'out.md'), 'utf8')).toBe(analyzeReports({ reportText: fixtureText('healthy') }).markdown);
    expect(result.stderr).toBe('testdrift: PASS: no policy rule triggered (exit code 0); md report written to "out.md".\n');
  });

  it('reports an unwritable --out with exit code 2', async () => {
    const result = await run(['check', '--report', fixturePath('healthy'), '--out', path.join(tempDir(), 'missing', 'out.md')]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/^testdrift: error: Cannot write the output file /);
  });

  it('appends the Markdown summary to GITHUB_STEP_SUMMARY with --format github', async () => {
    const summary = path.join(tempDir(), 'summary.md');
    writeFileSync(summary, '# Earlier step output\n');
    const result = await run(['check', '--report', fixturePath('flaky'), '--format', 'github'], { env: { GITHUB_STEP_SUMMARY: summary } });
    expect(result.exitCode).toBe(1);
    expect(readFileSync(summary, 'utf8')).toBe(`# Earlier step output\n${analyzeReports({ reportText: fixtureText('flaky') }).markdown}`);
    expect(result.stdout.split('\n').filter((line) => line.startsWith('::error '))).toHaveLength(2);
    expect(result.stderr).toBe('testdrift: FAIL: 2 FAIL rules and 2 WARN rules triggered (exit code 1).\n');
  });

  it('says on standard error when GITHUB_STEP_SUMMARY is not set', async () => {
    const result = await run(['check', '--report', fixturePath('healthy'), '--format', 'github'], { env: { GITHUB_STEP_SUMMARY: '' } });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('TestDrift verdict: PASS. No policy rule triggered.\n');
    expect(result.stderr.split('\n')[0]).toBe('testdrift: GITHUB_STEP_SUMMARY is not set, so the Markdown summary was not written.');
  });

  it('writes GitHub Markdown only for --format github', async () => {
    const summary = path.join(tempDir(), 'summary.md');
    await run(['check', '--report', fixturePath('healthy')], { env: { GITHUB_STEP_SUMMARY: summary } });
    expect(() => statSync(summary)).toThrow();
  });
});

describe('colour', () => {
  const args = ['check', '--report', fixturePath('flaky')];

  it('colours the verdict on a terminal', async () => {
    expect((await run(args, { stderrIsTTY: true })).stderr).toBe(`testdrift: ${ESC}[31mFAIL${ESC}[39m: 2 FAIL rules and 2 WARN rules triggered (exit code 1).\n`);
  });

  it.each([
    ['NO_COLOR is set', { NO_COLOR: '1' }, true],
    ['TERM is dumb', { TERM: 'dumb' }, true],
    ['standard error is not a terminal', {}, false],
  ])('uses no colour when %s', async (_name, env, stderrIsTTY) => {
    const result = await run(args, { env, stderrIsTTY });
    expect(result.stderr).not.toContain(ESC);
    expect(result.stdout).not.toContain(ESC);
  });

  it('treats an empty NO_COLOR as unset', async () => {
    expect((await run(args, { env: { NO_COLOR: '' }, stderrIsTTY: true })).stderr).toContain(ESC);
  });

  it('never colours standard output', async () => {
    for (const format of ['md', 'json', 'github']) {
      expect((await run([...args, '--format', format], { stderrIsTTY: true })).stdout).not.toContain(ESC);
    }
  });
});
