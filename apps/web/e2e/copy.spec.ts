// "Copy PR Markdown" puts exactly the CLI's Markdown on the clipboard.
import path from 'node:path';
import { REPORTS_DIR, cliVerdict, expect, openAnalyzer, test } from './support/fixtures.js';

test.describe('Copy PR Markdown', { tag: '@smoke' }, () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('copies the single-run summary, byte for byte as testdrift check prints it', async ({ page }) => {
    // The page opens on the Flaky sample, which is fixtures/reports/flaky.json.
    const expected = cliVerdict({ report: path.join(REPORTS_DIR, 'flaky.json') }).markdown;
    await openAnalyzer(page);
    await page.getByRole('button', { name: 'Copy PR Markdown' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  });

  test('copies the compare summary, byte for byte as testdrift check --baseline prints it', async ({ page }) => {
    const expected = cliVerdict({
      report: path.join(REPORTS_DIR, 'compare-pr.json'),
      baseline: path.join(REPORTS_DIR, 'compare-baseline.json'),
    }).markdown;
    await openAnalyzer(page);
    await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
    await page.getByRole('button', { name: 'Load sample pair' }).click();
    await expect(page.getByTestId('compare-badge')).toHaveText('WARN');
    await page.getByRole('button', { name: 'Copy PR Markdown' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  });
});
