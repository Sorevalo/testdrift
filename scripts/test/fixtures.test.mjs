// @ts-check
// Committed fixtures must be sanitized real runs: no local paths, host names,
// or URLs, no fields outside the allow-list, and no test titles with tokens
// the web app's dist scan forbids (AGENTS.md §9).
import { readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../gen-fixtures.mjs';
import { FIXTURE_ROOT, findLeaks, formatFixture, sanitizeReport } from '../sanitize-fixture.mjs';

/**
 * @typedef {{ annotations: unknown[], results: Record<string, unknown>[] }} SanitizedTest
 * @typedef {{ suites: { specs: { tests: SanitizedTest[] }[] }[] }} SanitizedShape
 */

/**
 * The first test of the first spec of a sanitized report.
 * @param {unknown} report
 * @returns {SanitizedTest}
 */
function firstTest(report) {
  const test = /** @type {SanitizedShape} */ (report).suites[0]?.specs[0]?.tests[0];
  if (!test) throw new Error('the sanitized report has no test');
  return test;
}

const REPORTS_DIR = new URL('../../fixtures/reports/', import.meta.url);
const FORBIDDEN_TOKENS = ['fetch', 'eval', 'innerhtml'];
const fixtureNames = readdirSync(REPORTS_DIR)
  .filter((name) => name.endsWith('.json'))
  .sort();

describe('fixtures/reports', () => {
  it('holds exactly one fixture per scenario of gen-fixtures', () => {
    expect(fixtureNames).toEqual(SCENARIOS.map((scenario) => `${scenario.name}.json`).sort());
  });

  describe.each(fixtureNames)('%s', (name) => {
    const text = readFileSync(new URL(name, REPORTS_DIR), 'utf8');

    it('contains no local paths, host names, or URLs', () => {
      expect(findLeaks(text, { hostname: os.hostname() })).toEqual([]);
      expect(text).not.toMatch(/\/Users\/|\/home\/|\b[A-Za-z]:\\/);
    });

    it('contains none of the tokens the dist scan forbids', () => {
      const lower = text.toLowerCase();
      expect(FORBIDDEN_TOKENS.filter((token) => lower.includes(token))).toEqual([]);
    });

    it('is already in sanitized form', () => {
      const report = JSON.parse(text);
      expect(Object.keys(report)).toEqual(['config', 'suites', 'errors', 'stats']);
      expect(report.config.rootDir).toBe(`${FIXTURE_ROOT}/tests`);
      expect(formatFixture(sanitizeReport(report, { root: FIXTURE_ROOT }))).toBe(text);
    });
  });
});

describe('sanitizeReport', () => {
  const root = '/Users/someone/work/testdrift/examples/demo';
  const raw = {
    config: {
      configFile: `${root}/playwright.config.ts`,
      rootDir: `${root}/tests`,
      metadata: { actualWorkers: 4, ci: { commitHref: 'https://github.com/x/y/commit/1' } },
      version: '1.65.1',
      workers: 4,
      shard: null,
      projects: [{ id: 'chromium', name: 'chromium', outputDir: `${root}/test-results`, testDir: `${root}/tests`, retries: 1, repeatEach: 1, timeout: 60000 }],
      webServer: { command: 'node server.mjs', url: 'http://127.0.0.1:47317/healthz' },
    },
    suites: [
      {
        title: 'cart.spec.ts',
        file: 'cart.spec.ts',
        line: 0,
        column: 0,
        specs: [
          {
            title: 'adds items',
            ok: false,
            tags: ['critical'],
            id: 'abc',
            file: 'cart.spec.ts',
            line: 5,
            column: 3,
            tests: [
              {
                timeout: 60000,
                annotations: [{ type: 'issue', description: 'DEMO-1', location: { file: `${root}/tests/cart.spec.ts`, line: 5, column: 3 } }],
                expectedStatus: 'passed',
                projectId: 'chromium',
                projectName: 'chromium',
                results: [
                  {
                    workerIndex: 0,
                    parallelIndex: 0,
                    status: 'failed',
                    duration: 1234,
                    error: { message: '\u001b[31mError: expect(locator).toHaveText() failed at http://127.0.0.1:47317/cart.html\u001b[39m\n\nCall log:\n  - waiting', stack: `at ${root}/tests/cart.spec.ts:9:1` },
                    errors: [{ message: 'Error: boom\nsecond line', location: { file: `${root}/tests/cart.spec.ts` } }],
                    stdout: [{ text: 'secret output' }],
                    stderr: [{ text: 'more output' }],
                    retry: 0,
                    startTime: '2026-01-01T00:00:00.000Z',
                    annotations: [],
                    attachments: [{ name: 'trace', path: `${root}/test-results/trace.zip`, contentType: 'application/zip' }],
                    errorLocation: { file: `${root}/tests/cart.spec.ts`, line: 9, column: 1 },
                  },
                ],
                status: 'unexpected',
              },
            ],
          },
        ],
      },
    ],
    errors: [],
    stats: { startTime: '2026-01-01T00:00:00.000Z', duration: 2000.5, expected: 0, skipped: 0, unexpected: 1, flaky: 0 },
  };

  const sanitized = sanitizeReport(raw, { root });
  const text = formatFixture(sanitized);

  it('keeps only allow-listed fields and rewrites the demo root', () => {
    expect(sanitized.config).toEqual({
      rootDir: '/work/demo/tests',
      version: '1.65.1',
      workers: 4,
      shard: null,
      projects: [{ id: 'chromium', name: 'chromium', retries: 1, repeatEach: 1, timeout: 60000 }],
    });
    expect(text).not.toContain('metadata');
    expect(text).not.toContain('configFile');
    expect(text).not.toContain('webServer');
    expect(text).not.toContain('secret output');
    expect(text).not.toContain('trace.zip');
    expect(text).not.toContain('stack');
  });

  it('cuts error messages to their first line without colour codes or URL origins', () => {
    const result = firstTest(sanitized).results[0];
    expect(result?.error).toEqual({ message: 'Error: expect(locator).toHaveText() failed at /cart.html' });
    expect(result?.errors).toEqual([{ message: 'Error: boom' }]);
    expect(result?.errorLocation).toEqual({ line: 9, column: 1, file: '/work/demo/tests/cart.spec.ts' });
  });

  it('drops annotation locations', () => {
    const test = firstTest(sanitized);
    expect(test.annotations).toEqual([{ type: 'issue', description: 'DEMO-1' }]);
  });

  it('leaves nothing for findLeaks to report', () => {
    expect(findLeaks(text, { hostname: 'build-host-01' })).toEqual([]);
    expect(findLeaks(JSON.stringify(raw), { hostname: 'build-host-01' })).toEqual(['a /Users/ path', 'a URL', 'an IPv4 address']);
  });

  it('reports a machine host name of 6 or more characters', () => {
    expect(findLeaks('runner build-host-01 ok', { hostname: 'build-host-01.example' })).toEqual(["this machine's host name"]);
    expect(findLeaks('the word tester', { hostname: 'test' })).toEqual([]);
  });
});
