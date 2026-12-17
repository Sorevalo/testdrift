// Layouts at 390 px and 1440 px: nothing overflows horizontally, and the
// footer is one line on wide screens and one column on narrow ones.
import type { Locator, Page } from '@playwright/test';
import { expect, hasNoHorizontalOverflow, openAnalyzer, test } from './support/fixtures.js';

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;

const FOOTER_TEXT = '© 2026 TestDrift · Terms · Privacy · support@sorevalo.com';

interface FooterGeometry {
  fontSize: string;
  legalLines: number;
  hubBelowLegal: boolean;
  hubRightOfLegal: boolean;
}

async function footerGeometry(footer: Locator): Promise<FooterGeometry> {
  return footer.evaluate((element) => {
    const legal = element.querySelector('p');
    const hub = element.querySelector('a.hub-link');
    if (legal === null || hub === null) throw new Error('footer parts are missing');
    const range = document.createRange();
    range.selectNodeContents(legal);
    const lineTops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
    const legalBox = legal.getBoundingClientRect();
    const hubBox = hub.getBoundingClientRect();
    return {
      fontSize: getComputedStyle(element).fontSize,
      legalLines: lineTops.size,
      hubBelowLegal: hubBox.top >= legalBox.bottom,
      hubRightOfLegal: hubBox.left >= legalBox.right,
    };
  });
}

async function expectFooterLinks(page: Page): Promise<Locator> {
  const footer = page.getByRole('contentinfo');
  await expect(footer.getByRole('paragraph')).toHaveText(FOOTER_TEXT);
  await expect(footer.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  await expect(footer.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
  await expect(footer.getByRole('link', { name: 'support@sorevalo.com' })).toHaveAttribute('href', 'mailto:support@sorevalo.com');
  await expect(footer.getByRole('link', { name: 'A Sorevalo app' })).toHaveAttribute('href', 'https://sorevalo.com');
  await expect(footer.getByRole('button')).toHaveCount(0);
  return footer;
}

for (const viewport of VIEWPORTS) {
  test.describe(`${String(viewport.width)} px`, { tag: '@layout' }, () => {
    test.use({ viewport });

    test('every analyzer tab fits the viewport', async ({ page }) => {
      await openAnalyzer(page);
      expect(await hasNoHorizontalOverflow(page)).toBe(true);

      await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
      await page.getByRole('button', { name: 'Load sample pair' }).click();
      await expect(page.getByTestId('compare-badge')).toHaveText('WARN');
      expect(await hasNoHorizontalOverflow(page)).toBe(true);

      await page.getByRole('tab', { name: 'Spec Scan (Lite)' }).click();
      await page.getByRole('button', { name: 'Load problematic spec' }).click();
      await expect(page.getByTestId('spec-summary')).toHaveText('7 findings');
      expect(await hasNoHorizontalOverflow(page)).toBe(true);
    });

    for (const path of ['/terms', '/privacy', '/404']) {
      test(`${path} fits the viewport`, async ({ page }) => {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(await hasNoHorizontalOverflow(page)).toBe(true);
      });
    }
  });
}

test.describe('footer', { tag: '@layout' }, () => {
  test.describe('wide screen', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('one line at 0.8rem with the hub link beside it', async ({ page }) => {
      await page.goto('/');
      const footer = await expectFooterLinks(page);
      expect(await footerGeometry(footer)).toEqual({ fontSize: '12.8px', legalLines: 1, hubBelowLegal: false, hubRightOfLegal: true });
    });
  });

  test.describe('narrow screen', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('one column at 0.75rem with the hub link below', async ({ page }) => {
      await page.goto('/privacy');
      const footer = await expectFooterLinks(page);
      expect(await footerGeometry(footer)).toMatchObject({ fontSize: '12px', hubBelowLegal: true, hubRightOfLegal: false });
    });
  });
});
