import { expect, test } from '@playwright/test';

test.describe('checkout', () => {
  test('creates an order and shows the receipt', { tag: ['@smoke', '@critical'] }, async ({ page, request }) => {
    const response = await request.post('/api/orders', { data: { item: 'starter' } });
    await expect(response).toBeOK();
    const { id } = (await response.json()) as { id: string };

    await page.goto(`/orders/${id}`);
    await expect(page.getByRole('heading', { name: 'Order confirmed' })).toBeVisible();
  });

  test('requests a refund', { tag: '@regression' }, async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'PROJ-512: refunds are not available on WebKit yet');
    await page.goto('/orders/latest');
    await page.getByRole('button', { name: 'Request refund' }).click();
    await expect(page.getByText('Refund requested')).toBeVisible();
  });
});
