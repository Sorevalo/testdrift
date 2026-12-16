// --format github: workflow-command encoding, the annotation caps, the summary
// line, the step-summary cap, and injection through untrusted test titles.
import { analyzeReports } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { MAX_ANNOTATIONS_PER_LEVEL, MAX_ANNOTATION_MESSAGE_CHARS, capStepSummary, escapeData, escapeProperty, renderGithub } from '../src/github.js';
import { syntheticReport, type SyntheticTest } from './helpers.js';

function github(tests: readonly SyntheticTest[]): string {
  return renderGithub(analyzeReports({ reportText: syntheticReport(tests) }));
}

/** Reverses escapeData. */
function unescapeData(value: string): string {
  return value.replaceAll('%0A', '\n').replaceAll('%0D', '\r').replaceAll('%25', '%');
}

const COMMAND_LINE = /^::(error|warning) title=([^\r\n:,]*)::([^\r\n]*)$/;

function commandLines(output: string): string[] {
  return output.split('\n').filter((line) => line.startsWith('::'));
}

describe('workflow command encoding', () => {
  it('encodes %, CR, and LF in messages', () => {
    expect(escapeData('100% done\r\nnext: a,b')).toBe('100%25 done%0D%0Anext: a,b');
  });

  it('also encodes : and , in properties', () => {
    expect(escapeProperty('a:b,c%\n')).toBe('a%3Ab%2Cc%25%0A');
  });

  it('encodes % first, so an encoded-looking title stays literal', () => {
    expect(unescapeData(escapeData('%0A::error::x'))).toBe('%0A::error::x');
  });
});

describe('renderGithub', () => {
  it('prints only a summary line for a clean run', () => {
    expect(github([{ title: 'ok' }])).toBe('TestDrift verdict: PASS. No policy rule triggered.\n');
  });

  it('annotates each offending test with its rule, errors before warnings', () => {
    const output = github([
      { title: 'breaks', status: 'unexpected' },
      { title: 'skipped', status: 'skipped' },
    ]);
    expect(output).toBe(
      [
        '::error title=TestDrift failOn.failedTests::a.spec.ts › breaks [chromium]: 1 test failed (allowed: 0).',
        '::error title=TestDrift failOn.skippedWithoutReason::a.spec.ts › skipped [chromium]: 1 test skipped without a reason (allowed: 0).',
        'TestDrift verdict: FAIL. 2 FAIL rules and 0 WARN rules triggered; annotated 2 of 2 errors.',
        '',
      ].join('\n'),
    );
  });

  it('annotates a rule without offending tests once, with its message', () => {
    expect(github([])).toBe(
      [
        '::error title=TestDrift failOn.emptyRun::The report contains no tests. Check the test filter (--grep, --project, shard) and the test directory.',
        'TestDrift verdict: FAIL. 1 FAIL rule and 0 WARN rules triggered; annotated 1 of 1 error.',
        '',
      ].join('\n'),
    );
  });

  it(`emits at most ${String(MAX_ANNOTATIONS_PER_LEVEL)} errors and ${String(MAX_ANNOTATIONS_PER_LEVEL)} warnings, then one summary line`, () => {
    const failing = Array.from({ length: 30 }, (_, index) => ({ title: `fails ${String(index).padStart(2, '0')}`, status: 'unexpected' }));
    const flaky = Array.from({ length: 12 }, (_, index) => ({ title: `flaky ${String(index).padStart(2, '0')}`, status: 'flaky' }));
    const lines = github([...failing, ...flaky]).trimEnd().split('\n');
    expect(lines.filter((line) => line.startsWith('::error '))).toHaveLength(MAX_ANNOTATIONS_PER_LEVEL);
    expect(lines.filter((line) => line.startsWith('::warning '))).toHaveLength(MAX_ANNOTATIONS_PER_LEVEL);
    expect(lines).toHaveLength(2 * MAX_ANNOTATIONS_PER_LEVEL + 1);
    // 30 failed tests: 20 listed in the rule plus 10 more. The flaky tests have a
    // single attempt each, so only warnOn.flakyTests triggers, not retriedShare.
    expect(lines.at(-1)).toBe(
      'TestDrift verdict: FAIL. 1 FAIL rule and 1 WARN rule triggered; annotated 10 of 30 errors and 10 of 12 warnings (at most 10 per level), see the Markdown summary for the rest.',
    );
    expect(lines[0]).toBe('::error title=TestDrift failOn.failedTests::a.spec.ts › fails 00 [chromium]: 30 tests failed (allowed: 0).');
  });

  it(`cuts messages at ${String(MAX_ANNOTATION_MESSAGE_CHARS)} characters`, () => {
    const [line] = commandLines(github([{ title: 'x'.repeat(5000), status: 'unexpected' }]));
    const message = line?.split('::')[2] ?? '';
    expect(message).toHaveLength(MAX_ANNOTATION_MESSAGE_CHARS);
    expect(message.endsWith('…')).toBe(true);
  });
});

describe('injection through untrusted test titles and file names', () => {
  const hostile: SyntheticTest[] = [
    { title: 'a\n::add-mask::secret', status: 'unexpected' },
    { title: 'b\r\n::error file=x.ts,line=1::forged annotation', status: 'unexpected' },
    { title: 'c%0A::warning::encoded newline', status: 'unexpected' },
    { title: 'd\r::stop-commands::token', status: 'unexpected' },
    { title: 'e::set-output name=x::y', status: 'unexpected', file: 'evil,file:name.spec.ts' },
    { title: 'f @owner <img src=x onerror=1> [link](https://example.test)\u2028line', status: 'flaky' },
  ];
  const analysis = analyzeReports({ reportText: syntheticReport(hostile) });
  const output = renderGithub(analysis);
  const lines = output.trimEnd().split('\n');

  it('keeps every annotation on one line and starts no line with a command of its own', () => {
    const commands = lines.slice(0, -1);
    expect(commands).toHaveLength(hostile.length);
    for (const line of commands) expect(line).toMatch(COMMAND_LINE);
    expect(lines.at(-1)).toMatch(/^TestDrift verdict: FAIL\. /);
    expect(output).not.toMatch(/[\r]/);
  });

  it('round-trips each title exactly through the encoding', () => {
    const labels = analysis.evaluation.rules.flatMap((rule) => rule.tests.map((test) => `${test.label}: ${rule.message}`));
    const decoded = lines.slice(0, -1).map((line) => unescapeData(COMMAND_LINE.exec(line)?.[3] ?? ''));
    expect(decoded).toEqual(labels);
    expect(decoded.some((message) => message.includes('\n::add-mask::secret'))).toBe(true);
  });

  it('keeps properties free of raw ":" and ","', () => {
    for (const line of lines.slice(0, -1)) expect(COMMAND_LINE.exec(line)?.[2]).toMatch(/^TestDrift [a-zA-Z.]+$/);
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
