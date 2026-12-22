import { expect, test, type Page } from '@playwright/test';
import { checkoutPath, shippingPath } from './support/demo.js';

async function fillValidOrder(page: Page): Promise<void> {
  await page.getByLabel('Full name').fill('Ada Example');
  await page.getByLabel('Email').fill('ada@example.test');
  await page.getByLabel('Address').fill('1 Synthetic Street');
}

test.describe('checkout', () => {
  test('requires name, email, and address', { tag: '@critical' }, async ({ page }) => {
    await page.goto('/checkout.html');
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByText('Name is required.')).toBeVisible();
    await expect(page.getByText('Email is required.')).toBeVisible();
    await expect(page.getByText('Address is required.')).toBeVisible();
  });

  test('rejects an invalid email address', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/checkout.html');
    await fillValidOrder(page);
    await page.getByLabel('Email').fill('not-an-email');
    await page.getByLabel('I accept the terms').check();
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByText('Enter a valid email address.')).toBeVisible();
  });

  test('confirms the order after a valid submission', { tag: '@critical' }, async ({ page }) => {
    await page.goto(checkoutPath());
    await fillValidOrder(page);
    await page.getByLabel('I accept the terms').check();
    await page.getByRole('button', { name: 'Place order' }).click();
    const confirmation = page.getByRole('region', { name: 'Order confirmation' });
    await expect(confirmation.getByRole('heading', { name: 'Thank you!' })).toBeVisible();
    await expect(confirmation).toContainText('Order DS-1042 is confirmed.');
  });

  test('adds the express shipping cost to the total', { tag: '@regression' }, async ({ page }) => {
    await page.goto(shippingPath());
    await page.getByLabel('Express (9.90)').check();
    await expect(page.getByTestId('order-total')).toHaveText('49.90');
  });

  test('requires accepting the terms', { tag: '@regression' }, async ({ page }) => {
    await page.goto('/checkout.html');
    await fillValidOrder(page);
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByText('Accept the terms to continue.')).toBeVisible();
  });
});
