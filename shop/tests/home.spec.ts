import { expect, test } from '@playwright/test';

test('opens on the cart', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cart');
});
