import { expect, test } from '@playwright/test';

test('shows two mugs', async ({ page }) => {
  await page.goto('/cart.html');
  await expect(page.getByRole('listitem')).toHaveCount(2);
});

test('adds shipping to the total', async ({ page }) => {
  await page.goto('/cart.html');
  await expect(page.getByTestId('total')).toHaveText('30.60');
});

test('keeps the total after a reload', async ({ page }) => {
  await page.goto('/cart.html');
  await page.reload();
  await expect(page.getByTestId('total')).toHaveText('30.60');
});

test('adds another mug', async ({ page }) => {
  await page.goto('/cart.html');
  await page.getByRole('button', { name: 'Add a mug' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(3);
});
