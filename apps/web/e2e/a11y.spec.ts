// Accessibility gate (AGENTS.md §8): axe-core reports no serious or critical
// violation on any view, in Night and in Day.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { HTML_REPORTS_DIR, chooseFile, expect, openAnalyzer, test } from './support/fixtures.js';

const THEMES = ['Night', 'Day'] as const;

async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => `${violation.id} (${String(violation.impact)}): ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
}

async function useTheme(page: Page, theme: (typeof THEMES)[number]): Promise<void> {
  const themeSwitch = page.getByRole('switch', { name: 'Night theme' });
  const night = (await themeSwitch.getAttribute('aria-checked')) === 'true';
  if (night !== (theme === 'Night')) await themeSwitch.click();
  await expect(themeSwitch).toHaveAttribute('aria-checked', String(theme === 'Night'));
}

for (const theme of THEMES) {
  test.describe(`axe in ${theme}`, { tag: '@a11y' }, () => {
    test('Single run with results and the policy editor', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      expect(await seriousViolations(page)).toEqual([]);
    });

    test('Single run with an HTML report, whose worker card holds a note', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      await chooseFile(page, 'Choose report file', path.join(HTML_REPORTS_DIR, 'flaky.html'));
      await expect(page.getByTestId('source-label')).toHaveText('Showing: flaky.html');
      await expect(page.getByTestId('worker-bars')).toContainText('The HTML report does not record parallel slots');
      expect(await seriousViolations(page)).toEqual([]);
    });

    test('policy editor with an invalid value', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      await page.getByLabel('Retried share > (%)').fill('150');
      await expect(page.getByRole('alert')).toContainText('$.warnOn.retriedShare');
      expect(await seriousViolations(page)).toEqual([]);
    });

    test('Compare runs with the sample pair', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
      await page.getByRole('button', { name: 'Load sample pair' }).click();
      await expect(page.getByTestId('compare-badge')).toHaveText('WARN');
      expect(await seriousViolations(page)).toEqual([]);
    });

    test('Spec Scan with findings', async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      await page.getByRole('tab', { name: 'Spec Scan (Lite)' }).click();
      await page.getByRole('button', { name: 'Load problematic spec' }).click();
      await expect(page.getByTestId('spec-summary')).toHaveText('7 findings');
      expect(await seriousViolations(page)).toEqual([]);
    });

    for (const address of ['/terms', '/privacy', '/404']) {
      test(address, async ({ page }) => {
        await page.goto(address);
        await useTheme(page, theme);
        expect(await seriousViolations(page)).toEqual([]);
      });
    }
  });
}
