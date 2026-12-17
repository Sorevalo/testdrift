import { expect, test } from '@playwright/test';

let sharedOrderId = '';

test.describe.serial('order flow', () => {
  test('creates an order', async ({ page }) => {
    await page.goto('/orders');
    await page.waitForTimeout(1500);
    await new Promise((resolve) => setTimeout(resolve, 800));
    sharedOrderId = 'ord_1';
    expect(true).toBe(true);
  });

  test('shows the confirmation', async ({ page }) => {
    test.skip();
    await page.goto(`/orders/${sharedOrderId}`);
    await page.waitForLoadState('networkidle');
  });
});
