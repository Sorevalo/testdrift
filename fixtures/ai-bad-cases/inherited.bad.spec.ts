import { expect, test } from '@playwright/test';

// Leaks that the eslint-plugin-playwright rules in the TestDrift presets catch.
test('filters the catalog', { tag: '@regression' }, async ({ page }) => {
  await page.goto('/catalog.html');
  await page.waitForLoadState('networkidle'); // lint-error: playwright/no-networkidle
  await page.locator('#search-input').fill('kettle'); // lint-error: playwright/no-raw-locators
  await page.getByRole('button', { name: 'Search' }).click({ timeout: 10_000 }); // lint-error: playwright/no-action-timeout, playwright/no-magic-timeouts
  await page.waitForTimeout(1000); // lint-error: playwright/no-wait-for-timeout
  await expect(page.getByRole('listitem').first()).toBeVisible(); // lint-error: playwright/no-nth-methods
});

test('exports the order history', { tag: '@regression' }, async ({ page }) => {
  test.skip(true, 'flaky on CI'); // lint-error: playwright/require-annotation-reason
  await page.goto('/account.html');
  await expect(page.getByRole('link', { name: 'Export' })).toBeVisible();
});

test.fixme('shows the newsletter banner', async ({ page }) => { // lint-error: playwright/require-tags
  await page.goto('/');
  await expect(page.getByRole('banner')).toBeVisible();
});

test('opens the cart', { tag: '@smoke' }, async ({ page }) => { // lint-error: playwright/prefer-ending-with-an-expect
  await page.goto('/cart.html');
  await expect(page.getByRole('heading', { name: 'Cart' })).toBeVisible();
  await page.getByRole('link', { name: 'Checkout' }).click();
});
