import { expect, test } from '@playwright/test';

// Shared between tests: order-dependent, and different in every worker.
let createdOrderId: string | undefined;
const visitedPages: string[] = [];

test.describe('orders', () => {
  let cartCount = 0;
  const cache = new Map<string, string>();

  test.beforeEach(async ({ page }) => {
    await page.goto('/cart.html');
    visitedPages.push(page.url()); // lint-error: testdrift/no-module-state
  });

  test('creates an order', { tag: '@critical' }, async ({ page }) => {
    await page.getByRole('button', { name: 'Place order' }).click();
    createdOrderId = (await page.getByTestId('order-id').textContent()) ?? undefined; // lint-error: testdrift/no-module-state
    cache.set('order', createdOrderId ?? ''); // lint-error: testdrift/no-module-state
    await expect(page.getByTestId('order-id')).toBeVisible();
  });

  test('adds a second item', { tag: '@regression' }, async ({ page }) => {
    await page.getByRole('button', { name: 'Add Stoneware Mug' }).click();
    cartCount++; // lint-error: testdrift/no-module-state
    await expect(page.getByTestId('cart-count')).toHaveText(String(cartCount));
  });
});
