// Reading Playwright's error text and grouping failures by cause. The
// messages are the formats Playwright writes, with made-up values.
import { describe, expect, it } from 'vitest';
import { maskVolatile, parseCodeFrame, primaryError, splitError } from '../src/error-text.js';
import { describeFailure, groupProblems, type AttemptError } from '../src/index.js';
import { run, spec, type SpecInput } from './helpers.js';

const error = (message: string): AttemptError => ({ message, snippet: null, location: null });
const describeOne = (message: string) => describeFailure([error(message)]);

const TO_HAVE_TEXT = [
  "Error: \u001b[2mexpect(\u001b[22m\u001b[31mlocator\u001b[39m\u001b[2m).\u001b[22mtoHaveText\u001b[2m(\u001b[22m\u001b[32mexpected\u001b[39m\u001b[2m)\u001b[22m failed",
  '',
  "Locator:  getByRole('status')",
  'Expected: \u001b[32m"Paid"\u001b[39m',
  'Received: \u001b[31m"Declined"\u001b[39m',
  'Timeout:  1500ms',
  '',
  'Call log:',
  '\u001b[2m  - waiting for getByRole(\'status\')\u001b[22m',
  '    16 × locator resolved to <p role="status">Declined</p>',
  '',
  '',
  '  14 |   await page.click();',
  "> 15 |   await expect(page.getByRole('status')).toHaveText('Paid');",
  '     |                                          ^',
  '  16 | });',
  '    at /work/shop/tests/pay.spec.ts:15:42',
].join('\n');

describe('splitError', () => {
  it('separates message, call log, code frame, and stack', () => {
    const parts = splitError(error(TO_HAVE_TEXT));
    expect(parts.body.endsWith('Timeout:  1500ms')).toBe(true);
    expect(parts.body).toContain('\u001b[32m"Paid"');
    expect(parts.callLog).toEqual(["- waiting for getByRole('status')", '  16 × locator resolved to <p role="status">Declined</p>']);
    expect(parts.frame.map((line) => [line.number, line.marked])).toEqual([
      [14, false],
      [15, true],
      [null, false],
      [16, false],
    ]);
    expect(parts.stack).toEqual(['at /work/shop/tests/pay.spec.ts:15:42']);
  });

  it('keeps text that only looks like a code frame in the message', () => {
    const parts = splitError(error('Error: table differs\n\n 1 | a\n 2 | b'));
    expect(parts.frame).toEqual([]);
    expect(parts.body).toContain(' 2 | b');
  });

  it('uses the separate snippet when the message holds no frame', () => {
    const parts = splitError({ message: 'Error: boom', snippet: '  1 | a\n> 2 | b\n    | ^', location: null });
    expect(parts.frame.find((line) => line.marked)).toEqual({ number: 2, text: ' b', marked: true });
    expect(parseCodeFrame('nothing here')).toEqual([]);
  });
});

describe('describeFailure', () => {
  it.each([
    ['a web-first assertion', TO_HAVE_TEXT, 'assertion', `getByRole('status') toHaveText: expected "Paid", received "Declined"`],
    [
      'the older wording',
      'Error: Timed out 5000ms waiting for expect(locator).toHaveText(expected)\n\nLocator: getByTestId("total")\nExpected string: "10"\nReceived string: "9"\nCall log:\n  - expect.toHaveText with timeout 5000ms',
      'assertion',
      'getByTestId("total") toHaveText: expected "10", received "9"',
    ],
    [
      'an element that never appeared',
      "Error: expect(locator).toBeVisible() failed\n\nLocator: getByText('Paid')\nExpected: visible\nReceived: <element(s) not found>\nTimeout: 5000ms",
      'missing-element',
      "getByText('Paid'): element not found",
    ],
    [
      'an action on a missing element',
      "TimeoutError: locator.click: Timeout 2500ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Pay' })\n",
      'missing-element',
      "getByRole('button', { name: 'Pay' }): element not found (locator.click)",
    ],
    [
      'an action on a disabled element',
      "TimeoutError: locator.click: Timeout 2500ms exceeded.\nCall log:\n  - waiting for getByRole('button')\n    - locator resolved to <button disabled>Pay</button>\n  - attempting click action\n    - element is not enabled\n",
      'blocked-element',
      "getByRole('button'): not enabled (locator.click)",
    ],
    [
      'a covered element',
      "TimeoutError: locator.click: Timeout 2500ms exceeded.\nCall log:\n  - waiting for getByRole('button')\n    - locator resolved to <button>Pay</button>\n    - <div class=\"modal\"></div> intercepts pointer events\n",
      'blocked-element',
      "getByRole('button'): another element covers it (locator.click)",
    ],
    [
      'an ambiguous locator',
      "Error: locator.click: Error: strict mode violation: getByRole('button') resolved to 3 elements:\n    1) <button>A</button>",
      'ambiguous-locator',
      "getByRole('button') matches 3 elements",
    ],
    [
      'a refused connection',
      'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/cart\nCall log:\n  - navigating to "http://localhost:3000/cart"',
      'network',
      'page.goto: ERR_CONNECTION_REFUSED http://localhost:3000/cart',
    ],
    ['a closed page', 'Error: page.click: Target page, context or browser has been closed', 'crash', 'page.click: Target page, context or browser has been closed'],
    ['a script error', "TypeError: Cannot read properties of undefined (reading 'length')", 'code', "TypeError: Cannot read properties of undefined (reading 'length')"],
    ['a screenshot', 'Error: expect(page).toHaveScreenshot(expected) failed\n\n  2345 pixels (ratio 0.01 of all image pixels) are different.\n\nSnapshot: home.png', 'snapshot', 'home.png: 2345 pixels (ratio 0.01 of all image pixels) are different'],
    ['a test timeout alone', 'Test timeout of 30000ms exceeded.', 'timeout', 'Test timeout of 30000ms exceeded.'],
    ['a message of its own', 'Error: GET /orders/7\n\nexpect(received).toBe(expected) // Object.is equality\n\nExpected: 200\nReceived: 500', 'assertion', 'GET /orders/7: expected 200, received 500'],
    ['a plain comparison', 'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 1\nReceived: 2', 'assertion', 'toBe: expected 1, received 2'],
    ['a negated matcher', "Error: expect(locator).not.toBeVisible() failed\n\nLocator: getByRole('dialog')\nExpected: not visible\nReceived: visible", 'assertion', "getByRole('dialog') not.toBeVisible: expected not visible, received visible"],
    ['a deep difference', 'Error: expect(received).toEqual(expected) // deep equality\n\n- Expected  - 2\n+ Received  + 2\n\n  Object {\n-   "city": "A",\n-   "zip": 1,\n+   "city": "B",\n+   "zip": 2,\n  }', 'assertion', 'toEqual: expected "city": "A", received "city": "B" (2 more lines differ)'],
    ['a list that stayed empty', "Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByRole('heading')\nTimeout: 2000ms\n- Expected  - 4\n+ Received  + 1\n\n- Array [\n-   \"Lamp\",\n-   \"Bulb\",\n- ]\n+ Array []", 'assertion', `getByRole('heading') toHaveText: expected "Lamp", received an empty list (1 more line differs)`],
    ['a missing element that the message names last', "Error: expect(locator).toContainText(expected) failed\n\nLocator: getByRole('listitem')\nExpected substring: \"Out of stock\"\nTimeout: 2000ms\nError: element(s) not found", 'missing-element', "getByRole('listitem'): element not found"],
    ['a difference in structure only', 'Error: expect(received).toEqual(expected) // deep equality\n\n- Expected  - 1\n+ Received  + 1\n\n- Array [\n+ Object {', 'assertion', 'toEqual: the values differ'],
    ['an error Playwright writes itself', 'Expected to fail, but passed.', 'other', 'Expected to fail, but passed.'],
  ] as const)('names %s', (_name, message, kind, headline) => {
    expect(describeOne(message)).toMatchObject({ kind, headline });
  });

  it('explains a test timeout by the call that hung', () => {
    const errors = [error('Test timeout of 30000ms exceeded.'), error("Error: locator.fill: Test timeout of 30000ms exceeded.\nCall log:\n  - waiting for getByLabel('Email')\n")];
    expect(primaryError(errors)).toBe(errors[1]);
    expect(describeFailure(errors)).toMatchObject({ kind: 'missing-element', locator: "getByLabel('Email')" });
  });

  it('covers attempts without an error', () => {
    expect(describeFailure([], 'interrupted').headline).toBe('Interrupted before it finished');
    expect(describeFailure([], 'timedOut')).toMatchObject({ kind: 'timeout', headline: 'Timed out' });
    expect(describeFailure([error('')]).headline).toBe('Failed without an error message');
  });

  it('is one short line, whatever the input', () => {
    const { headline } = describeOne(`Error: ${'very long '.repeat(500)}\nsecond line`);
    expect(headline.length).toBeLessThanOrEqual(240);
    expect(headline).not.toContain('\n');
  });
});

describe('fingerprints', () => {
  const same = (a: string, b: string): boolean => describeOne(a).fingerprint === describeOne(b).fingerprint;
  const received = (value: string, line = 'expect(status).toBe(200)'): string =>
    `Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 200\nReceived: ${value}\n\n  4 |\n> 5 |   ${line};\n    |   ^`;

  it('are equal when only volatile parts differ', () => {
    expect(same(TO_HAVE_TEXT, TO_HAVE_TEXT.replace('1500ms', '1501ms').replace('16 ×', '3 ×').replace('Declined"', 'Pending"'))).toBe(true);
    expect(same('Error: GET /orders/7\n\nexpect(received).toBe(expected)\n\nExpected: 200\nReceived: 500', 'Error: GET /orders/8\n\nexpect(received).toBe(expected)\n\nExpected: 200\nReceived: 503')).toBe(true);
    expect(same(received('500'), received('404'))).toBe(true);
  });

  it('differ for another locator, another expectation, or another failing line', () => {
    expect(same(TO_HAVE_TEXT, TO_HAVE_TEXT.replaceAll("getByRole('status')", "getByRole('alert')"))).toBe(false);
    expect(same(TO_HAVE_TEXT, TO_HAVE_TEXT.replaceAll('"Paid"', '"Refunded"'))).toBe(false);
    expect(same(received('500'), received('500', 'expect(total).toBe(200)'))).toBe(false);
  });

  it('mask ids, times, and numbers', () => {
    expect(maskVolatile('order 3f2b8c1e-1111-2222-3333-444455556666 at 2026-12-22T10:00:00Z took 1,234.5 ms (a1b2c3d4e5)')).toBe('order <id> at <time> took <n> ms (<id>)');
  });
});

describe('groupProblems', () => {
  const missing = "TimeoutError: locator.click: Timeout 100ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Pay' })\n";
  const failed = (input: SpecInput, message: string): ReturnType<typeof spec> => spec({ status: 'unexpected', results: [{ status: 'failed', error: { message } }], ...input });

  it('puts tests with one cause into one problem, biggest first, and lists flaky tests apart', () => {
    const problems = groupProblems(
      run([
        failed({ title: 'b', file: 'b.spec.ts' }, 'TypeError: x is undefined'),
        failed({ title: 'a', file: 'a.spec.ts' }, missing),
        failed({ title: 'c', file: 'c.spec.ts', project: 'firefox' }, missing),
        spec({ title: 'd', file: 'd.spec.ts', status: 'flaky', results: [{ status: 'failed', error: { message: missing } }, { status: 'passed', retry: 1 }] }),
        spec({ title: 'e', file: 'e.spec.ts' }),
      ]),
    );
    expect(problems.map((problem) => [problem.kind, problem.failed.map((test) => test.title), problem.flaky.map((test) => test.title)])).toEqual([
      ['missing-element', ['a', 'c'], ['d']],
      ['code', ['b'], []],
    ]);
    expect(problems[0]?.id).toMatch(/^[0-9a-f]{8}$/);
  });

  it('describes a failed test by its last failed attempt and a flaky one by its first', () => {
    const [problem] = groupProblems(run([spec({ status: 'unexpected', results: [{ status: 'failed', error: { message: 'Error: first' } }, { status: 'failed', retry: 1, error: { message: 'Error: last' } }] })]));
    expect(problem?.title).toBe('last');
    const [flaky] = groupProblems(run([spec({ status: 'flaky', results: [{ status: 'failed', error: { message: 'Error: first' } }, { status: 'passed', retry: 1 }] })]));
    expect(flaky?.title).toBe('first');
  });

  it('does not depend on the order of the report', () => {
    const specs = ['x', 'y', 'z'].map((title) => failed({ id: title, title, file: `${title}.spec.ts` }, missing));
    const summary = (order: typeof specs): unknown => groupProblems(run(order)).map((problem) => [problem.id, problem.title, problem.failed.map((test) => test.id)]);
    expect(summary([...specs].reverse())).toEqual(summary(specs));
  });

  it('has nothing to report for a clean run', () => {
    expect(groupProblems(run([spec(), spec({ status: 'skipped', results: [{ status: 'skipped' }] })]))).toEqual([]);
  });
});
