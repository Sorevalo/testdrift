// Page shell: the introduction, theme, security headers, the no-network
// guarantee, and the static pages (Terms, Privacy, 404).
import path from 'node:path';
import type { Page } from '@playwright/test';
import { REPORTS_DIR, expect, openAnalyzer, openReport, test } from './support/fixtures.js';

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src blob:; worker-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests";

const NIGHT = { theme: 'dark', background: 'rgb(11, 14, 27)' };
const DAY = { theme: 'light', background: 'rgb(247, 245, 240)' };

async function themeOf(page: Page): Promise<{ theme: string | undefined; background: string }> {
  return page.evaluate(() => ({ theme: document.documentElement.dataset.theme, background: getComputedStyle(document.body).backgroundColor }));
}

/** Tries a connection from the given context and reports whether the CSP blocked it. */
const TRY_CONNECT = async (): Promise<string> => {
  try {
    await fetch('/favicon.svg');
    return 'connected';
  } catch {
    return 'blocked';
  }
};

test.describe('introduction', { tag: '@smoke' }, () => {
  test('says what TestDrift is, under the only main heading', async ({ page }) => {
    // Fails when two main headings are visible, for example the one of an example report.
    const mainHeading = page.getByRole('heading', { level: 1 });
    await openAnalyzer(page);
    await expect(mainHeading).toHaveText('Open a Playwright report. See what to fix.');
    const introduction = page.getByText('TestDrift is a report viewer for Playwright tests.');
    await expect(introduction).toContainText('a PASS / WARN / FAIL verdict with the rules behind it');
    await expect(introduction).toContainText('Nothing is uploaded');

    // A report of your own takes its place, and the logo leads back.
    await openReport(page, path.join(REPORTS_DIR, 'healthy.json'), 'healthy.json');
    await expect(mainHeading).toHaveText('healthy.json');
    await expect(introduction).toBeHidden();
    await page.getByRole('link', { name: 'Spec Scan' }).click();
    await expect(mainHeading).toHaveText('Spec Scan (Lite)');
    await page.getByRole('link', { name: 'TestDrift', exact: true }).click();
    await expect(mainHeading).toHaveText('Open a Playwright report. See what to fix.');
    await expect(introduction).toBeVisible();
  });
});

test.describe('theme', { tag: '@smoke' }, () => {
  // The system prefers light; the page must still open in Night.
  test.use({ colorScheme: 'light' });

  test('opens in Night, the switch flips to Day, and a reload returns to Night', async ({ page }) => {
    await page.goto('/');
    const themeSwitch = page.getByRole('switch', { name: 'Night theme' });
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'true');
    expect(await themeOf(page)).toEqual(NIGHT);

    await themeSwitch.click();
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'false');
    expect(await themeOf(page)).toEqual(DAY);

    await page.reload();
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'true');
    expect(await themeOf(page)).toEqual(NIGHT);
  });

  test('the static pages share the Night default and the switch', async ({ page }) => {
    await page.goto('/terms');
    const themeSwitch = page.getByRole('switch', { name: 'Night theme' });
    expect(await themeOf(page)).toEqual(NIGHT);
    await themeSwitch.click();
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'false');
    expect(await themeOf(page)).toEqual(DAY);
  });
});

test.describe('security', { tag: '@security' }, () => {
  test('every page and asset is served with the headers from _headers', async ({ request }) => {
    const html = await request.get('/');
    expect(html.headers()['content-security-policy']).toBe(CSP);
    expect(html.headers()['x-content-type-options']).toBe('nosniff');
    expect(html.headers()['cross-origin-opener-policy']).toBe('same-origin');
    expect(html.headers()['strict-transport-security']).toBe('max-age=31536000');

    const script = /src="(\/assets\/index-[^"]+\.js)"/.exec(await html.text())?.[1] ?? 'no-script-found';
    const asset = await request.get(script);
    expect(asset.status()).toBe(200);
    expect(asset.headers()['content-security-policy']).toBe(CSP);
    expect(asset.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  test('neither the page nor its Worker can open a network connection', async ({ page, guard }) => {
    await openAnalyzer(page);
    const [worker] = page.workers();
    expect(worker, 'the analyzer Worker is running').toBeDefined();

    expect(await page.evaluate(TRY_CONNECT)).toBe('blocked');
    expect(await worker?.evaluate(TRY_CONNECT)).toBe('blocked');

    // Both attempts were refused by connect-src and reported as violations;
    // nothing else went wrong.
    const problems = guard.drain();
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.filter((problem) => !/connect-src|Refused to connect/.test(problem))).toEqual([]);
  });
});

test.describe('static pages', { tag: '@smoke' }, () => {
  for (const [path, heading] of [
    ['/terms', 'Terms'],
    ['/privacy', 'Privacy'],
  ] as const) {
    test(`${path} names the operator and the contact`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      const main = page.getByRole('main');
      await expect(main).toContainText('Milan Ivanović');
      await expect(main).toContainText('Niš, Republic of Serbia');
      await expect(main).toContainText('support@sorevalo.com');
      await expect(main).not.toContainText('[FILL IN');
    });
  }

  test('the privacy page explains that reports never leave the browser', async ({ page }) => {
    await page.goto('/privacy');
    const main = page.getByRole('main');
    await expect(main).toContainText('The page cannot make network requests');
    await expect(main).toContainText('We collect no data through the analyzer.');
  });

  test('a .html address redirects to the clean URL', async ({ page }) => {
    await page.goto('/privacy.html');
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible();
  });

  test('an unknown address shows the 404 page, which leads back to the analyzer', async ({ page, guard }) => {
    const response = await page.goto('/no/such/page');
    expect(response?.status()).toBe(404);
    // Chromium logs the 404 status of the document itself; nothing else may go wrong.
    expect(guard.drain()).toEqual(['console error: Failed to load resource: the server responded with a status of 404 (Not Found)']);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await page.getByRole('link', { name: 'Back to the analyzer' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Open a Playwright report. See what to fix.' })).toBeVisible();
  });
});
