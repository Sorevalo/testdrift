// The guides and /reporter: the header leads to them, they lead to the
// analyzer, and they keep the promise of the site that nothing is requested
// once a page has loaded.
import { GUIDES, STATIC_PAGES, expect, test, useTheme } from './support/fixtures.js';

const ARTICLES = [...GUIDES, '/reporter'];

test.describe('guides', { tag: '@smoke' }, () => {
  test('the header leads to the list, and the list to every guide', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Guides', exact: true }).click();
    await expect(page).toHaveURL('/guides');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guides');
    const addresses = await page.getByRole('main').getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
    expect(addresses.toSorted()).toEqual(ARTICLES.toSorted());
  });

  test('a guide leads to the analyzer', async ({ page }) => {
    await page.goto('/guides/open-playwright-report');
    await page.getByRole('link', { name: 'Open a report' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Open a Playwright report. See what to fix.');
  });

  test('a slash at the end leads to the page', async ({ page }) => {
    await page.goto('/guides/');
    await expect(page).toHaveURL('/guides');
  });

  for (const address of ARTICLES) {
    test(`${address} loads its pictures with the page, and then asks for nothing`, async ({ page, guard }) => {
      await page.goto(address);
      const loaded = guard.requests.length;
      await page.context().setOffline(true);
      const pictures = await page.getByRole('main').getByRole('img').evaluateAll((nodes) => nodes.map((node) => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0));
      expect(pictures).not.toContain(false);
      await page.keyboard.press('End');
      await useTheme(page, 'Day');
      expect(guard.requests.slice(loaded)).toEqual([]);
    });
  }

  test('no page around the analyzer starts it', async ({ page }) => {
    let workers = 0;
    page.on('worker', () => (workers += 1));
    for (const address of STATIC_PAGES) await page.goto(address);
    expect(workers).toBe(0);
  });
});
