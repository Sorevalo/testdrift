// Layouts at 390 px and 1440 px: nothing overflows horizontally, a phone shows
// one thing at a time, and the
// footer is one line on wide screens and may wrap on narrow ones.
import type { Locator, Page } from '@playwright/test';
import { STATIC_PAGES, expect, hasNoHorizontalOverflow, openAnalyzer, showView, test } from './support/fixtures.js';

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;

const FOOTER_TEXT = '© 2026 TestDrift · Terms · Privacy · support@sorevalo.com';

interface FooterGeometry {
  fontSize: string;
  legalLines: number;
}

async function footerGeometry(footer: Locator): Promise<FooterGeometry> {
  return footer.evaluate((element) => {
    const legal = element.querySelector('p');
    if (legal === null) throw new Error('the footer has no legal line');
    const range = document.createRange();
    range.selectNodeContents(legal);
    const lineTops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
    return {
      fontSize: getComputedStyle(element).fontSize,
      legalLines: lineTops.size,
    };
  });
}

async function expectFooterLinks(page: Page): Promise<Locator> {
  const footer = page.getByRole('contentinfo');
  await expect(footer.getByRole('paragraph')).toHaveText(FOOTER_TEXT);
  await expect(footer.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  await expect(footer.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
  await expect(footer.getByRole('link', { name: 'support@sorevalo.com' })).toHaveAttribute('href', 'mailto:support@sorevalo.com');
  await expect(footer.getByRole('link')).toHaveCount(3);
  await expect(footer.getByRole('button')).toHaveCount(0);
  return footer;
}

for (const viewport of VIEWPORTS) {
  test.describe(`${String(viewport.width)} px`, { tag: '@layout' }, () => {
    test.use({ viewport });

    test('every view fits the viewport', async ({ page }) => {
      await openAnalyzer(page);
      for (const view of ['Overview', 'Tests', 'Timeline', 'Changes', 'History'] as const) {
        await showView(page, view);
        await expect(page.getByRole('tabpanel', { name: view })).toBeVisible();
        expect(await hasNoHorizontalOverflow(page), view).toBe(true);
      }
      await showView(page, 'Tests');
      await page.keyboard.press('j');
      await expect(page.getByTestId('test-detail').getByRole('heading', { level: 2 })).toBeVisible();
      expect(await hasNoHorizontalOverflow(page), 'an open test').toBe(true);

      await page.getByRole('button', { name: 'Default policy' }).click();
      await expect(page.getByRole('dialog', { name: 'Policy' })).toBeVisible();
      expect(await hasNoHorizontalOverflow(page), 'the policy').toBe(true);
      await page.keyboard.press('Escape');

      await page.getByRole('link', { name: 'Spec Scan' }).click();
      await page.getByRole('button', { name: 'Load problematic spec' }).click();
      await expect(page.getByTestId('spec-summary')).toHaveText('7 findings');
      expect(await hasNoHorizontalOverflow(page), 'Spec Scan').toBe(true);
    });

    for (const path of [...STATIC_PAGES, '/404']) {
      test(`${path} fits the viewport`, async ({ page }) => {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(await hasNoHorizontalOverflow(page)).toBe(true);
      });
    }
  });
}

test.describe('on a phone', { tag: '@layout' }, () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the list and the open test take turns, and nothing asks to drag a file', async ({ page }) => {
    await openAnalyzer(page);
    await expect(page.getByText('Open your report')).toBeVisible();
    await expect(page.getByText('Drop your report anywhere on this page')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Choose a folder' })).toBeHidden();

    await showView(page, 'Tests');
    const list = page.getByTestId('test-list');
    await list.getByRole('button', { name: /filters products by category.*chromium/ }).click();
    await expect(page.getByTestId('test-detail')).toBeVisible();
    await expect(list).toBeHidden();
    await page.getByRole('button', { name: 'Back to the list' }).click();
    await expect(list).toBeVisible();
    await expect(page.getByTestId('test-detail')).toBeHidden();
  });
});

test.describe('header', { tag: '@layout' }, () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('the logo, three links, and the switch fit in one line of a small phone', async ({ page }) => {
    await page.goto('/');
    const header = page.getByRole('banner');
    await expect(header.getByRole('link')).toHaveText(['TestDrift', 'Report', 'Spec Scan', 'Guides']);
    const middles = await header.getByRole('link').or(header.getByRole('switch')).evaluateAll((nodes) => nodes.map((node) => Math.round((node.getBoundingClientRect().top + node.getBoundingClientRect().bottom) / 2)));
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(2);
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
  });
});

test.describe('footer', { tag: '@layout' }, () => {
  test.describe('wide screen', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('one line at 0.8rem', async ({ page }) => {
      await page.goto('/');
      const footer = await expectFooterLinks(page);
      expect(await footerGeometry(footer)).toEqual({ fontSize: '12.8px', legalLines: 1 });
    });
  });

  test.describe('narrow screen', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('legal line at 0.75rem', async ({ page }) => {
      await page.goto('/privacy');
      const footer = await expectFooterLinks(page);
      expect(await footerGeometry(footer)).toMatchObject({ fontSize: '12px' });
    });
  });
});
