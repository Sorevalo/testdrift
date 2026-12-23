import { expect, test } from '@playwright/test';

test('asks for the same total', async ({ page }) => {
  await page.goto('/checkout.html');
  await expect(page.getByTestId('total')).toHaveText('30.60');
});

test('confirms the payment', async ({ page }) => {
  await page.goto('/checkout.html');
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page.getByRole('status')).toHaveText('Paid. Thank you!');
});
