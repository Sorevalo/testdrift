// @ts-check
// Committed fixtures must be sanitized real runs: no local paths, host names,
// or URLs, no fields outside the allow-list, and no test titles with tokens
// the web app's dist scan forbids (AGENTS.md §9).
import { readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../gen-fixtures.mjs';
import { HTML_SCENARIOS } from '../gen-html-fixtures.mjs';
import { HTML_REPORT_MARKER, HTML_SHELL_HEAD, buildHtmlReport, decodeHtmlReport, extractZip, readZip } from '../lib/html-report.mjs';
import { FIXTURE_ROOT, findLeaks, formatFixture, htmlReportEntryTexts, sanitizeHtmlReport, sanitizeReport } from '../sanitize-fixture.mjs';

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

describe('fixtures/showcase', () => {
  const dir = new URL('../../fixtures/showcase/', import.meta.url);
  const read = (/** @type {string} */ name) => readFileSync(new URL(name, dir), 'utf8');

  it.each(['index.html', 'baseline.html'])('%s keeps errors and steps, but no local paths, host names, or URLs', (name) => {
    const texts = htmlReportEntryTexts(read(name));
    expect(texts.length).toBeGreaterThan(1);
    for (const text of [read(name), ...texts]) expect(findLeaks(text, { hostname: os.hostname() })).toEqual([]);
    expect(texts.join('\n')).toContain('Before Hooks');
  });

  it('history.json holds the runs and no local data', () => {
    const text = read('history.json');
    expect(findLeaks(text, { hostname: os.hostname() })).toEqual([]);
    expect(JSON.parse(text)).toMatchObject({ version: 1, runs: Array.from({ length: 9 }, (_, index) => ({ label: `nightly ${String(index + 1)}` })) });
  });

  it('data/ holds exactly the screenshots that the report shows, without text metadata', () => {
    const texts = htmlReportEntryTexts(read('index.html')).join('\n');
    const shown = new Set([...texts.matchAll(/"path":\s*"data\/([^"]+)"/g)].map((match) => match[1]));
    const names = readdirSync(new URL('data/', dir));
    expect(new Set(names)).toEqual(shown);
    for (const name of names) {
      const bytes = readFileSync(new URL(`data/${name}`, dir));
      expect(bytes.subarray(1, 4).toString('latin1'), name).toBe('PNG');
      expect(bytes.toString('latin1'), name).not.toMatch(/tEXt|iTXt|zTXt|eXIf/);
    }
  });

  it('small/ holds one small WebP file for each of them, without metadata', () => {
    const names = readdirSync(new URL('small/', dir));
    expect(names).toEqual(readdirSync(new URL('data/', dir)).map((name) => name.replace(/\.png$/, '.webp')));
    let total = 0;
    for (const name of names) {
      const bytes = readFileSync(new URL(`small/${name}`, dir));
      expect([bytes.toString('latin1', 0, 4), bytes.toString('latin1', 8, 12)], name).toEqual(['RIFF', 'WEBP']);
      expect(bytes.toString('latin1'), name).not.toMatch(/EXIF|XMP /);
      total += bytes.length;
    }
    // They are part of the web app's script, which has a budget (scripts/verify-dist.mjs).
    expect(total).toBeLessThan(60_000);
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

const HTML_DIR = new URL('../../fixtures/reports-html/', import.meta.url);
const LOCAL_PATH = /\/Users\/|\/home\/|\b[A-Za-z]:\\/;

/**
 * Test identities of a JSON report: `spec.id|projectName`.
 * @param {any} report
 * @returns {string[]}
 */
function jsonIdentities(report) {
  /** @type {string[]} */
  const ids = [];
  /** @param {any} suite */
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) for (const test of spec.tests) ids.push(`${String(spec.id)}|${String(test.projectName)}`);
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites) walk(suite);
  return ids.sort();
}

/**
 * Test identities of an HTML report: `testId|projectName`.
 * @param {Map<string, any>} entries
 * @returns {string[]}
 */
function htmlIdentities(entries) {
  /** @type {string[]} */
  const ids = [];
  for (const [name, value] of entries) {
    if (name === 'report.json') continue;
    for (const test of value.tests) ids.push(`${String(test.testId)}|${String(test.projectName)}`);
  }
  return ids.sort();
}

describe('fixtures/reports-html', () => {
  it('holds one .json and .html pair per scenario of gen-html-fixtures', () => {
    const names = readdirSync(HTML_DIR).sort();
    expect(names).toEqual(HTML_SCENARIOS.flatMap((scenario) => [`${scenario.name}.html`, `${scenario.name}.json`]).sort());
  });

  describe.each(HTML_SCENARIOS.map((scenario) => scenario.name))('%s', (name) => {
    const jsonText = readFileSync(new URL(`${name}.json`, HTML_DIR), 'utf8');
    const htmlText = readFileSync(new URL(`${name}.html`, HTML_DIR), 'utf8');
    const entryTexts = htmlReportEntryTexts(htmlText);
    /** @type {Map<string, any>} */
    const entries = decodeHtmlReport(htmlText);

    it('contains no local paths, host names, or URLs (JSON, and HTML after decoding)', () => {
      expect(findLeaks(jsonText, { hostname: os.hostname() })).toEqual([]);
      for (const text of entryTexts) expect(findLeaks(text, { hostname: os.hostname() })).toEqual([]);
      // Random base64 may spell a short host name or `localhost` by chance, so the raw file gets the path checks only.
      expect(jsonText).not.toMatch(LOCAL_PATH);
      expect(htmlText).not.toMatch(LOCAL_PATH);
    });

    it('contains none of the tokens the dist scan forbids (HTML after decoding)', () => {
      for (const text of [jsonText, ...entryTexts]) {
        const lower = text.toLowerCase();
        expect(FORBIDDEN_TOKENS.filter((token) => lower.includes(token))).toEqual([]);
      }
    });

    it('is already in sanitized form (HTML compared by decoded entries)', () => {
      expect(formatFixture(sanitizeReport(JSON.parse(jsonText), { root: FIXTURE_ROOT }))).toBe(jsonText);
      expect(decodeHtmlReport(sanitizeHtmlReport(htmlText, { root: FIXTURE_ROOT }))).toEqual(entries);
    });

    it('is a minimal shell: no viewer, one data block, nothing after it', () => {
      expect(htmlText.startsWith(`${HTML_SHELL_HEAD}${HTML_REPORT_MARKER}`)).toBe(true);
      expect(htmlText.split(HTML_REPORT_MARKER)).toHaveLength(2);
      expect(htmlText.endsWith('</template>')).toBe(true);
      expect(htmlText).not.toMatch(/<script|<style/i);
    });

    it('keeps spec files in Playwright order with report.json last, and only allow-listed fields', () => {
      const names = readZip(extractZip(htmlText)).map((file) => file.name);
      expect(names.at(-1)).toBe('report.json');
      expect(names.slice(0, -1).every((entry) => /^[0-9a-f]{20}\.json$/.test(entry))).toBe(true);
      const report = entries.get('report.json');
      expect(Object.keys(report)).toEqual(['metadata', 'startTime', 'duration', 'files', 'projectNames', 'stats', 'errors', 'options', 'machines']);
      expect([report.metadata, report.startTime, report.options, report.machines]).toEqual([{}, 0, {}, []]);
      for (const [entry, value] of entries) {
        if (entry === 'report.json') continue;
        for (const test of value.tests) {
          expect(Object.keys(test)).toEqual(['testId', 'title', 'projectName', 'location', 'duration', 'annotations', 'tags', 'outcome', 'path', 'ok', 'results']);
          for (const result of test.results) {
            expect(result).toMatchObject({ startTime: '1970-01-01T00:00:00.000Z', steps: [], attachments: [] });
          }
        }
      }
    });

    it('pairs the same tests as its JSON twin', () => {
      expect(htmlIdentities(entries)).toEqual(jsonIdentities(JSON.parse(jsonText)));
    });
  });
});

describe('sanitizeHtmlReport', () => {
  const root = '/Users/someone/work/testdrift/examples/demo';
  const fileId = 'ab12cd34ef56ab78cd90';
  const raw = buildHtmlReport(
    {
      metadata: { actualWorkers: 4, ci: { commitHref: 'https://github.com/x/y/commit/1' }, gitCommit: { hash: 'abc' } },
      startTime: 1797861272737,
      duration: 2000.5,
      files: [{ fileId, fileName: 'cart.spec.ts', tests: [{ testId: 'x', title: 'secret summary copy' }], stats: { total: 1, expected: 0, unexpected: 1, flaky: 0, skipped: 0, ok: false } }],
      projectNames: ['chromium'],
      stats: { total: 1, expected: 0, unexpected: 1, flaky: 0, skipped: 0, ok: false },
      errors: [],
      options: { title: 'Private title', noSnippets: false },
      machines: [{ tag: ['host-a'] }],
    },
    [
      {
        fileId,
        value: {
          fileId,
          fileName: 'cart.spec.ts',
          tests: [
            {
              testId: `${fileId}-0001`,
              title: 'adds items',
              projectName: 'chromium',
              location: { file: 'cart.spec.ts', line: 5, column: 3 },
              duration: 1234,
              annotations: [{ type: 'issue', description: 'DEMO-1', location: { file: `${root}/tests/cart.spec.ts`, line: 5, column: 3 } }],
              tags: ['@critical'],
              outcome: 'unexpected',
              path: ['cart'],
              ok: false,
              results: [
                {
                  duration: 1234,
                  startTime: '2026-12-21T13:54:33.386Z',
                  retry: 0,
                  steps: [{ title: 'Navigate', snippet: 'secret source line' }],
                  errors: [{ message: '\u001b[31mError: failed at http://127.0.0.1:47317/cart.html\u001b[39m\n\nCall log:', codeframe: 'secret frame' }],
                  status: 'failed',
                  annotations: [],
                  attachments: [{ name: 'trace', path: `${root}/test-results/trace.zip` }],
                  workerIndex: 2,
                },
              ],
            },
          ],
        },
      },
    ],
  );
  const sanitized = sanitizeHtmlReport(raw, { root });
  /** @type {Map<string, any>} */
  const entries = decodeHtmlReport(sanitized);
  const text = htmlReportEntryTexts(sanitized).join('\n');

  it('drops metadata, options, machines, steps, attachments, code frames, and annotation locations', () => {
    for (const secret of ['commitHref', 'gitCommit', 'Private title', 'host-a', 'secret source line', 'secret frame', 'trace.zip', 'secret summary copy', '/Users/']) {
      expect(text).not.toContain(secret);
    }
    expect(entries.get(`${fileId}.json`).tests[0].annotations).toEqual([{ type: 'issue', description: 'DEMO-1' }]);
  });

  it('cuts error messages to their first line without colour codes or URL origins', () => {
    expect(entries.get(`${fileId}.json`).tests[0].results[0].errors).toEqual([{ message: 'Error: failed at /cart.html' }]);
  });

  it('keeps what core reads', () => {
    const test = entries.get(`${fileId}.json`).tests[0];
    expect(test).toMatchObject({ testId: `${fileId}-0001`, title: 'adds items', tags: ['@critical'], outcome: 'unexpected', path: ['cart'] });
    expect(test.results[0]).toMatchObject({ duration: 1234, retry: 0, status: 'failed', workerIndex: 2 });
    expect(entries.get('report.json')).toMatchObject({ duration: 2000.5, stats: { expected: 0, unexpected: 1 }, files: [{ fileId, fileName: 'cart.spec.ts', tests: [] }] });
  });

  it('leaves nothing for findLeaks to report', () => {
    expect(findLeaks(text, { hostname: 'build-host-01' })).toEqual([]);
  });
});
