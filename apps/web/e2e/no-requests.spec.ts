// The promise of the site: what you open stays in your browser. Once the page
// has loaded, these tests switch the network off, use everything, and then
// expect that nothing was even asked for. The examples have to keep the
// promise too: whoever watches the network tab cannot tell an example that
// loads a picture from a report that is sent somewhere.
import path from 'node:path';
import type { Page } from '@playwright/test';
import { SHOWCASE_DIR, VIEWS, chooseBaseline, chooseFile, expect, expectScreenshot, openAnalyzer, reportFolder, reportTitle, showView, test, useTheme, type Guard } from './support/fixtures.js';

/** Loads the page and switches the network off; returns what the page has asked for since then. */
async function loadThenDisconnect(page: Page, guard: Guard): Promise<() => string[]> {
  await openAnalyzer(page);
  const loaded = guard.requests.length;
  await page.context().setOffline(true);
  return () => guard.requests.slice(loaded).filter((url) => !url.startsWith('blob:'));
}

/** Opens every failed test of the showcase, one after the other, and looks at its screenshot. */
async function lookAtEveryFailure(page: Page): Promise<void> {
  await page.keyboard.press('f');
  await expect(page.getByRole('button', { name: 'Failed: 14' })).toHaveAttribute('aria-pressed', 'true');
  for (let number = 1; number <= 14; number += 1) {
    await page.keyboard.press('j');
    await expect(page.getByTestId('test-detail')).toContainText(`${String(number)} of 14`);
    await expectScreenshot(page);
  }
}

test.describe('without a network', { tag: '@smoke' }, () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('a report of your own works in full, and nothing is asked for', async ({ page, guard }, testInfo) => {
    const asked = await loadThenDisconnect(page, guard);

    await test.step('open a folder and look at every failure', async () => {
      await chooseFile(page, 'Choose a folder', reportFolder(testInfo.outputDir));
      await expect(reportTitle(page, 'playwright-report')).toBeVisible();
      for (const view of VIEWS) await showView(page, view);
      await lookAtEveryFailure(page);
      await page.getByRole('button', { name: 'Enlarge screenshot' }).click();
      await page.keyboard.press('Escape');
    });

    await test.step('copy', async () => {
      const clipboard = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());
      await page.getByRole('button', { name: 'Re-run command' }).click();
      await expect.poll(clipboard).toContain('npx playwright test');
      await page.getByRole('button', { name: 'Bug report' }).click();
      await expect.poll(clipboard).toContain('Error');
      await page.getByRole('button', { name: 'AI prompt' }).click();
      await expect.poll(clipboard).toContain('Playwright');
    });

    await test.step('compare, add a history, and change the policy', async () => {
      await chooseBaseline(page, path.join(SHOWCASE_DIR, 'baseline.html'), 'baseline.html');
      await showView(page, 'History');
      await chooseFile(page, 'Choose earlier reports', path.join(SHOWCASE_DIR, 'history.json'));
      await expect(page.getByTestId('trend-list')).toContainText('cart.spec.ts');
      await page.getByTestId('open-policy').click();
      await page.getByLabel('Failed tests >').fill('20');
      await expect(page.getByTestId('open-policy')).toHaveText('Edited policy');
      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export' }).click();
      expect((await downloading).url()).toMatch(/^blob:/);
      await page.keyboard.press('Escape');
    });

    await test.step('scan a spec, in both themes', async () => {
      await page.getByRole('link', { name: 'Spec Scan' }).click();
      await page.getByLabel('Spec source').fill("test('a', async ({ page }) => { await page.waitForTimeout(1); });");
      await page.getByRole('button', { name: 'Scan spec', exact: true }).click();
      await expect(page.getByTestId('spec-summary')).toHaveText('1 finding');
      await useTheme(page, 'Day');
    });

    expect(asked()).toEqual([]);
  });

  test('every example works in full, and nothing is asked for', async ({ page, guard }) => {
    const asked = await loadThenDisconnect(page, guard);
    await lookAtEveryFailure(page);

    for (const example of ['All passed', 'Slow pages', 'Nothing ran', 'Broken run']) {
      await test.step(example, async () => {
        const button = page.getByRole('button', { name: example });
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        for (const view of VIEWS) await showView(page, view);
      });
    }

    await page.getByRole('link', { name: 'Spec Scan' }).click();
    await page.getByRole('button', { name: 'Load problematic spec' }).click();
    await expect(page.getByTestId('spec-summary')).toHaveText('7 findings');

    expect(asked()).toEqual([]);
  });
});
