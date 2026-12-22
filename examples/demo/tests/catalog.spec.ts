import { expect, test } from '@playwright/test';
import { catalogPath, maybeSlow } from './support/demo.js';

test.describe('catalog', () => {
  test('filters products by category', { tag: '@regression' }, async ({ page }) => {
    await page.goto(catalogPath());
    await page.getByLabel('Category').selectOption('Lighting');
    const products = page.getByRole('list', { name: 'Products' });
    await expect(products.getByRole('heading')).toHaveText(['Brass Desk Lamp', 'Warm LED Bulb']);
  });

  test('sorts products by price from low to high', { tag: '@regression' }, async ({ page }) => {
    await page.goto(catalogPath());
    await page.getByLabel('Sort by').selectOption('price-asc');
    const products = page.getByRole('list', { name: 'Products' });
    await expect(products.getByRole('heading')).toHaveText([
      'Warm LED Bulb',
      'Linen Notebook',
      'Stoneware Mug',
      'Steel Fountain Pen',
      'Copper Kettle',
      'Brass Desk Lamp',
    ]);
  });

  test('marks products that are out of stock', { tag: '@regression' }, async ({ page }) => {
    await page.goto(catalogPath());
    const lamp = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Brass Desk Lamp' }) });
    await expect(lamp).toContainText('Out of stock');
  });

  test('finds products by name', { tag: '@critical' }, async ({ page }) => {
    await page.goto(maybeSlow(catalogPath('q=lamp')));
    await expect(page.getByRole('status')).toHaveText('1 product match "lamp"');
    await expect(page.getByRole('list', { name: 'Products' }).getByRole('heading')).toHaveText(['Brass Desk Lamp']);
  });
});
