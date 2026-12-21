// Format detection (PLAN §4.1): the first significant character decides, so no
// JSON report is ever scanned or classified as HTML.
import { describe, expect, it } from 'vitest';
import { ParseError, analyzeReports, detectReportFormat, parsePlaywrightReport, parseReport } from '../src/index.js';
import { report, spec, thrown } from './helpers.js';
import { MARKER, SHELL_HEAD, htmlReport, htmlTest } from './html-helpers.js';

const JSON_REPORT = JSON.stringify(report([spec({ title: 'plain' })]));

describe('detectReportFormat', () => {
  it.each([
    ['a JSON object', JSON_REPORT],
    ['JSON with a byte order mark', `\uFEFF${JSON_REPORT}`],
    ['JSON with leading whitespace', ` \t\r\n${JSON_REPORT}`],
    ['an empty string', ''],
    ['whitespace only', '  \n'],
  ])('%s is JSON', (_name, text) => {
    expect(detectReportFormat(text)).toBe('json');
  });

  it('keeps a JSON report JSON when its titles, annotations, and errors contain the HTML marker', () => {
    const mention = `${MARKER} playwrightReportBase64 </template>`;
    const text = JSON.stringify(
      report([
        spec({
          title: mention,
          annotations: [{ type: 'issue', description: mention }],
          status: 'unexpected',
          results: [{ status: 'failed', error: { message: mention } }],
        }),
      ]),
    );
    expect(detectReportFormat(text)).toBe('json');
    const analysis = analyzeReports({ reportText: text });
    expect(analysis.current.run.format).toBe('json');
    expect(analysis.current.run.tests[0]?.title).toBe(mention);
    expect(analysis.current.metrics.workerRestarts).toBe(0);
  });

  it('detects an HTML report that starts with two newlines, as Playwright writes it', () => {
    const text = htmlReport([{ fileName: 'a.spec.ts', tests: [htmlTest()] }]);
    expect(text.startsWith('\n\n<!DOCTYPE html>')).toBe(true);
    expect(detectReportFormat(text)).toBe('html');
    expect(detectReportFormat(`\uFEFF${text}`)).toBe('html');
  });

  it('rejects a <-document that names the data block only in another form', () => {
    const legacy = `${SHELL_HEAD}<script>window.playwrightReportBase64 = "UEsDBA==";</script>`;
    const error = thrown(() => detectReportFormat(legacy));
    expect(error).toBeInstanceOf(ParseError);
    expect(error).toMatchObject({
      kind: 'container',
      path: '$',
      entry: undefined,
      message: 'This Playwright HTML report format is not supported (tested with Playwright 1.65.1). Use the JSON reporter: `--reporter=json`.',
    });
    expect(thrown(() => parseReport(legacy))).toMatchObject({ kind: 'container' });
  });

  it('leaves a plain HTML page to the JSON parser, with the same error as before', () => {
    const page = '<!DOCTYPE html><html><body>Not a report</body></html>';
    expect(detectReportFormat(page)).toBe('json');
    const viaDetection = thrown(() => analyzeReports({ reportText: page }));
    const direct = thrown(() => parsePlaywrightReport(page));
    expect(viaDetection).toBeInstanceOf(ParseError);
    expect(viaDetection).toEqual(direct);
    expect((viaDetection as ParseError).message).toBe((direct as ParseError).message);
    expect(viaDetection).toMatchObject({ kind: 'syntax', position: 0 });
  });

  it('leaves an empty string to the JSON parser', () => {
    expect(thrown(() => parseReport(''))).toMatchObject({ kind: 'syntax', path: '$' });
  });

  it('rejects an HTML report with the marker twice', () => {
    const text = htmlReport([{ fileName: 'a.spec.ts', tests: [htmlTest()] }]);
    const twice = `${text}\n${text.slice(text.indexOf(MARKER))}`;
    expect(detectReportFormat(twice)).toBe('html');
    expect(thrown(() => parseReport(twice))).toMatchObject({
      kind: 'container',
      message: 'Invalid HTML report: ambiguous report: more than one data block.',
    });
  });
});
