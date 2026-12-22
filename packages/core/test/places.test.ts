// Where a test failed, and how a report names tests, projects, and files,
// without naming the person on whose machine the tests ran.
import { describe, expect, it } from 'vitest';
import { keyLabel } from '../src/identity.js';
import { EMPTY_HISTORY, addToHistory, analyzeReports, buildReportModel, buildTestDetails, describeFailure, failingPlace, readPlaywrightReport, testLabel, type PlaywrightRun, type TestCase } from '../src/index.js';
import { report, spec, type JsonRecord } from './helpers.js';

const ROOT = '/Users/ana/shop/e2e/tests';

/** One test whose attempts have the given errors. */
function testIn(rootDir: string, status: string, ...attempts: readonly (readonly JsonRecord[])[]): TestCase {
  const entry = spec({ title: 'pays', status });
  const results = attempts.map((errors, retry) => ({ workerIndex: 0, parallelIndex: 0, status: errors.length === 0 ? 'passed' : 'failed', duration: 10, retry, errors }));
  (entry.tests as JsonRecord[])[0] = { projectName: 'chromium', status, annotations: [], results };
  const [test] = readPlaywrightReport(report([entry], { config: { rootDir, shard: null } })).tests;
  if (test === undefined) throw new Error('no test');
  return test;
}

const testWith = (status: string, ...attempts: readonly (readonly JsonRecord[])[]): TestCase => testIn(ROOT, status, ...attempts);

describe('failingPlace', () => {
  const at = (file: string, line: number): JsonRecord => ({ message: 'Error: boom', location: { file, line, column: 1 } });

  it('is the line that Playwright names, relative to the root directory, or absolute outside it', () => {
    expect(failingPlace(testWith('unexpected', [at(`${ROOT}/a.spec.ts`, 7)]))).toEqual({ file: 'a.spec.ts', line: 7 });
    expect(failingPlace(testWith('unexpected', [at('/Users/ana/shop/e2e/pages/cart.ts', 12)]))).toEqual({ file: '/Users/ana/shop/e2e/pages/cart.ts', line: 12 });
  });

  it('comes from the attempt that explains the test: the last one of a failure, the first one of a flaky test', () => {
    expect(failingPlace(testWith('unexpected', [at(`${ROOT}/a.spec.ts`, 1)], [at(`${ROOT}/a.spec.ts`, 2)]))?.line).toBe(2);
    expect(failingPlace(testWith('flaky', [at(`${ROOT}/a.spec.ts`, 1)], [at(`${ROOT}/a.spec.ts`, 2)], []))?.line).toBe(1);
  });

  it('is read off the stack when the report names no line, but never in a dependency', () => {
    const message = `Error: boom\n\n    at click (/Users/ana/shop/node_modules/lib/index.js:1:1)\n    at pay (/Users/ana/shop/e2e/pages/cart.ts:12:3)\n    at ${ROOT}/a.spec.ts:7:5`;
    expect(failingPlace(testWith('unexpected', [{ message }]))).toEqual({ file: '/Users/ana/shop/e2e/pages/cart.ts', line: 12 });
  });

  it('is null without an error, a place, or a failure', () => {
    expect(failingPlace(testWith('unexpected', [{ message: 'Error: boom' }]))).toBeNull();
    expect(failingPlace(testWith('expected', []))).toBeNull();
  });
});

describe('a run that the reporter saved', () => {
  it('keeps its places, which are relative to the root already', () => {
    const test = testIn('..', 'unexpected', [{ message: 'Error: boom\n\n    at pay (../pages/cart.ts:12:3)\n    at a.spec.ts:7:5', location: { file: '../pages/cart.ts', line: 12, column: 3 } }]);
    expect(failingPlace(test)).toEqual({ file: '../pages/cart.ts', line: 12 });
    const [error] = buildTestDetails(test, '..').attempts[0]?.errors ?? [];
    expect(error?.location).toBe('../pages/cart.ts:12');
    expect(error?.stack.map((line) => line.trim())).toEqual(['at pay (../pages/cart.ts:12:3)', 'at a.spec.ts:7:5']);
  });
});

describe('a configuration without projects', () => {
  // Playwright then runs one project with an empty name.
  const entry = spec({ title: 'pays', project: '', status: 'unexpected', results: [{ status: 'failed', error: { message: 'Error: boom' } }] });
  const analysis = analyzeReports({ reportText: JSON.stringify(report([entry])) });

  it('leaves no empty brackets where a test is named', () => {
    const [test] = analysis.current.run.tests;
    if (test === undefined) throw new Error('no test');
    expect(testLabel(test)).toMatch(/ › pays$/);
    expect(analysis.markdown).toContain(' › pays\n');
    expect(analysis.markdown).not.toContain('\\[\\]');
  });

  it('nor in the history, whose keys keep them', () => {
    const { run } = analysis.current;
    const facts = { verdict: 'FAIL', label: null } as const;
    const earlier: PlaywrightRun = { ...run, info: { ...run.info, startMs: 1 } };
    const history = addToHistory(addToHistory(EMPTY_HISTORY, earlier, facts), { ...run, info: { ...run.info, startMs: 2 } }, facts);
    expect([...(history.runs[0]?.tests.keys() ?? [])]).toEqual([expect.stringMatching(/ › pays \[\]$/)]);
    expect(buildReportModel(analysis, { title: 'shop', history }).history?.trends.map((trend) => trend.label)).toEqual([expect.stringMatching(/ › pays$/)]);
  });

  it('only at the end of a key, also for a repeated test', () => {
    expect(['a.spec.ts › b []', 'a.spec.ts › b [] #2', 'a.spec.ts › b [] [chromium]', 'a.spec.ts › b [chromium]'].map(keyLabel)).toEqual(['a.spec.ts › b', 'a.spec.ts › b #2', 'a.spec.ts › b [] [chromium]', 'a.spec.ts › b [chromium]']);
  });
});

describe('a report names no person', () => {
  const stack = ['    at pay (/Users/ana/shared/lib/click.ts:3:1)', '    at C:\\Users\\Ana Maria\\shared\\x.ts:4:1', `    at ${ROOT}/a.spec.ts:7:5`];

  it('in the stack and the place of an error', () => {
    const details = buildTestDetails(testWith('unexpected', [{ message: `Error: boom\n\n${stack.join('\n')}`, location: { file: '/Users/ana/shared/lib/click.ts', line: 3, column: 1 } }]), ROOT);
    const [error] = details.attempts[0]?.errors ?? [];
    expect(error?.location).toBe('~/shared/lib/click.ts:3');
    expect(error?.stack.map((line) => line.trim())).toEqual(['at pay (~/shared/lib/click.ts:3:1)', 'at ~\\shared\\x.ts:4:1', 'at a.spec.ts:7:5']);
    expect(JSON.stringify(details)).not.toContain('/Users/ana');
  });

  it.each([
    ["Error: ENOENT: no such file or directory, open '/Users/ana/shop/tests/data/user.json'", "ENOENT: no such file or directory, open '…/data/user.json'"],
    ["Error: ENOENT: no such file or directory, open '/home/ana/key.pem'", "ENOENT: no such file or directory, open '~/key.pem'"],
    ['Error: cannot read C:\\Users\\ana\\shop\\a.json', 'cannot read ~/shop/a.json'],
    ["Error: EPERM: operation not permitted, open 'C:\\Users\\Ana Maria\\shop\\tests\\a.json'", "EPERM: operation not permitted, open '…/tests/a.json'"],
    ['TypeError: x is not a function at /home/runner/work/shop/shop/lib/x.ts', 'TypeError: x is not a function at …/lib/x.ts'],
    ['Error: cannot open /etc/hosts', 'cannot open /etc/hosts'],
  ])('in the headline %j', (message, headline) => {
    expect(describeFailure([{ message, snippet: null, location: null }]).headline).toBe(headline);
  });

  it('but keeps the values that a test compares as they are', () => {
    const message = 'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "/home/ana/docs"\nReceived: "/home/ben/docs"';
    expect(describeFailure([{ message, snippet: null, location: null }]).headline).toBe('toBe: expected "/home/ana/docs", received "/home/ben/docs"');
  });

  it('also in the pull request summary', () => {
    const entry = spec({ title: 'reads', status: 'unexpected', results: [{ status: 'failed', error: { message: "Error: ENOENT: no such file or directory, open '/Users/ana/shop/tests/data/user.json'" } }] });
    const { markdown } = analyzeReports({ reportText: JSON.stringify(report([entry])) });
    expect(markdown).toContain('…/data/user.json');
    expect(markdown).not.toContain('/Users/ana');
  });
});
