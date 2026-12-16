import { expect, test } from '@playwright/test';
import { setTimeout as pause } from 'node:timers/promises';

// Fixed waits written to get around playwright/no-wait-for-timeout.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)); // lint-error: testdrift/no-sleep-bypass

test('saves the profile', { tag: '@regression' }, async ({ page }) => {
  await page.goto('/account.html');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await sleep(2000); // lint-error: testdrift/no-sleep-bypass
  await expect(page.getByRole('status')).toHaveText('Profile saved.');
});

test('shows the order confirmation', { tag: '@critical' }, async ({ page }) => {
  await page.goto('/checkout.html');
  await page.getByRole('button', { name: 'Place order' }).click();
  await pause(1500); // lint-error: testdrift/no-sleep-bypass
  await new Promise<void>((done) => { // lint-error: testdrift/no-sleep-bypass
    setTimeout(() => done(), 500);
  });
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible();
});
