// The three ways Playwright has wrapped the data block of its HTML report,
// and the fields that older versions write differently. Only 1.65.1 reports
// are real runs in this repository; the older forms follow Playwright's HTML
// reporter source at v1.30, v1.40, v1.45, v1.52, v1.54, v1.55, v1.57, and v1.58.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ParseError, analyzeReports, detectReportFormat, parsePlaywrightHtmlReport } from '../src/index.js';
import { thrown, type JsonRecord } from './helpers.js';
import { MARKER, buildZip, htmlParts, htmlTest, shell } from './html-helpers.js';

const WRAPPERS = [
  ['1.60 and later', '<template id="playwrightReportBase64">data:application/zip;base64,', '</template>'],
  ['1.55 to 1.58', '<script id="playwrightReportBase64" type="application/zip">data:application/zip;base64,', '</script>'],
  ['1.54 and earlier', '<script>\nwindow.playwrightReportBase64 = "data:application/zip;base64,', '";</script>'],
] as const;

/** Moves the data block of a current report into another wrapper. */
function rewrap(text: string, open: string, close: string): string {
  return text.replace(MARKER, () => open).replace('</template>', () => close);
}

const fixture = readFileSync(new URL('../../../fixtures/reports-html/flaky.html', import.meta.url), 'utf8');

describe.each(WRAPPERS)('the wrapper of Playwright %s', (_versions, open, close) => {
  const text = rewrap(fixture, open, close);

  it('is detected and gives the same analysis as the current one', () => {
    expect(detectReportFormat(text)).toBe('html');
    const [older, current] = [analyzeReports({ reportText: text }), analyzeReports({ reportText: fixture })];
    expect(older.markdown).toBe(current.markdown);
    expect(older.current.run).toEqual(current.current.run);
  });

  it('is rejected when it is cut off or holds two data blocks', () => {
    const cut = thrown(() => parsePlaywrightHtmlReport(text.slice(0, text.lastIndexOf(close))));
    expect(cut).toBeInstanceOf(ParseError);
    expect(cut).toMatchObject({ kind: 'container', message: 'Invalid HTML report: truncated report: the data block has no end.' });
    for (const [, otherOpen, otherClose] of WRAPPERS) {
      const twice = thrown(() => parsePlaywrightHtmlReport(`${text}\n${otherOpen}AAAA${otherClose}`));
      expect(twice).toMatchObject({ kind: 'container', message: 'Invalid HTML report: ambiguous report: more than one data block.' });
    }
  });
});

describe('fields of older reports', () => {
  /** A test as Playwright 1.40 writes it: no tags, string errors, no attempt annotations, no worker index. */
  function oldTest(): JsonRecord {
    const test = htmlTest({ testId: 'old', title: 'pays', outcome: 'unexpected', path: ['checkout'] });
    Reflect.deleteProperty(test, 'tags');
    test.results = [
      {
        duration: 90,
        startTime: '2026-01-01T00:00:00.000Z',
        retry: 0,
        steps: [],
        errors: ['\u001b[31mError: Timed out 5000ms waiting for expect(locator).toBeVisible()\u001b[39m\n\nLocator: getByText("Paid")'],
        attachments: [],
        status: 'failed',
      },
    ];
    return test;
  }

  it('reads string errors and does without tags, attempt annotations, and worker indexes', () => {
    const parts = htmlParts([{ fileName: 'pay.spec.ts', tests: [oldTest()] }]);
    const run = parsePlaywrightHtmlReport(shell(buildZip(parts.entries).bytes));
    expect(run.tests).toHaveLength(1);
    expect(run.tests[0]).toMatchObject({ title: 'pays', status: 'failed', tags: [], titlePath: ['checkout', 'pays'] });
    expect(run.tests[0]?.attempts[0]).toMatchObject({
      workerIndex: -1,
      annotations: [],
      errorMessage: 'Error: Timed out 5000ms waiting for expect(locator).toBeVisible()',
    });
    expect(run.tests[0]?.attempts[0]?.errors[0]?.message).toContain('Locator: getByText("Paid")');
  });

  it('takes the wall time from stats when the report has no duration of its own', () => {
    const parts = htmlParts([]);
    const report: JsonRecord = { ...parts.report, stats: { ...(parts.report.stats as JsonRecord), duration: 4321 } };
    Reflect.deleteProperty(report, 'duration');
    const run = parsePlaywrightHtmlReport(shell(buildZip([{ name: 'report.json', data: JSON.stringify(report) }]).bytes));
    expect(run.stats.durationMs).toBe(4321);
  });
});
