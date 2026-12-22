import { expect, test } from '@playwright/test';
import { browseCartPath, cartPath } from './support/demo.js';

test.describe('cart', () => {
  test('adds an item to the cart', { tag: '@critical' }, async ({ page }) => {
    await page.goto(browseCartPath());
    await page.getByRole('button', { name: 'Add Linen Notebook' }).click();
    await expect(page.getByRole('row', { name: /Linen Notebook/ })).toBeVisible();
    await expect(page.getByTestId('subtotal')).toHaveText('12.00');
  });

  test('removes an item from the cart', { tag: '@critical' }, async ({ page }) => {
    await page.goto(browseCartPath());
    await page.getByRole('button', { name: 'Add Stoneware Mug' }).click();
    await page.getByRole('button', { name: 'Remove Stoneware Mug' }).click();
    await expect(page.getByText('Your cart is empty.')).toBeVisible();
  });

  test('updates the subtotal when the quantity changes', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/cart.html');
    await page.getByRole('button', { name: 'Add Linen Notebook' }).click();
    await page.getByRole('spinbutton', { name: 'Quantity for Linen Notebook' }).fill('3');
    await page.getByRole('spinbutton', { name: 'Quantity for Linen Notebook' }).press('Enter');
    await expect(page.getByTestId('subtotal')).toHaveText('36.00');
  });

  test('applies a discount code to the total', { tag: '@regression' }, async ({ page }, testInfo) => {
    await page.goto(cartPath(testInfo));
    await page.getByRole('button', { name: 'Add Steel Fountain Pen' }).click();
    await page.getByLabel('Discount code').fill('SAVE10');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('status')).toHaveText('Discount SAVE10 applied.');
    await expect(page.getByTestId('total')).toHaveText('30.60');
  });

  test('shows a message when the cart is empty', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/cart.html');
    await expect(page.getByText('Your cart is empty.')).toBeVisible();
    await expect(page.getByTestId('total')).toHaveText('0.00');
  });

  test('rejects an unknown discount code', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/cart.html');
    await page.getByLabel('Discount code').fill('BOGUS');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('status')).toHaveText('Unknown discount code.');
  });
});
