import { expect, test } from '@playwright/test';
import { skipWithoutReasonInFixtureMode } from './support/demo.js';

test.describe('home page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('shows the store heading', { tag: '@smoke' }, async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Demo Shop' })).toBeVisible();
  });

  test('lists three featured products', { tag: '@smoke' }, async ({ page }) => {
    const featured = page.getByRole('list', { name: 'Featured products' });
    await expect(featured.getByRole('listitem')).toHaveCount(3);
  });

  test('links to every section from the main navigation', { tag: '@regression' }, async ({ page }) => {
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link')).toHaveText(['Home', 'Catalog', 'Cart', 'Checkout', 'Account']);
  });

  test('sends the search query to the catalog', { tag: '@regression' }, async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Search products' }).fill('kettle');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page).toHaveURL(/\/catalog\.html\?q=kettle$/);
    await expect(page.getByRole('status')).toHaveText('1 product match "kettle"');
  });

  test('explains in the footer that the data is synthetic', { tag: '@regression' }, async ({ page }, testInfo) => {
    skipWithoutReasonInFixtureMode(testInfo);
    await expect(page.getByRole('contentinfo')).toContainText('synthetic test data');
  });
});
