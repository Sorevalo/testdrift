// Everything a QA engineer has at hand: the report folder, the ZIP file of a
// CI artifact, several runs at once, and a history file. Screenshots are shown
// from memory, under the production Content-Security-Policy.
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { zipOf } from '../test/zip.js';
import { SHOWCASE_DIR, chooseFile, expect, openAnalyzer, openReport, reportTitle, showView, test } from './support/fixtures.js';

/** The showcase as Playwright leaves it on disk. */
function reportFolder(parent: string, name = 'playwright-report'): string {
  const folder = path.join(parent, name);
  mkdirSync(folder, { recursive: true });
  cpSync(path.join(SHOWCASE_DIR, 'index.html'), path.join(folder, 'index.html'));
  cpSync(path.join(SHOWCASE_DIR, 'data'), path.join(folder, 'data'), { recursive: true });
  return folder;
}

/** The screenshot of the first failure, scrolled into view. */
async function firstScreenshot(page: Page): Promise<Locator> {
  await showView(page, 'Tests');
  await page.getByRole('button', { name: 'Open the first failure' }).click();
  const image = page.getByTestId('test-detail').getByRole('img', { name: 'screenshot' });
  await image.scrollIntoViewIfNeeded();
  return image;
}

/** Zero until the picture is really decoded, whatever its address says. */
function pictureWidth(image: Locator): Promise<number> {
  return image.evaluate((element: HTMLImageElement) => element.naturalWidth);
}

test.describe('opening reports', { tag: '@smoke' }, () => {
  test('a playwright-report folder, with its screenshots', async ({ page }, testInfo) => {
    await openAnalyzer(page);
    await chooseFile(page, 'Choose a folder', reportFolder(testInfo.outputDir));
    await expect(reportTitle(page, 'playwright-report')).toBeVisible();
    const image = await firstScreenshot(page);
    await expect(image).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => pictureWidth(image)).toBeGreaterThan(0);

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
    const image = await firstScreenshot(page);
    await expect.poll(() => pictureWidth(image)).toBeGreaterThan(0);
  });

  test('index.html alone says how to see the screenshots', async ({ page }) => {
    await openAnalyzer(page);
    await openReport(page, path.join(SHOWCASE_DIR, 'index.html'), 'index.html');
    await showView(page, 'Tests');
    await page.getByRole('button', { name: 'Open the first failure' }).click();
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
