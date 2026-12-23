// The Playwright reporter in a real Playwright run (no browser needed), and
// its types against the installed version of Playwright.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Reporter } from '@playwright/test/reporter';
import { parseReport, type TestDetails } from '@sorevalo/testdrift-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import TestDriftReporter from '../src/reporter.js';
import { playwrightDir, readReportPage, runPlaywright } from './playwright-run.js';

const SPEC = `import { expect, test } from '@playwright/test';

test.describe('cart', () => {
  test('adds an item', { tag: '@smoke' }, async ({}, testInfo) => {
    console.log('printed-by-the-test');
    await testInfo.attach('note', { body: 'a note', contentType: 'text/plain' });
    await test.step('add', async () => { expect(1).toBe(1); });
  });
  test('shows the total', async () => {
    await test.step('compare the total', async () => { expect('49.90', 'order total').toBe('59.90'); });
  });
  test('works on the second try', async ({}, testInfo) => { expect(testInfo.retry, 'attempt').toBe(1); });
  test('is not built yet', async () => { test.skip(true, 'SHOP-7'); });
  test('was switched off', async () => { test.skip(); });
});
`;

const dir = playwrightDir();

function config(options: string): string {
  return `export default { testDir: '.', outputDir: './out', retries: 1, workers: 1, projects: [{ name: 'one' }, { name: 'two' }], reporter: [['testdrift/reporter', ${options}]] };\n`;
}

const playwright = (configFile: string, ...args: string[]) => runPlaywright(dir, configFile, ...args);
const readPage = (folder: string) => readReportPage(path.join(dir, folder));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('testdrift/reporter in a real run', () => {
  let first: ReturnType<typeof playwright>;
  beforeAll(() => {
    writeFileSync(path.join(dir, 'cart.spec.ts'), SPEC);
    writeFileSync(path.join(dir, 'a.config.ts'), config(`{ title: 'Shop', history: 'history.json' }`));
    first = playwright('a.config.ts');
  }, 60_000);

  it('keeps the exit code of the tests and prints the problems', () => {
    expect(first.stderr).toBe('');
    expect(first.status).toBe(1);
    expect(first.stdout).toContain('FAIL  2 failed, 2 flaky, 2 passed, 4 skipped, in ');
    expect(first.stdout).toContain('2 ×  order total: expected "59.90", received "49.90"');
    expect(first.stdout).toContain('npx playwright test cart.spec.ts:9 --project=one --project=two');
    expect(first.stdout).toContain(`Report: ${path.join('testdrift-report', 'index.html')}`);
    // Playwright still adds its own terminal output, because this reporter does not replace it.
    expect(first.stdout).toContain('Running 10 tests using 1 worker');
  });

  it('writes a report with steps, code, console output, attachments, and a timeline', () => {
    const { model, details } = readPage('testdrift-report');
    expect(model).toMatchObject({ title: 'Shop', verdict: 'FAIL', counts: { total: 10, failed: 2, flaky: 2, skipped: 4, skippedWithoutReason: 2 } });
    expect(model.run).toMatchObject({ projects: ['one', 'two'], workers: 1 });
    expect(model.timeline?.lanes).toBe(1);
    expect(model.health.fixedWaitMs).toBe(0);
    const at = (title: string): TestDetails | undefined => details[model.tests.findIndex((test) => test.title === title)];
    const total = at('cart › shows the total');
    expect(total?.attempts).toHaveLength(2);
    expect(total?.attempts[0]?.errors[0]).toMatchObject({ headline: 'order total: expected "59.90", received "49.90"', location: 'cart.spec.ts:10' });
    expect(total?.attempts[0]?.errors[0]?.frame.find((line) => line.marked)?.number).toBe(10);
    expect(total?.attempts[0]?.steps.find((step) => step.title === 'compare the total')).toMatchObject({ failed: true, location: 'cart.spec.ts:10' });
    const added = at('cart › adds an item');
    expect(added?.attempts[0]).toMatchObject({ stdout: 'printed-by-the-test\n' });
    expect(added?.attempts[0]?.attachments).toMatchObject([{ name: 'note', text: 'a note', path: null }]);
    expect(JSON.stringify({ model, details })).not.toContain(dir);
  });

  it('saves the run without details, usable as a baseline by the CLI and by the next run', () => {
    const saved = readFileSync(path.join(dir, 'testdrift-report', 'report.json'), 'utf8');
    expect(saved).not.toContain('printed-by-the-test');
    const run = parseReport(saved, { details: true });
    expect(run.tests).toHaveLength(10);
    expect(run.tests.every((test) => test.attempts.every((attempt) => attempt.parallelIndex === 0 && attempt.details?.steps.length === 0))).toBe(true);

    writeFileSync(path.join(dir, 'b.config.ts'), config(`{ outputFolder: 'second', baseline: 'testdrift-report', history: 'history.json' }`));
    playwright('b.config.ts', '--project=two');
    const { model } = readPage('second');
    // One project of two: its tests are found in the baseline although Playwright renumbers them.
    expect(model.changes).toMatchObject({ inBoth: 5 });
    expect(model.problems.map((problem) => problem.newFailures)).toEqual([0, 0]);
    // Only the open run is called so; the file keeps no name for it.
    expect(model.history?.runs.map((entry) => entry.label)).toEqual([null, 'this run']);
    expect((JSON.parse(readFileSync(path.join(dir, 'history.json'), 'utf8')) as { runs: { label: unknown }[] }).runs.map((entry) => entry.label)).toEqual([null, null]);
  }, 60_000);

  it('saves that Playwright found no tests, so that the run is not taken for an empty shard', () => {
    writeFileSync(path.join(dir, 'e.config.ts'), config(`{ outputFolder: 'nothing' }`));
    expect(playwright('e.config.ts', '--grep', 'no such test').status).toBe(1);
    const saved = readFileSync(path.join(dir, 'nothing', 'report.json'), 'utf8');
    expect((JSON.parse(saved) as { errors: unknown }).errors).toEqual([{ message: 'Error: No tests found' }]);
    expect(parseReport(saved)).toMatchObject({ tests: [], info: { errors: 1 } });
    expect(readPage('nothing').model.verdict).toBe('FAIL');
  }, 60_000);

  it('can fail a run whose tests passed when the policy verdict is FAIL', () => {
    for (const [name, options, status] of [['c', '{}', 0], ['d', '{ failOnVerdict: true }', 1]] as const) {
      writeFileSync(path.join(dir, `${name}.config.ts`), config(options));
      // Only the skip without a reason is left, which the default policy forbids.
      expect(playwright(`${name}.config.ts`, '--grep', 'switched off|adds an item').status).toBe(status);
    }
  }, 60_000);

  it('reports its own problems without hiding the result of the tests', () => {
    writeFileSync(path.join(dir, 'e.config.ts'), config(`{ policy: 'missing.json' }`));
    const result = playwright('e.config.ts', '--grep', 'adds an item');
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('testdrift: the report was not written: Cannot read the policy file "missing.json": no such file.\n');
  }, 60_000);
});

describe('types', () => {
  it('fit the reporter interface of the installed Playwright', () => {
    const reporter: Reporter = new TestDriftReporter();
    expect(reporter.printsToStdio?.()).toBe(false);
  });
});
