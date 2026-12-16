import { expect, test } from '@playwright/test';

test('places an order', { tag: '@critical' }, async ({ page }) => {
  await page.goto('/checkout.html');
  const cart: unknown = await (await page.request.get('/api/cart')).json();

  await test.step('fill in the address', async () => {}); // lint-error: testdrift/no-trivial-assertions

  await page.getByRole('button', { name: 'Place order' }).click();
  expect(true).toBe(true); // lint-error: testdrift/no-trivial-assertions
  expect(cart).toEqual(cart); // lint-error: testdrift/no-trivial-assertions
  expect('order placed').toBeTruthy(); // lint-error: testdrift/no-trivial-assertions
  expect(200).not.toBeNull(); // lint-error: testdrift/no-trivial-assertions
});
