// What search engines and the previews of shared links get from the site
// (AGENTS.md §8). scripts/verify-dist.mjs checks the files; these tests ask the
// server for them and read the pages in a browser that runs no script.
import type { Page } from '@playwright/test';
import { STATIC_PAGES, expect, openAnalyzer, test } from './support/fixtures.js';

const SITE = 'https://testdrift.sorevalo.com';
const PAGES = ['/', ...STATIC_PAGES];

/** The canonical address and the picture that the page names in its head. */
async function headOf(page: Page): Promise<{ canonical: string | null | undefined; picture: string | null | undefined }> {
  return page.evaluate(() => ({
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
    picture: document.querySelector('meta[property="og:image"]')?.getAttribute('content'),
  }));
}

test.describe('search engines', { tag: '@smoke' }, () => {
  test('may read everything and find the sitemap', async ({ request }) => {
    const robots = await request.get('/robots.txt');
    expect(robots.headers()['content-type']).toBe('text/plain; charset=utf-8');
    expect(await robots.text()).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.headers()['content-type']).toBe('application/xml');
    const addresses = [...(await sitemap.text()).matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);
    expect(addresses).toEqual(PAGES.map((path) => SITE + path));
  });

  test('get a picture of 1200 x 630 for a shared link', async ({ page, request }) => {
    await openAnalyzer(page);
    const { picture } = await headOf(page);
    expect(picture).toBe(`${SITE}/og.png`);
    const response = await request.get('/og.png');
    expect(response.headers()['content-type']).toBe('image/png');
    const bytes = await response.body();
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
  });
});

test('the PNG icon for search results is the same picture as the SVG logo', { tag: '@smoke' }, async ({ page }) => {
  await page.goto('/terms');
  const difference = await page.evaluate(async () => {
    const pixelsOf = async (address: string): Promise<Uint8ClampedArray> => {
      const picture = new Image();
      picture.src = address;
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 96;
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('no canvas');
      context.drawImage(picture, 0, 0, 96, 96);
      return context.getImageData(0, 0, 96, 96).data;
    };
    const [svg, png] = await Promise.all([pixelsOf('/favicon.svg'), pixelsOf('/favicon.png')]);
    return svg.reduce((sum, value, index) => sum + Math.abs(value - (png[index] ?? 0)), 0) / svg.length;
  });
  // Of 255 per channel. If this fails after a change of the logo: node scripts/gen-favicon.mjs
  expect(difference).toBeLessThan(0.5);
});

test.describe('without JavaScript', { tag: '@smoke' }, () => {
  test.use({ javaScriptEnabled: false });

  for (const path of PAGES) {
    test(`${path} shows its content and names its own address`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      // Fails when two main headings are visible.
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('main')).toContainText('TestDrift');
      expect((await headOf(page)).canonical).toBe(SITE + path);
    });
  }

  test('the start page says what TestDrift does and how to use it', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Open a Playwright report. See what to fix.');
    await expect(page.getByText('TestDrift is a report viewer for Playwright tests.')).toBeVisible();
    await expect(page.getByText('npx testdrift report')).toBeVisible();
  });
});
