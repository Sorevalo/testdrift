// Drag and drop: report files dropped on the drop zones are read in the
// Worker exactly like picked files.
import { dropFile, expect, openAnalyzer, readFixture, test } from './support/fixtures.js';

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

  test('a dropped file that is not a report shows an inline error and keeps the result', async ({ page }) => {
    await openAnalyzer(page);
    await dropFile(page, page.getByTestId('drop-single'), 'notes.json', '{"stats": ');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Could not use this file.');
    await expect(alert).toContainText('The report is not valid JSON');
    await expect(page.getByTestId('source-label')).toHaveText('Showing: Flaky sample report');
  });
});
