// Drag and drop: report files dropped on the drop zones are read in the
// Worker exactly like picked files. Files the Worker cannot use show an inline
// error with the path of the problem; the guard fixture fails on any dialog.
import path from 'node:path';
import { HTML_REPORTS_DIR, chooseFile, cliVerdict, dropFile, exactText, expect, openAnalyzer, readFixture, readHtmlPairFixture, test } from './support/fixtures.js';

/** An HTML report of another Playwright version: it names the data block, but not in the supported form. */
const UNSUPPORTED_HTML =
  '<!DOCTYPE html>\n<html><body><script id="playwrightReportBase64" type="application/zip">data:application/zip;base64,UEsFBgAAAAAAAAAA</script></body></html>\n';
const UNSUPPORTED_MESSAGE =
  'This Playwright HTML report format is not supported (tested with Playwright 1.65.1). Use the JSON reporter: `--reporter=json`.';

test.describe('drag and drop', { tag: '@smoke' }, () => {
  test('a report dropped on the Single run zone is analyzed', async ({ page }) => {
    await openAnalyzer(page);
    const zone = page.getByTestId('drop-single');
    await dropFile(page, zone, 'healthy.json', readFixture('healthy.json'));
    await expect(page.getByTestId('source-label')).toHaveText('Showing: healthy.json');
    await expect(page.getByTestId('verdict-badge')).toHaveText('PASS');
    await expect(zone).not.toHaveClass(/dragover/);
  });

  test('reports dropped on the baseline and PR zones are compared', async ({ page }) => {
    await openAnalyzer(page);
    await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
    await dropFile(page, page.getByTestId('drop-base'), 'compare-baseline.json', readFixture('compare-baseline.json'));
    await expect(page.getByTestId('base-label')).toHaveText('compare-baseline.json');
    await dropFile(page, page.getByTestId('drop-curr'), 'compare-pr.json', readFixture('compare-pr.json'));
    await expect(page.getByTestId('compare-source')).toHaveText('Showing: compare-baseline.json vs compare-pr.json');
    await expect(page.getByTestId('compare-badge')).toHaveText('WARN');
  });

  test('a dropped Playwright HTML report gives the CLI verdict and Markdown, without worker load', async ({ page }) => {
    const expected = cliVerdict({ report: path.join(HTML_REPORTS_DIR, 'flaky.html') });
    await openAnalyzer(page);
    await dropFile(page, page.getByTestId('drop-single'), 'flaky.html', readHtmlPairFixture('flaky.html'), 'text/html');
    await expect(page.getByTestId('source-label')).toHaveText('Showing: flaky.html');
    await expect(page.getByTestId('verdict-badge')).toHaveText(expected.verdict);
    expect(expected.verdict).toBe('FAIL');
    await expect(page.getByTestId('worker-bars')).toHaveText(
      'The HTML report does not record parallel slots, so worker load is not available. Use the JSON reporter to see it.',
    );
    await expect(page.getByTestId('worker-note')).toHaveText('Worker restarts: not recorded in HTML reports.');
    await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);
    // The worker column shows w<n> without a slot (p<n> / w<n> is JSON only).
    const cells = await page.getByTestId('diag-tbody').getByRole('cell').allTextContents();
    expect(cells.filter((cell) => /^w\d+$/.test(cell)).length).toBeGreaterThan(0);
    expect(cells.filter((cell) => /^p-?\d+ \/ w-?\d+$/.test(cell))).toEqual([]);
  });

  test('a dropped file that is not a report shows an inline error and keeps the result', async ({ page }) => {
    await openAnalyzer(page);
    await dropFile(page, page.getByTestId('drop-single'), 'notes.json', '{"stats": ');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Could not use this file.');
    await expect(alert).toContainText('The report is not valid JSON');
    await expect(page.getByTestId('source-label')).toHaveText('Showing: Flaky sample report');
  });

  test('an unsupported HTML report shows an inline error with its path and keeps the result', async ({ page }) => {
    await openAnalyzer(page);
    const alert = page.getByRole('alert');
    await dropFile(page, page.getByTestId('drop-single'), 'index.html', UNSUPPORTED_HTML, 'text/html');
    await expect(alert).toHaveText(`Could not use this file. ${UNSUPPORTED_MESSAGE} $`);
    await expect(page.getByTestId('source-label')).toHaveText('Showing: Flaky sample report');

    // A usable HTML report clears the error.
    await chooseFile(page, 'Choose report file', path.join(HTML_REPORTS_DIR, 'healthy.html'));
    await expect(page.getByTestId('source-label')).toHaveText('Showing: healthy.html');
    await expect(alert).toHaveCount(0);

    // The same file through the file chooser gives the same error.
    await chooseFile(page, 'Choose report file', { name: 'index.html', mimeType: 'text/html', buffer: Buffer.from(UNSUPPORTED_HTML) });
    await expect(alert).toHaveText(`Could not use this file. ${UNSUPPORTED_MESSAGE} $`);
    await expect(page.getByTestId('source-label')).toHaveText('Showing: healthy.html');
  });

  test('an unsupported HTML baseline shows the error in the Compare view', async ({ page }) => {
    await openAnalyzer(page);
    await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
    await chooseFile(page, 'Choose PR report', path.join(HTML_REPORTS_DIR, 'compare-pr.html'));
    await chooseFile(page, 'Choose baseline report', { name: 'index.html', mimeType: 'text/html', buffer: Buffer.from(UNSUPPORTED_HTML) });
    await expect(page.getByRole('alert')).toContainText(`${UNSUPPORTED_MESSAGE} $`);
    await expect(page.getByTestId('compare-results')).toBeHidden();
  });
});
