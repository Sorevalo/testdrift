import { expect, test as base } from '@playwright/test';

// Per-test state comes from a fixture instead of a module-level variable.
const test = base.extend<{ orderId: string }>({
  orderId: async ({ page }, use) => {
    await page.goto('/cart.html');
    await page.getByRole('button', { name: 'Place order' }).click();
    await use((await page.getByTestId('order-id').textContent()) ?? '');
  },
});

const PRODUCT = 'Stoneware Mug';

test.describe('orders', () => {
  test('shows the created order', { tag: '@critical' }, async ({ page, orderId }) => {
    await page.goto(`/account.html?order=${orderId}`);
    await expect(page.getByRole('heading', { name: `Order ${orderId}` })).toBeVisible();
  });

  test('adds an item', { tag: '@regression' }, async ({ page }) => {
    let added = 0;
    await page.goto('/cart.html');
    await page.getByRole('button', { name: `Add ${PRODUCT}` }).click();
    added += 1;
    await expect(page.getByTestId('cart-count')).toHaveText(String(added));
  });
});
