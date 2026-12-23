// Accessibility gate (AGENTS.md §8): axe-core reports no serious or critical
// violation on any view, in Night and in Day.
import path from 'node:path';
import { HTML_REPORTS_DIR, STATIC_PAGES, THEMES, expect, openAnalyzer, openReport, seriousViolations, showView, test, useTheme } from './support/fixtures.js';

for (const theme of THEMES) {
  test.describe(`axe in ${theme}`, { tag: '@a11y' }, () => {
    for (const view of ['Overview', 'Tests', 'Timeline', 'Changes', 'History'] as const) {
      test(`the example's ${view} view`, async ({ page }) => {
        await openAnalyzer(page);
        await useTheme(page, theme);
        await showView(page, view);
        expect(await seriousViolations(page)).toEqual([]);
      });
    }

    test('an open test with its error, code, screenshot, and steps', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      await page.keyboard.press('j');
      await expect(page.getByTestId('test-detail').getByRole('heading', { level: 2 })).toBeVisible();
      await page.getByText('Full message').click();
      expect(await seriousViolations(page)).toEqual([]);
    });

    test('empty Timeline, Changes, and History views', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      await openReport(page, path.join(HTML_REPORTS_DIR, 'flaky.html'), 'flaky.html');
      const violations: string[] = [];
      for (const view of ['Timeline', 'Changes', 'History'] as const) {
        await showView(page, view);
        violations.push(...(await seriousViolations(page)).map((violation) => `${view}: ${violation}`));
      }
      expect(violations).toEqual([]);
    });

    test('the policy with an invalid value', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      await page.getByRole('button', { name: 'Default policy' }).click();
      await page.getByLabel('Retried share > (%)').fill('150');
      await expect(page.getByRole('alert')).toContainText('$.warnOn.retriedShare');
      expect(await seriousViolations(page)).toEqual([]);
    });

    test('Spec Scan with findings', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      await page.getByRole('link', { name: 'Spec Scan' }).click();
      await page.getByRole('button', { name: 'Load problematic spec' }).click();
      await expect(page.getByTestId('spec-summary')).toHaveText('7 findings');
      expect(await seriousViolations(page)).toEqual([]);
    });

    for (const address of [...STATIC_PAGES, '/404']) {
      test(address, async ({ page }) => {
        await page.goto(address);
        await useTheme(page, theme);
        const violations = await seriousViolations(page);
        // On a phone, long commands and tables scroll inside the page.
        await page.setViewportSize({ width: 390, height: 844 });
        violations.push(...(await seriousViolations(page)).map((violation) => `390 px: ${violation}`));
        expect(violations).toEqual([]);
      });
    }
  });
}
