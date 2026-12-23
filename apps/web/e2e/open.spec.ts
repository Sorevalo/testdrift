// Everything a QA engineer has at hand: the report folder, the ZIP file of a
// CI artifact, several runs at once, and a history file. Screenshots are shown
// from memory, under the production Content-Security-Policy.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { zipOf } from '../test/zip.js';
import { SHOWCASE_DIR, chooseFile, expect, expectScreenshot, openAnalyzer, openReport, readFixture, reportFolder, reportTitle, showView, test } from './support/fixtures.js';

async function openFirstFailure(page: Page): Promise<void> {
  await showView(page, 'Tests');
  await page.getByRole('button', { name: 'Open the first failure' }).click();
}

test.describe('opening reports', { tag: '@smoke' }, () => {
  test('a playwright-report folder, with its screenshots', async ({ page }, testInfo) => {
    await openAnalyzer(page);
    await chooseFile(page, 'Choose a folder', reportFolder(testInfo.outputDir));
    await expect(reportTitle(page, 'playwright-report')).toBeVisible();
    await openFirstFailure(page);
    await expectScreenshot(page);

    await test.step('the screenshot opens large and closes with Escape', async () => {
      await page.getByRole('button', { name: 'Enlarge screenshot' }).click();
      const dialog = page.getByRole('dialog', { name: 'screenshot' });
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    });
  });

  test('the ZIP file of a CI artifact', async ({ page }, testInfo) => {
    const data = path.join(SHOWCASE_DIR, 'data');
    const zip = testInfo.outputPath('playwright-report.zip');
    writeFileSync(
      zip,
      zipOf([
        { path: 'index.html', content: readFileSync(path.join(SHOWCASE_DIR, 'index.html')), streamed: true },
        ...readdirSync(data).map((name) => ({ path: `data/${name}`, content: readFileSync(path.join(data, name)), streamed: true })),
      ]),
    );
    await openAnalyzer(page);
    await openReport(page, zip, 'playwright-report.zip');
    await openFirstFailure(page);
    await expectScreenshot(page);
    await expect(page.getByTestId('test-detail')).not.toContainText('open the whole playwright-report folder');
  });

  test('index.html alone says how to see the screenshots', async ({ page }) => {
    await openAnalyzer(page);
    await openReport(page, path.join(SHOWCASE_DIR, 'index.html'), 'index.html');
    await openFirstFailure(page);
    await expect(page.getByTestId('test-detail')).toContainText('screenshot: open the whole playwright-report folder, not only index.html, to see it.');
  });

  test('two runs at once: the newer one is open and compared with the older one', async ({ page }) => {
    await openAnalyzer(page);
    await openReport(page, [path.join(SHOWCASE_DIR, 'index.html'), path.join(SHOWCASE_DIR, 'baseline.html')], 'index.html');
    await expect(page.getByTestId('baseline-label')).toHaveText('compared with baseline.html');
    await expect(page.getByTestId('report-notes')).toHaveText('The newest of 2 runs is open, compared with the one before it.');
    await expect(page.getByRole('tab', { name: 'History 2' })).toBeVisible();
    await showView(page, 'Changes');
    await expect(page.getByTestId('change-list')).toContainText('New failure');
  });

  test('three shards at once, one of them without tests, are one run', async ({ page }, testInfo) => {
    // Without a number, like the HTML reports of shards.
    const whole = JSON.parse(readFixture('healthy.json')) as { suites: unknown[] };
    const shards = [whole.suites.slice(0, 2), [], whole.suites.slice(2)].map((suites, index) => {
      const file = testInfo.outputPath(`shard-${String(index + 1)}.json`);
      writeFileSync(file, JSON.stringify({ ...whole, suites }));
      return file;
    });
    await openAnalyzer(page);
    await openReport(page, shards, 'shard-1.json and 2 more reports');
    await expect(page.getByTestId('report-notes')).toHaveText('3 reports without a common test are shown as one run. shard-2.json has no tests.');
    await expect(page.getByTestId('verdict-badge')).toHaveText('PASS');
    await expect(page.getByRole('tab', { name: 'Tests 25' })).toBeVisible();
  });

  test('a history file shows which tests drift', async ({ page }) => {
    await openAnalyzer(page);
    await openReport(page, path.join(SHOWCASE_DIR, 'index.html'), 'index.html');
    await showView(page, 'History');
    await chooseFile(page, 'Choose earlier reports', path.join(SHOWCASE_DIR, 'history.json'));
    await expect(page.getByRole('tab', { name: 'History 9' })).toHaveAttribute('aria-selected', 'true');
    const discount = page.getByTestId('trend-list').getByRole('button', { name: /applies a discount code to the total.*chromium/ });
    await expect(discount).toContainText('unstable in 56% of runs');
    await discount.click();
    await expect(page.getByTestId('test-detail')).toContainText('cart › applies a discount code to the total');
  });

  test('something else than a report says what to open', async ({ page }) => {
    await openAnalyzer(page);
    await chooseFile(page, 'Choose files', [path.join(SHOWCASE_DIR, '..', 'README.md'), path.join(SHOWCASE_DIR, '..', '..', 'package.json')]);
    await expect(page.getByRole('alert')).toHaveText(
      'Could not open this report. There is no Playwright report in these files. Open the playwright-report folder, its index.html, a JSON report (--reporter=json), or the ZIP file from your CI.',
    );
  });
});
