import { describe, expect, it } from 'vitest';
import { MAX_SPEC_SCAN_CHARS, MAX_SPEC_SCAN_LINE_CHARS, ParseError, scanSpecLite } from '../src/index.js';
import { thrown } from './helpers.js';

function rules(source: string, options?: Parameters<typeof scanSpecLite>[1]): string[] {
  return scanSpecLite(source, options).findings.map((finding) => `${String(finding.line)} ${finding.rule}`);
}

describe('scanSpecLite', () => {
  it('labels every result as heuristic', () => {
    const result = scanSpecLite("test('x', async () => {});\n");
    expect(result.heuristic).toBe(true);
    expect(result.notices[0]).toContain('Heuristic preview');
    expect(result.notices[0]).toContain('the ESLint plugin is authoritative');
    expect(result.linesScanned).toBe(2);
  });

  describe('testdrift/no-sleep-bypass', () => {
    it('finds a promise that resolves through setTimeout', () => {
      expect(rules('  await new Promise((resolve) => setTimeout(resolve, 500));')).toEqual(['1 testdrift/no-sleep-bypass']);
    });

    it('finds await setTimeout only when it comes from timers/promises', () => {
      expect(rules("import { setTimeout } from 'node:timers/promises';\n  await setTimeout(100);")).toEqual(['2 testdrift/no-sleep-bypass']);
      expect(rules("const { setTimeout } = require('timers/promises');\n  await setTimeout(100);")).toEqual(['2 testdrift/no-sleep-bypass']);
      expect(rules('  await setTimeout(100);')).toEqual([]);
    });

    it('finds sleep helpers by configurable name', () => {
      expect(rules('  await sleep(500);\n  await delay(1);\n  await wait(2);')).toHaveLength(3);
      expect(rules('  await pause(5);\n  await sleep(5);', { helperNames: ['pause'] })).toEqual(['1 testdrift/no-sleep-bypass']);
      expect(rules('  await sleepy(5);\n  await page.waitForURL(url);')).toEqual([]);
      expect(rules('  await sleep(5);', { helperNames: ['not valid!'] })).toEqual([]);
    });
  });

  it('finds playwright fixed waits, networkidle, and focused tests', () => {
    const source = [
      '  await page.waitForTimeout(1000);',
      "  await page.waitForLoadState('networkidle');",
      "test.only('focused', async () => {});",
      "test.describe.only('group', () => {});",
      "test.describe.serial.only('group', () => {}); // keeps the order of the checkout steps",
    ].join('\n');
    expect(rules(source)).toEqual([
      '1 playwright/no-wait-for-timeout',
      '2 playwright/no-networkidle',
      '3 playwright/no-focused-test',
      '4 playwright/no-focused-test',
      '5 playwright/no-focused-test',
      '5 testdrift/serial-needs-reason',
    ]);
  });

  it('flags module-level let and var at indentation 0 only', () => {
    expect(rules('let counter = 0;\nvar cache;\nexport let shared = [];\n  let local = 1;\nconst fixed = 1;')).toEqual([
      '1 testdrift/no-module-state',
      '2 testdrift/no-module-state',
      '3 testdrift/no-module-state',
    ]);
  });

  it('requires a ticket, issue, or URL as the reason for skip and fixme', () => {
    expect(
      rules(
        [
          "test.skip(browserName === 'webkit');",
          "test.fixme(true, 'broken');",
          "test.skip(true, 'JIRA-12: flaky upload');",
          "test.fixme(isMobile, 'see #42');",
          "test.describe.skip(true, 'https://example.org/issue');",
        ].join('\n'),
      ),
    ).toEqual(['1 playwright/require-annotation-reason', '2 playwright/require-annotation-reason']);
  });

  describe('testdrift/serial-needs-reason', () => {
    it('accepts a reason comment directly above or as the first statement', () => {
      expect(rules("// The steps share one account on purpose.\ntest.describe.serial('flow', () => {\n});")).toEqual([]);
      expect(rules("test.describe.serial('flow', () => {\n  // ABC-7\n});")).toEqual([]);
      expect(rules("/* steps depend on each other: DEMO-3 */\ntest.describe.configure({ mode: 'serial' });")).toEqual([]);
    });

    it('flags serial mode without a reason or with a short comment', () => {
      expect(rules("test.describe.serial('flow', () => {\n  test('a', async () => {});\n});")).toEqual(['1 testdrift/serial-needs-reason']);
      expect(rules("// serial\ntest.describe.configure({ mode: 'serial' });")).toEqual(['2 testdrift/serial-needs-reason']);
      expect(rules('test.describe.configure({ mode: "serial" });')).toEqual(['1 testdrift/serial-needs-reason']);
      expect(rules("test.describe.configure({ mode: 'parallel' });")).toEqual([]);
    });
  });

  describe('testdrift/no-trivial-assertions', () => {
    it.each([
      'expect(1).toBe(1);',
      "expect('a').not.toEqual('b');",
      'expect(true).toBeTruthy();',
      "expect('x').toBeDefined();",
      'expect(5).not.toBeNull();',
      'expect(value).toBe(value);',
      'expect(page.url).toStrictEqual(page.url);',
      "await test.step('nothing', async () => {});",
    ])('flags %s', (line) => {
      expect(rules(`  ${line}`)).toEqual(['1 testdrift/no-trivial-assertions']);
    });

    it.each([
      'expect(total).toBe(1);',
      'expect(a).toBe(b);',
      'expect(null).toBeTruthy();',
      "await expect(page).toHaveTitle('Demo');",
      "await test.step('fill', async () => { await fill(); });",
    ])('accepts %s', (line) => {
      expect(rules(`  ${line}`)).toEqual([]);
    });
  });

  it('ignores comment lines', () => {
    expect(rules('// await page.waitForTimeout(1000);\n/* let x = 1; */\n * expect(1).toBe(1);')).toEqual([]);
  });

  it('skips lines over the length limit with a notice', () => {
    const long = `let x = '${'a'.repeat(MAX_SPEC_SCAN_LINE_CHARS)}';`;
    const result = scanSpecLite(`let a = 1;\n${long}\nlet b = 2;`);
    expect(result.findings.map((finding) => finding.line)).toEqual([1, 3]);
    expect(result.notices[1]).toBe(`Skipped 1 line(s) longer than ${String(MAX_SPEC_SCAN_LINE_CHARS)} characters: 2.`);
    expect(result.linesScanned).toBe(2);
  });

  it('rejects input above 512 KB with a size ParseError', () => {
    const error = thrown(() => scanSpecLite(' '.repeat(MAX_SPEC_SCAN_CHARS + 1)));
    expect(error).toBeInstanceOf(ParseError);
    expect((error as ParseError).kind).toBe('size');
    expect(() => scanSpecLite(' '.repeat(MAX_SPEC_SCAN_CHARS))).not.toThrow();
  });

  it('handles CRLF line endings', () => {
    expect(rules('let a = 1;\r\n  await sleep(1);\r\n')).toEqual(['1 testdrift/no-module-state', '2 testdrift/no-sleep-bypass']);
  });

  it('finishes on adversarial lines just under the length limit', () => {
    // Patterns are linear; these inputs would hang a backtracking pattern.
    // No timing assertion (AGENTS.md §9): the test timeout is the only bound.
    const size = MAX_SPEC_SCAN_LINE_CHARS - 20;
    const lines = [
      `expect(${' '.repeat(size)}`,
      `expect('${"'".repeat(size)}`,
      `expect(a${'.a'.repeat(size / 2)}).toBe(`,
      `expect(1)${'.not'.repeat(size / 4)}`,
      `test.step('x', async (${' '.repeat(size)}`,
      `await ${'sleep '.repeat(size / 6)}`,
      'test.skip('.repeat(size / 10),
    ];
    for (const line of lines) expect(scanSpecLite(line).heuristic).toBe(true);
  });
});
