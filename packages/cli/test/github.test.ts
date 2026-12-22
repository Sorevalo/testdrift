// --format github: annotations that name the cause and the line, workflow-
// command encoding, the caps, the summary line, the step-summary cap, and
// injection through untrusted titles, errors, and file names.
import path from 'node:path';
import { analyzeReports } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { MAX_ANNOTATIONS_PER_LEVEL, MAX_ANNOTATION_MESSAGE_CHARS, MAX_ANNOTATION_TITLE_CHARS, capStepSummary, escapeData, escapeProperty, renderGithub } from '../src/github.js';
import { syntheticHtmlReport, syntheticReport, type SyntheticTest } from './helpers.js';

const WORKSPACE = path.resolve('/work/shop');

function github(tests: readonly SyntheticTest[], rootDir?: string): string {
  return renderGithub(analyzeReports({ reportText: syntheticReport(tests, rootDir === undefined ? {} : { rootDir }) }), { workspace: WORKSPACE });
}

/** Reverses escapeData and escapeProperty. */
function unescape(value: string): string {
  return value.replaceAll('%3A', ':').replaceAll('%2C', ',').replaceAll('%0A', '\n').replaceAll('%0D', '\r').replaceAll('%25', '%');
}

const COMMAND_LINE = /^::(error|warning) (?:file=([^\r\n:,]*),line=(\d+),)?title=([^\r\n:,]*)::([^\r\n]*)$/;

function commandLines(output: string): string[] {
  return output.split('\n').filter((line) => line.startsWith('::'));
}

const TOTAL = "Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByTestId('total')\nExpected: \"10\"\nReceived: \"9\"";

describe('workflow command encoding', () => {
  it('encodes %, CR, and LF in messages', () => {
    expect(escapeData('100% done\r\nnext: a,b')).toBe('100%25 done%0D%0Anext: a,b');
  });

  it('also encodes : and , in properties', () => {
    expect(escapeProperty('a:b,c%\n')).toBe('a%3Ab%2Cc%25%0A');
  });

  it('encodes % first, so an encoded-looking title stays literal', () => {
    expect(unescape(escapeData('%0A::error::x'))).toBe('%0A::error::x');
  });
});

describe('renderGithub', () => {
  it('prints only a summary line for a clean run', () => {
    expect(github([{ title: 'ok' }])).toBe('TestDrift verdict: PASS. No policy rule triggered.\n');
  });

  it('says why a test failed and how to run it again, errors before warnings', () => {
    const output = github([
      { title: 'pays', status: 'unexpected', error: TOTAL },
      { title: 'shows the total', status: 'unexpected', error: TOTAL, project: 'webkit' },
      { title: 'waits', status: 'skipped' },
      { title: 'sometimes', status: 'flaky' },
    ]);
    expect(output.split('\n')).toEqual([
      '::error title=Failed%3A a.spec.ts › pays [chromium]::getByTestId(\'total\') toHaveText: expected "10", received "9"%0AThe same in 1 more test: a.spec.ts › shows the total [webkit]%0ARun again: npx playwright test a.spec.ts:1 a.spec.ts:2 --project=chromium --project=webkit',
      "::error title=Skipped without a reason%3A a.spec.ts › waits [chromium]::Say why, for example test.skip(true, 'SHOP-123: waits for the new checkout').",
      '::warning title=TestDrift warnOn.flakyTests::1 test flaky in this run (allowed: 0).',
      'TestDrift verdict: FAIL. 2 FAIL rules and 1 WARN rule triggered; annotated 2 of 2 errors and 1 of 1 warning.',
      '',
    ]);
  });

  it('points at the failing line, as the pull request shows files', () => {
    const rootDir = path.join(WORKSPACE, 'e2e', 'tests');
    const stack = `\n    at pay (${path.join(rootDir, 'helpers', 'pay.ts')}:7:3)\n    at ${path.join(rootDir, 'a.spec.ts')}:42:5`;
    const places = commandLines(
      github(
        [
          { title: 'pays', status: 'unexpected', error: `${TOTAL}\n${stack}` },
          { title: 'has no stack', status: 'unexpected', error: 'Error: boom' },
          { title: 'waits', status: 'skipped' },
        ],
        rootDir,
      ),
    ).map((line) => COMMAND_LINE.exec(line)?.slice(2, 4));
    expect(places).toEqual([
      ['e2e/tests/a.spec.ts', '2'],
      ['e2e/tests/helpers/pay.ts', '7'],
      ['e2e/tests/a.spec.ts', '3'],
    ]);
  });

  it('names no place outside the workspace, or without knowing where the project is', () => {
    const tests: SyntheticTest[] = [{ title: 'pays', status: 'unexpected', error: TOTAL }];
    for (const rootDir of [undefined, path.resolve('/work/other'), path.resolve('/work')]) {
      expect(commandLines(github(tests, rootDir)).map((line) => COMMAND_LINE.exec(line)?.[2]), String(rootDir)).toEqual([undefined]);
    }
    // A spec file cannot climb out either.
    expect(github([{ ...tests[0], title: 'x', file: '../../etc/passwd' }], WORKSPACE)).not.toContain('file=');
  });

  it('annotates a rule about the whole run once, with its message', () => {
    expect(github([])).toBe(
      [
        '::error title=TestDrift failOn.emptyRun::The report contains no tests. Check the test filter (--grep, --project, shard) and the test directory.',
        'TestDrift verdict: FAIL. 1 FAIL rule and 0 WARN rules triggered; annotated 1 of 1 error.',
        '',
      ].join('\n'),
    );
  });

  it('annotates new failures once, not again for every failed test', () => {
    const [before, after] = [syntheticReport([{ title: 'a' }]), syntheticReport([{ title: 'a', status: 'unexpected', error: TOTAL }])];
    const output = renderGithub(analyzeReports({ reportText: after, baselineText: before }), { workspace: WORKSPACE });
    expect(commandLines(output)).toHaveLength(1);
    expect(output).toContain('2 FAIL rules and 0 WARN rules triggered; annotated 1 of 1 error.');
  });

  it('leaves out failures that the policy allows when only the new ones are too many', () => {
    const before = syntheticReport([{ title: 'known', status: 'unexpected', error: TOTAL }, { title: 'other' }]);
    const after = syntheticReport([{ title: 'known', status: 'unexpected', error: TOTAL }, { title: 'other', status: 'unexpected', error: 'Error: boom' }]);
    const policyText = JSON.stringify({ version: 1, failOn: { failedTests: 5 } });
    const output = renderGithub(analyzeReports({ reportText: after, baselineText: before, policyText }), { workspace: WORKSPACE });
    expect(commandLines(output)).toEqual([expect.stringContaining('a.spec.ts › other [chromium]::boom') as string]);
  });

  it(`emits at most ${String(MAX_ANNOTATIONS_PER_LEVEL)} errors, then one summary line`, () => {
    const failing = Array.from({ length: 30 }, (_, index) => ({ title: `fails ${String(index).padStart(2, '0')}`, status: 'unexpected', error: `Error: cause ${String.fromCharCode(97 + index)}` }));
    const lines = github(failing).trimEnd().split('\n');
    expect(lines.filter((line) => line.startsWith('::error '))).toHaveLength(MAX_ANNOTATIONS_PER_LEVEL);
    expect(lines).toHaveLength(MAX_ANNOTATIONS_PER_LEVEL + 1);
    expect(lines.at(-1)).toBe('TestDrift verdict: FAIL. 1 FAIL rule and 0 WARN rules triggered; annotated 10 of 30 errors (at most 10 per level), see the Markdown summary for the rest.');
    // The same cause thirty times is one annotation.
    expect(commandLines(github(failing.map((test) => ({ ...test, error: TOTAL }))))).toHaveLength(1);
  });

  it('cuts long titles and messages', () => {
    const [line] = commandLines(github([{ title: 'x'.repeat(5000), status: 'unexpected', error: `Error: ${'y'.repeat(5000)}` }]));
    const [, , , , title = '', message = ''] = COMMAND_LINE.exec(line ?? '') ?? [];
    expect(unescape(title)).toHaveLength(MAX_ANNOTATION_TITLE_CHARS);
    expect(title.endsWith('…')).toBe(true);
    expect(unescape(message).length).toBeLessThanOrEqual(MAX_ANNOTATION_MESSAGE_CHARS);
  });
});

describe('injection through untrusted titles, errors, and file names', () => {
  const hostile: SyntheticTest[] = [
    { title: 'a\n::add-mask::secret', status: 'unexpected', error: 'Error: one\n::stop-commands::token' },
    { title: 'b\r\n::error file=x.ts,line=1::forged annotation', status: 'unexpected', error: 'Error: two\r::set-output name=x::y' },
    { title: 'c%0A::warning::encoded newline', status: 'unexpected', error: 'Error: three%0A::error::x' },
    { title: 'e::set-output name=x::y', status: 'unexpected', file: 'evil,file:name\n::error::x.spec.ts', error: 'Error: four' },
    { title: 'f @owner <img src=x onerror=1> [link](https://example.test)\u2028line', status: 'skipped' },
  ];

  it.each([
    ['JSON', syntheticReport(hostile, { rootDir: WORKSPACE })],
    ['HTML', syntheticHtmlReport(hostile)],
  ])('keeps every annotation of a %s report on one line and starts no line with a command of its own', (_format, reportText) => {
    const output = renderGithub(analyzeReports({ reportText }), { workspace: WORKSPACE });
    const lines = output.trimEnd().split('\n');
    const commands = lines.slice(0, -1);
    expect(commands).toHaveLength(hostile.length);
    for (const line of commands) expect(line).toMatch(COMMAND_LINE);
    expect(lines.at(-1)).toMatch(/^TestDrift verdict: FAIL\. /);
    expect(output).not.toMatch(/\r/);
    // Titles arrive exactly as they are in the report.
    const titles = commands.map((line) => unescape(COMMAND_LINE.exec(line)?.[4] ?? '')).join('|');
    for (const { title } of hostile) expect(titles).toContain(title);
  });
});

describe('capStepSummary', () => {
  it('leaves Markdown below the limit unchanged', () => {
    expect(capStepSummary('## a\n\nb\n')).toBe('## a\n\nb\n');
  });

  it('cuts at a line boundary below the byte limit and counts what it left out', () => {
    const markdown = `${Array.from({ length: 100 }, (_, index) => `- line ${String(index)} ✓`).join('\n')}\n`;
    const capped = capStepSummary(markdown, 400);
    expect(new TextEncoder().encode(capped).byteLength).toBeLessThan(400);
    const kept = capped.split('\n').filter((line) => line.startsWith('- line'));
    expect(markdown.startsWith(kept.join('\n'))).toBe(true);
    expect(capped.endsWith(`\n\n…and ${String(100 - kept.length)} more\n`)).toBe(true);
  });
});
