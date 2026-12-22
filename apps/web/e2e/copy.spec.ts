// "Copy PR summary" puts exactly the CLI's Markdown on the clipboard.
import path from 'node:path';
import { REPORTS_DIR, chooseBaseline, cliVerdict, expect, openAnalyzer, openReport, test } from './support/fixtures.js';

test.describe('Copy PR summary', { tag: '@smoke' }, () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('copies the summary byte for byte as testdrift check prints it, with and without a baseline', async ({ page }) => {
    const [report, baseline] = [path.join(REPORTS_DIR, 'compare-pr.json'), path.join(REPORTS_DIR, 'compare-baseline.json')];
    const copy = page.getByTestId('copy-summary');
    await openAnalyzer(page);
    await openReport(page, report, 'compare-pr.json');
    await copy.click();
    await expect(copy).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(cliVerdict({ report }).markdown);

    await chooseBaseline(page, baseline, 'compare-baseline.json');
    await expect(page.getByTestId('verdict-badge')).toHaveText('WARN');
    await copy.click();
    await expect(copy).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(cliVerdict({ report, baseline }).markdown);
  });
});
