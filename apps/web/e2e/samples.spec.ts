// Every bundled example shows its verdict, and switching between them makes no
// request at all: they are part of the Worker bundle.
import { expect, openAnalyzer, reportTitle, showView, test } from './support/fixtures.js';

const EXAMPLES = [
  { button: 'All passed', title: 'Demo shop, all passed', verdict: 'PASS' },
  { button: 'Slow pages', title: 'Demo shop, two slow pages', verdict: 'WARN' },
  { button: 'Nothing ran', title: 'Demo shop, nothing ran', verdict: 'FAIL' },
  { button: 'Broken run', title: 'Demo shop, nightly 9', verdict: 'FAIL' },
] as const;

test.describe('bundled examples', { tag: '@smoke' }, () => {
  test('each example shows its verdict without a single request', async ({ page, guard }) => {
    await openAnalyzer(page);
    const before = guard.requests.length;

    for (const example of EXAMPLES) {
      await test.step(example.button, async () => {
        const button = page.getByRole('button', { name: example.button });
        await button.click();
        await expect(reportTitle(page, example.title)).toBeVisible();
        await expect(page.getByTestId('verdict-badge')).toHaveText(example.verdict);
        await expect(button).toHaveAttribute('aria-pressed', 'true');
      });
    }

    await test.step('example specs', async () => {
      await page.getByRole('link', { name: 'Spec Scan' }).click();
      await page.getByRole('button', { name: 'Load problematic spec' }).click();
      await expect(page.getByTestId('spec-summary')).toHaveText('7 findings');
      await page.getByRole('button', { name: 'Load clean spec' }).click();
      await expect(page.getByText('No heuristic findings.')).toBeVisible();
    });

    expect(guard.requests.slice(before)).toEqual([]);
  });

  test('a run where everything passed shows its time, and asks for no bug reports', async ({ page }) => {
    await openAnalyzer(page);
    await page.getByRole('button', { name: 'All passed' }).click();
    await expect(page.getByTestId('verdict-text')).toHaveText('All 24 tests passed in 2.3 s.');
    await expect(page.getByRole('heading', { name: 'Where the time went' })).toBeVisible();
    await page.getByRole('button', { name: /reveals the password on request/ }).click();
    await expect(page.getByTestId('test-detail').getByRole('heading', { level: 2 })).toHaveText('Passed: account › reveals the password on request');
    await expect(page.getByRole('button', { name: 'Re-run command' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bug report' })).toHaveCount(0);
  });

  test('the first example fills every view, with screenshots from this site only', async ({ page }) => {
    await openAnalyzer(page);
    await expect(page.getByTestId('verdict-text')).toContainText('14 of 46 tests failed, and they come down to 7 problems.');

    await showView(page, 'Tests');
    await page.getByRole('button', { name: 'Open the first failure' }).click();
    const screenshot = page.getByTestId('test-detail').getByRole('img', { name: 'screenshot' });
    await screenshot.scrollIntoViewIfNeeded();
    await expect.poll(() => screenshot.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

    await showView(page, 'Timeline');
    await expect(page.getByText('4 workers')).not.toHaveCount(0);
    await showView(page, 'Changes');
    await expect(page.getByTestId('change-list')).toContainText('New failure');
    await showView(page, 'History');
    await expect(page.getByTestId('trend-list')).toContainText('cart.spec.ts');
  });
});
