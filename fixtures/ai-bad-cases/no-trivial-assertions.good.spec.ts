import { expect, test } from '@playwright/test';

test('places an order', { tag: '@critical' }, async ({ page }) => {
  await page.goto('/checkout.html');

  await test.step('fill in the address', async () => {
    await page.getByLabel('Street').fill('1 Example Road');
    await expect(page.getByLabel('Street')).toHaveValue('1 Example Road');
  });

  const response = page.waitForResponse((candidate) => candidate.url().endsWith('/orders'));
  await page.getByRole('button', { name: 'Place order' }).click();
  expect((await response).status()).toBe(201);
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible();
});
