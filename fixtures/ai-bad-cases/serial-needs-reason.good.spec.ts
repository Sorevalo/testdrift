import { expect, test } from '@playwright/test';

// The refund steps need the order that the first step creates; the demo shop
// keeps one order per session (see #12).
test.describe.serial('refund flow', () => {
  test('creates an order', { tag: '@critical' }, async ({ page }) => {
    await page.goto('/checkout.html');
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByTestId('order-id')).toBeVisible();
  });

  test('refunds the order', { tag: '@critical' }, async ({ page }) => {
    await page.goto('/account.html');
    await page.getByRole('button', { name: 'Refund' }).click();
    await expect(page.getByRole('status')).toHaveText('Refund requested.');
  });
});

test.describe('account wizard', () => {
  // QA-7: each wizard page reads the answers of the previous one.
  test.describe.configure({ mode: 'serial' });

  test('enters the address', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/account.html');
    await expect(page.getByLabel('Street')).toBeEditable();
  });
});
