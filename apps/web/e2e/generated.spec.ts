// The page that `testdrift report` writes, opened from disk the way people
// open it: no server, no network, screenshots from the folder next to it. It
// lives here because it shares the viewer and the guard with the web app.
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { REPO_ROOT, SHOWCASE_DIR, THEMES, expect, hasNoHorizontalOverflow, readFixture, reportTitle, runCli, seriousViolations, showView, test, useTheme } from './support/fixtures.js';

/** Runs `testdrift report` and returns the address of the page. */
function generate(outDir: string, report: string, ...args: string[]): string {
  const result = runCli(['report', report, '--out', outDir, ...args]);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return pathToFileURL(path.join(outDir, 'index.html')).href;
}

function generateShowcase(outDir: string, ...args: string[]): string {
  const history = path.join(outDir, '..', 'history.json');
  cpSync(path.join(SHOWCASE_DIR, 'history.json'), history);
  return generate(outDir, SHOWCASE_DIR, '--baseline', path.join(SHOWCASE_DIR, 'baseline.html'), '--history', history, '--title', 'Demo shop', ...args);
}

async function firstImageWidth(page: Page): Promise<number> {
  await page.keyboard.press('j');
  const image = page.getByTestId('test-detail').getByRole('img', { name: 'screenshot' });
  await image.scrollIntoViewIfNeeded();
  await expect(image).toBeVisible();
  return image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    return element.naturalWidth;
  });
}

test.describe('the generated report', { tag: '@report' }, () => {
  test('opens from disk with every view and its screenshots', async ({ page }, testInfo) => {
    await page.goto(generateShowcase(testInfo.outputPath('report')));
    await expect(page).toHaveTitle('FAIL · Demo shop');
    await expect(reportTitle(page, 'Demo shop')).toBeVisible();
    await expect(page.getByTestId('verdict-badge')).toHaveText('FAIL');
    await expect(page.getByTestId('verdict-text')).toContainText('14 of 46 tests failed, and they come down to 7 problems.');
    expect(await firstImageWidth(page)).toBeGreaterThan(0);
    for (const view of ['Timeline', 'Changes', 'History'] as const) {
      await showView(page, view);
      await expect(page.getByRole('tabpanel', { name: view })).toBeVisible();
    }
    // An address works from disk as well.
    await page.reload();
    await expect(page.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');
  });

  test('--single-file needs nothing next to it', async ({ page }, testInfo) => {
    generateShowcase(testInfo.outputPath('report'), '--single-file');
    const alone = testInfo.outputPath('elsewhere.html');
    cpSync(testInfo.outputPath('report', 'index.html'), alone);
    await page.goto(pathToFileURL(alone).href);
    await expect(page.getByTestId('verdict-badge')).toHaveText('FAIL');
    expect(await firstImageWidth(page)).toBeGreaterThan(0);
  });

  test('cannot connect anywhere, and shows what a report contains as text', async ({ page, guard }, testInfo) => {
    const payload = `</script><script>document.title='xss'</script><img src=x onerror="document.title='xss'">`;
    const report = JSON.parse(readFixture('flaky.json')) as { suites: { specs: { title: string }[]; suites?: { specs: { title: string }[] }[] }[] };
    for (const spec of report.suites.flatMap((suite) => [...suite.specs, ...(suite.suites ?? []).flatMap((child) => child.specs)])) spec.title = `${payload} ${spec.title}`;
    const file = testInfo.outputPath('hostile.json');
    writeFileSync(file, JSON.stringify(report));
    await page.goto(generate(testInfo.outputPath('report'), file, '--title', payload));
    await expect(reportTitle(page, payload)).toBeVisible();
    await showView(page, 'Tests');
    await expect(page.getByTestId('test-list')).toContainText(payload);
    await expect(page).toHaveTitle(`FAIL · ${payload}`);
    await expect(page.getByRole('img', { name: 'x', exact: true })).toHaveCount(0);

    const blocked = await page.evaluate(async () => {
      try {
        await fetch('https://example.invalid/');
        return false;
      } catch {
        return true;
      }
    });
    expect(blocked).toBe(true);
    expect(guard.drain().filter((problem) => !/connect-src|default-src|Refused to connect|Fetch API cannot load/.test(problem))).toEqual([]);
  });

  for (const theme of THEMES) {
    test(`axe in ${theme}`, async ({ page }, testInfo) => {
      await page.goto(generateShowcase(testInfo.outputPath('report'), '--theme', theme === 'Night' ? 'dark' : 'light'));
      await expect(page.getByRole('switch', { name: 'Night theme' })).toHaveAttribute('aria-checked', String(theme === 'Night'));
      await useTheme(page, theme);
      const violations: string[] = [];
      for (const view of ['Overview', 'Timeline', 'Changes', 'History', 'Tests'] as const) {
        await showView(page, view);
        violations.push(...(await seriousViolations(page)).map((violation) => `${view}: ${violation}`));
      }
      await page.keyboard.press('j');
      await expect(page.getByTestId('test-detail').getByRole('heading', { level: 2 })).toBeVisible();
      violations.push(...(await seriousViolations(page)));
      expect(violations).toEqual([]);
    });
  }

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('every view fits', async ({ page }, testInfo) => {
      await page.goto(generateShowcase(testInfo.outputPath('report')));
      const fits: Record<string, boolean> = {};
      for (const view of ['Overview', 'Tests', 'Timeline', 'Changes', 'History'] as const) {
        await showView(page, view);
        await expect(page.getByRole('tabpanel', { name: view })).toBeVisible();
        fits[view] = await hasNoHorizontalOverflow(page);
      }
      expect(fits).toEqual({ Overview: true, Tests: true, Timeline: true, Changes: true, History: true });
    });
  });

  test('20,000 tests stay searchable', async ({ page }, testInfo) => {
    test.slow();
    const file = testInfo.outputPath('large.json');
    execFileSync(process.execPath, [path.join('scripts', 'gen-large-report.mjs'), '--out', file], { cwd: REPO_ROOT });
    const address = generate(testInfo.outputPath('report'), file);
    testInfo.annotations.push({ type: 'page size (bytes)', description: String(readFileSync(testInfo.outputPath('report', 'index.html')).byteLength) });
    await page.goto(`${address}#/tests?q=is%3Aretried`);
    await expect(page.getByText(/^\d+ of 20000 tests$/)).toBeVisible();
    await page.keyboard.press('j');
    await expect(page.getByTestId('test-detail').getByRole('heading', { level: 2 })).toBeVisible();
  });
});
