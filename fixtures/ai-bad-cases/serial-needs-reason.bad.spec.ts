import { expect, test } from '@playwright/test';

// Note for this fixture: a comment directly above a serial call, or on the
// opening line of its callback, counts as the reason. That is why the marker
// below sits after the opening parenthesis and this note is followed by a
// blank line.

test.describe.serial( // lint-error: testdrift/serial-needs-reason
  'checkout flow',
  () => {
  test('adds an item', { tag: '@critical' }, async ({ page }) => {
    await page.goto('/cart.html');
    await page.getByRole('button', { name: 'Add Linen Notebook' }).click();
    await expect(page.getByTestId('cart-count')).toHaveText('1');
  });

  test('pays', { tag: '@critical' }, async ({ page }) => {
    await page.goto('/checkout.html');
    await expect(page.getByRole('button', { name: 'Place order' })).toBeEnabled();
  });
});

test.describe('account wizard', () => {
  // order
  test.describe.configure({ mode: 'serial' }); // lint-error: testdrift/serial-needs-reason

  test('enters the address', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/account.html');
    await expect(page.getByLabel('Street')).toBeEditable();
  });
});
