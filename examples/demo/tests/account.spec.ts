import { expect, test } from '@playwright/test';
import { maybeSlow } from './support/demo.js';

test.describe('account', () => {
  test('signs in with the demo credentials', { tag: '@smoke' }, async ({ page }) => {
    await page.goto('/account.html');
    await page.getByLabel('Username').fill('demo');
    await page.getByLabel('Password', { exact: true }).fill('demo-pass');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('status')).toHaveText('Welcome back, demo!');
  });

  test('shows an error for a wrong password', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/account.html');
    await page.getByLabel('Username').fill('demo');
    await page.getByLabel('Password', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Incorrect username or password.');
  });

  test('reveals the password on request', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/account.html');
    await page.getByLabel('Show password').check();
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  });

  test('lists the recent orders', { tag: '@regression' }, async ({ page }) => {
    await page.goto(maybeSlow('/account.html'));
    const orders = page.getByRole('table', { name: 'Recent orders' });
    await expect(orders.getByRole('row')).toHaveCount(4);
  });

  test('exports the order history as CSV', { tag: '@regression' }, async ({ page }) => {
    test.fixme(true, 'DEMO-42: CSV export of the order history is not built yet');
    await page.goto('/account.html');
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  });
});
