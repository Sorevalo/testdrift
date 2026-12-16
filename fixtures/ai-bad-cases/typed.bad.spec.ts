import { expect, test } from '@playwright/test';

// Linted with configs.typed: needs type information.
test('adds an item to the cart', { tag: '@critical' }, async ({ page }) => {
  await page.goto('/cart.html');
  page.getByRole('button', { name: 'Add Linen Notebook' }).click(); // lint-error: @typescript-eslint/no-floating-promises
  await expect(page.getByTestId('cart-count')).toHaveText('1');
});
