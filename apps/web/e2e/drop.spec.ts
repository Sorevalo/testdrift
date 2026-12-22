// Drag and drop: a file dropped anywhere on the page opens like a picked one,
// and the empty Changes and History views take the files they need. Files
// that cannot be used show an inline error; the guard fixture fails on any
// dialog.
import path from 'node:path';
import {
  HTML_REPORTS_DIR,
  SHOWCASE_DIR,
  chooseFile,
  cliVerdict,
  dragOver,
  dropFile,
  exactText,
  expect,
  openAnalyzer,
  openReport,
  readFixture,
  readHtmlPairFixture,
  reportTitle,
  showView,
  test,
} from './support/fixtures.js';

/** Names Playwright's data block, but not in a form that any release has written. */
const UNSUPPORTED_HTML = '<!DOCTYPE html>\n<html><body><object id="playwrightReportBase64">data:application/zip;base64,UEsFBgAAAAAAAAAA</object></body></html>\n';
const UNSUPPORTED_MESSAGE = /^Could not open this report\. This Playwright HTML report format is not supported .* Use the JSON reporter: `--reporter=json`\. \$$/;

test.describe('drag and drop', { tag: '@smoke' }, () => {
  test('a report dropped on the start screen, or anywhere else, is opened', async ({ page }) => {
    await openAnalyzer(page);
    await dropFile(page, page.getByText('Drop your report anywhere on this page'), 'healthy.json', readFixture('healthy.json'));
    await expect(reportTitle(page, 'healthy.json')).toBeVisible();
    await expect(page.getByTestId('verdict-badge')).toHaveText('PASS');
    // The start screen makes room; the next report can be dropped on this one.
    await expect(page.getByRole('heading', { name: 'Open a Playwright report. See what to fix.' })).toBeHidden();
    await dropFile(page, page.getByTestId('verdict-text'), 'slow.json', readFixture('slow.json'));
    await expect(reportTitle(page, 'slow.json')).toBeVisible();
    await expect(page.getByTestId('verdict-badge')).toHaveText('WARN');
  });

  test('says what will happen while a file is over the page', async ({ page }) => {
    await openAnalyzer(page);
    const hint = page.getByText('Drop to open the report');
    await expect(hint).toBeHidden();
    const zone = page.getByText('Drop your report anywhere on this page');
    const dataTransfer = await dragOver(page, zone, 'healthy.json', readFixture('healthy.json'));
    await expect(hint).toBeVisible();
    // Leaving the window takes the hint away again.
    await zone.dispatchEvent('dragleave', { dataTransfer });
    await expect(hint).toBeHidden();
  });

  test('a report dropped on the empty Changes view becomes the baseline', async ({ page }) => {
    await openAnalyzer(page);
    await dropFile(page, page.getByTestId('start'), 'compare-pr.json', readFixture('compare-pr.json'));
    await expect(reportTitle(page, 'compare-pr.json')).toBeVisible();
    await showView(page, 'Changes');
    await dropFile(page, page.getByTestId('drop-baseline'), 'compare-baseline.json', readFixture('compare-baseline.json'));
    await expect(page.getByTestId('baseline-label')).toHaveText('compared with compare-baseline.json');
    await expect(page.getByTestId('change-list')).toContainText('Slower');
    await showView(page, 'Overview');
    await expect(page.getByTestId('verdict-badge')).toHaveText('WARN');

    // And it can be taken away again.
    await page.getByRole('button', { name: 'Stop comparing with compare-baseline.json' }).click();
    await expect(page.getByTestId('baseline-label')).toHaveCount(0);
    await expect(page.getByTestId('verdict-badge')).toHaveText('PASS');
  });

  test('a report dropped while Spec Scan is open is shown', async ({ page }) => {
    await openAnalyzer(page);
    await page.getByRole('link', { name: 'Spec Scan' }).click();
    await dropFile(page, page.getByLabel('Spec source'), 'healthy.json', readFixture('healthy.json'));
    await expect(reportTitle(page, 'healthy.json')).toBeVisible();
  });

  test('a dropped Playwright HTML report gives the CLI verdict and Markdown', async ({ page }) => {
    const expected = cliVerdict({ report: path.join(HTML_REPORTS_DIR, 'flaky.html') });
    await openAnalyzer(page);
    await dropFile(page, page.getByTestId('start'), 'flaky.html', readHtmlPairFixture('flaky.html'), 'text/html');
    await expect(reportTitle(page, 'flaky.html')).toBeVisible();
    await expect(page.getByTestId('verdict-badge')).toHaveText(expected.verdict);
    expect(expected.verdict).toBe('FAIL');
    await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);
  });
});

test.describe('files that cannot be opened', { tag: '@smoke' }, () => {
  test('show an inline error and keep the report on screen', async ({ page }) => {
    await openAnalyzer(page);
    await openReport(page, path.join(HTML_REPORTS_DIR, 'healthy.html'), 'healthy.html');
    const alert = page.getByRole('alert');
    await dropFile(page, page.getByTestId('verdict-text'), 'notes.json', '{"stats": ');
    await expect(alert).toContainText('Could not open this report. The report is not valid JSON');
    await expect(reportTitle(page, 'healthy.html')).toBeVisible();

    await dropFile(page, page.getByTestId('verdict-text'), 'index.html', UNSUPPORTED_HTML, 'text/html');
    await expect(alert).toHaveText(UNSUPPORTED_MESSAGE);

    // The same file through the file chooser gives the same error, and a usable report clears it.
    await chooseFile(page, 'Open another report', { name: 'index.html', mimeType: 'text/html', buffer: Buffer.from(UNSUPPORTED_HTML) });
    await expect(alert).toHaveText(UNSUPPORTED_MESSAGE);
    await chooseFile(page, 'Open another report', path.join(HTML_REPORTS_DIR, 'flaky.html'));
    await expect(reportTitle(page, 'flaky.html')).toBeVisible();
    await expect(alert).toHaveCount(0);
  });

  test('a baseline that cannot be read leaves the Changes view as it was', async ({ page }) => {
    await openAnalyzer(page);
    await openReport(page, path.join(HTML_REPORTS_DIR, 'compare-pr.html'), 'compare-pr.html');
    await showView(page, 'Changes');
    await chooseFile(page, 'Choose the other report', { name: 'index.html', mimeType: 'text/html', buffer: Buffer.from(UNSUPPORTED_HTML) });
    await expect(page.getByRole('alert')).toHaveText(UNSUPPORTED_MESSAGE);
    await expect(page.getByTestId('drop-baseline')).toBeVisible();
  });

  test('a history file is not a report, and the message says where it goes', async ({ page }) => {
    await openAnalyzer(page);
    await chooseFile(page, 'Choose files', path.join(SHOWCASE_DIR, 'history.json'));
    await expect(page.getByRole('alert')).toHaveText('Could not open this report. This is a history file. Open a report first, then add the file in the History view.');
  });
});
