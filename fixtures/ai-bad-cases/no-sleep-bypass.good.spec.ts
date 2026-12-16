import { expect, test } from '@playwright/test';

test('saves the profile', { tag: '@regression' }, async ({ page }) => {
  await page.goto('/account.html');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('status')).toHaveText('Profile saved.');
});

test('shows the order confirmation', { tag: '@critical' }, async ({ page }) => {
  await page.goto('/checkout.html');
  const confirmation = page.waitForResponse((response) => response.url().endsWith('/orders') && response.ok());
  await page.getByRole('button', { name: 'Place order' }).click();
  await confirmation;
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible();
});

test('updates the stock count', { tag: '@regression' }, async ({ page }) => {
  await page.goto('/catalog.html');
  await page.getByRole('button', { name: 'Refresh stock' }).click();
  await expect.poll(async () => page.getByTestId('stock').textContent()).toBe('12');
});
