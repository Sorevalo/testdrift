import { describe, expect, it } from 'vitest';
import { MAX_SUITE_DEPTH, ParseError, parsePlaywrightReport, readPlaywrightReport } from '../src/index.js';
import { report, run, spec, thrown, type JsonRecord } from './helpers.js';

function shapeError(value: unknown): ParseError {
  const error = thrown(() => readPlaywrightReport(value));
  if (!(error instanceof ParseError)) throw new Error('expected a ParseError');
  expect(error.kind).toBe('shape');
  return error;
}

/** A valid report with one nested describe, for mutation by the tests below. */
function nestedReport(): JsonRecord {
  return {
    config: { shard: null },
    suites: [
      {
        title: 'a.spec.ts',
        specs: [],
        suites: [{ title: 'group', specs: [spec({ id: 'x', title: 'works', results: [{}, { retry: 1 }] })] }],
      },
    ],
    stats: { duration: 10, expected: 1, skipped: 0, unexpected: 0, flaky: 0 },
  };
}

function firstRootSuite(value: JsonRecord): JsonRecord {
  return (value.suites as JsonRecord[])[0] as JsonRecord;
}

function firstNestedSpec(value: JsonRecord): JsonRecord {
  const nested = (firstRootSuite(value).suites as JsonRecord[])[0] as JsonRecord;
  return (nested.specs as JsonRecord[])[0] as JsonRecord;
}

function firstNestedTest(value: JsonRecord): JsonRecord {
  return (firstNestedSpec(value).tests as JsonRecord[])[0] as JsonRecord;
}

describe('parsePlaywrightReport', () => {
  it('reads identity, titles, tags, project, status, and attempts', () => {
    const parsed = readPlaywrightReport(nestedReport());
    expect(parsed.tests).toHaveLength(1);
    const [test] = parsed.tests;
    expect(test).toMatchObject({
      id: 'x|chromium',
      specId: 'x',
      projectName: 'chromium',
      file: 'a.spec.ts',
      title: 'works',
      titlePath: ['group', 'works'],
      status: 'passed',
    });
    expect(test?.attempts.map((attempt) => attempt.retry)).toEqual([0, 1]);
    expect(parsed.shard).toBeNull();
    expect(parsed.stats).toEqual({ startTime: null, durationMs: 10, expected: 1, skipped: 0, unexpected: 0, flaky: 0 });
  });

  it('maps Playwright statuses to passed, failed, flaky, and skipped', () => {
    const parsed = run([
      spec({ status: 'expected' }),
      spec({ status: 'unexpected', results: [{ status: 'failed' }] }),
      spec({ status: 'flaky' }),
      spec({ status: 'skipped', results: [{ status: 'skipped' }] }),
    ]);
    expect(parsed.tests.map((test) => test.status)).toEqual(['passed', 'failed', 'flaky', 'skipped']);
  });

  it('derives the status from the last attempt when test.status is missing', () => {
    const parsed = run([
      spec({ status: null, results: [{ status: 'passed' }] }),
      spec({ status: null, results: [{ status: 'failed' }, { status: 'passed', retry: 1 }] }),
      spec({ status: null, results: [{ status: 'passed' }, { status: 'timedOut', retry: 1 }] }),
      spec({ status: null, results: [{ status: 'interrupted' }] }),
      spec({ status: null, results: [{ status: 'skipped' }] }),
      spec({ status: null, results: [] }),
    ]);
    expect(parsed.tests.map((test) => test.status)).toEqual(['passed', 'flaky', 'failed', 'failed', 'skipped', 'skipped']);
  });

  it('normalizes backslashes in file paths', () => {
    expect(run([spec({ file: 'tests\\cart\\a.spec.ts' })]).tests[0]?.file).toBe('tests/cart/a.spec.ts');
  });

  it('makes repeated identities unique in report order', () => {
    const parsed = run([spec({ id: 'same' }), spec({ id: 'same' }), spec({ id: 'same', project: 'firefox' })]);
    expect(parsed.tests.map((test) => test.id)).toEqual(['same|chromium', 'same|chromium#2', 'same|firefox']);
  });

  it('keeps the first line of an error message without ANSI colour codes', () => {
    const parsed = run([spec({ status: 'unexpected', results: [{ status: 'failed', error: { message: '\u001b[31mError: boom\u001b[39m\n    at stack' } }] })]);
    expect(parsed.tests[0]?.attempts[0]?.errorMessage).toBe('Error: boom');
    expect(run([spec()]).tests[0]?.attempts[0]?.errorMessage).toBeNull();
  });

  it('reads the shard and ignores unknown fields', () => {
    const parsed = readPlaywrightReport(report([spec()], { config: { shard: { current: 2, total: 3 }, extra: [1] }, unknown: { deep: true } }));
    expect(parsed.shard).toEqual({ current: 2, total: 3 });
  });

  it('reads an empty report', () => {
    const parsed = readPlaywrightReport(report([]));
    expect(parsed.tests).toEqual([]);
  });

  it('counts the errors that Playwright recorded outside of tests', () => {
    expect(readPlaywrightReport(report([])).info.errors).toBe(0);
    expect(readPlaywrightReport(report([], { errors: [{ message: 'Error: No tests found' }] })).info.errors).toBe(1);
    // Never a reason to reject a report.
    for (const errors of [undefined, null, 'x', {}]) expect(readPlaywrightReport(report([], { errors })).info.errors).toBe(0);
  });

  it('parses JSON text end to end', () => {
    const parsed = parsePlaywrightReport(JSON.stringify(nestedReport()));
    expect(parsed.tests[0]?.id).toBe('x|chromium');
  });
});

describe('shape errors carry the exact JSON path', () => {
  it.each<[string, (value: JsonRecord) => void, string]>([
    ['the root is not an object', () => undefined, ''],
    ['suites is missing', (value) => { delete value.suites; }, 'Invalid report at $.suites: missing required field.'],
    ['stats is missing', (value) => { delete value.stats; }, 'Invalid report at $.stats: missing required field.'],
    ['stats.duration is a string', (value) => { (value.stats as JsonRecord).duration = '10'; }, 'Invalid report at $.stats.duration: expected a finite number, found a string.'],
    ['a test has no projectName', (value) => { delete firstNestedTest(value).projectName; }, 'Invalid report at $.suites[0].suites[0].specs[0].tests[0].projectName: missing required field.'],
    ['a test status is unknown', (value) => { firstNestedTest(value).status = 'weird'; }, 'Invalid report at $.suites[0].suites[0].specs[0].tests[0].status: unknown test status "weird" (known: "expected", "unexpected", "flaky", "skipped"); if a newer Playwright version writes it, upgrade TestDrift.'],
    ['a duration is negative', (value) => { ((firstNestedTest(value).results as JsonRecord[])[1] as JsonRecord).duration = -1; }, 'Invalid report at $.suites[0].suites[0].specs[0].tests[0].results[1].duration: expected a number of at least 0, found -1.'],
    ['a duration is absurdly large', (value) => { ((firstNestedTest(value).results as JsonRecord[])[0] as JsonRecord).duration = 1e300; }, 'Invalid report at $.suites[0].suites[0].specs[0].tests[0].results[0].duration: expected a number of at most 9007199254740991, found 1e+300.'],
    ['a retry is fractional', (value) => { ((firstNestedTest(value).results as JsonRecord[])[0] as JsonRecord).retry = 0.5; }, 'Invalid report at $.suites[0].suites[0].specs[0].tests[0].results[0].retry: expected a whole number, found 0.5.'],
    ['a result status is unknown', (value) => { ((firstNestedTest(value).results as JsonRecord[])[0] as JsonRecord).status = 'exploded'; }, 'Invalid report at $.suites[0].suites[0].specs[0].tests[0].results[0].status: unknown result status "exploded" (known: "passed", "failed", "timedOut", "skipped", "interrupted"); if a newer Playwright version writes it, upgrade TestDrift.'],
    ['an annotation has no type', (value) => { firstNestedTest(value).annotations = [{ description: 'x' }]; }, 'Invalid report at $.suites[0].suites[0].specs[0].tests[0].annotations[0].type: missing required field.'],
    ['a tag is a number', (value) => { firstNestedSpec(value).tags = ['ok', 7]; }, 'Invalid report at $.suites[0].suites[0].specs[0].tags[1]: expected a string, found a number.'],
    ['nested suites is an object', (value) => { firstRootSuite(value).suites = {}; }, 'Invalid report at $.suites[0].suites: expected an array, found an object.'],
    ['a spec id is empty', (value) => { firstNestedSpec(value).id = ''; }, 'Invalid report at $.suites[0].suites[0].specs[0].id: expected a non-empty string.'],
    ['the shard total is zero', (value) => { value.config = { shard: { current: 1, total: 0 } }; }, 'Invalid report at $.config.shard.total: expected a number of at least 1, found 0.'],
  ])('%s', (_name, mutate, message) => {
    if (message === '') {
      expect(shapeError([]).message).toBe('Invalid report at $: expected an object, found an array.');
      return;
    }
    const value = nestedReport();
    mutate(value);
    const error = shapeError(value);
    expect(error.message).toBe(message);
    expect(message).toContain(`at ${error.path}:`);
  });

  it('rejects suites nested deeper than the limit without overflowing the stack', () => {
    let suite: JsonRecord = { title: 'deepest', specs: [] };
    for (let depth = 0; depth < MAX_SUITE_DEPTH + 5; depth++) suite = { title: `level ${String(depth)}`, specs: [], suites: [suite] };
    const error = shapeError({ suites: [suite], stats: { duration: 0, expected: 0, skipped: 0, unexpected: 0, flaky: 0 } });
    expect(error.message).toContain(`suites are nested more than ${String(MAX_SUITE_DEPTH)} levels deep`);
  });
});
