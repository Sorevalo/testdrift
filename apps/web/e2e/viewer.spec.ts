// Working with a report: from a problem to its tests, search and filters,
// links and the back button, the keyboard, and what can be copied.
import path from 'node:path';
import { SHOWCASE_DIR, expect, openAnalyzer, openReport, showView, test } from './support/fixtures.js';

test.describe('the report', { tag: '@smoke' }, () => {
  test('leads from a problem to its tests and on to the next one', async ({ page }) => {
    await openAnalyzer(page);
    const problem = page.getByRole('button', { name: /getByTestId\('order-total'\) toHaveText: expected "49\.90", received "40\.00"/ });
    await expect(problem).toContainText('2tests');
    await problem.click();

    const list = page.getByTestId('test-list');
    await expect(list.getByRole('listitem')).toHaveCount(2);
    const detail = page.getByTestId('test-detail');
    await expect(detail.getByRole('heading', { level: 2 })).toHaveText('Failed: checkout › adds the express shipping cost to the total');
    await expect(detail).toContainText('Expected');
    await expect(detail).toContainText('1 of 2');
    // The line of the test that failed is marked in its code.
    await expect(detail.getByRole('list', { name: 'Code around the failing line' }).getByText('toHaveText', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Next test' }).click();
    await expect(detail).toContainText('2 of 2');
    await expect(page.getByRole('button', { name: 'Next test' })).toBeDisabled();
    await page.getByRole('button', { name: 'Show all tests' }).click();
    await expect(page.getByText('50 tests', { exact: true })).toBeVisible();
  });

  test('searches titles, errors, files, and tags, and filters by status', async ({ page }) => {
    await openAnalyzer(page);
    await showView(page, 'Tests');
    const search = page.getByRole('searchbox', { name: 'Search tests' });
    const shown = page.getByTestId('test-list').getByRole('listitem');

    await search.fill('order-total');
    await expect(page.getByText('2 of 50 tests')).toBeVisible();
    await search.fill('project:phone -status:passed cart');
    await expect(shown).not.toHaveCount(0);
    for (const text of await shown.allTextContents()) expect(text).toContain('phone');
    await search.fill('no such test');
    await expect(page.getByText('No test matches')).toBeVisible();
    await page.getByRole('button', { name: 'Clear the search' }).click();

    const flaky = page.getByRole('button', { name: 'Flaky: 2' });
    await flaky.click();
    await expect(flaky).toHaveAttribute('aria-pressed', 'true');
    await expect(shown).toHaveCount(2);
    await expect(search).toHaveValue('status:flaky');
  });

  test('has an address for every place, and the back button works', async ({ page }) => {
    await openAnalyzer(page);
    await showView(page, 'Tests');
    await page.getByRole('searchbox', { name: 'Search tests' }).fill('sorts products');
    await page.getByTestId('test-list').getByRole('button', { name: /sorts products by price.*chromium/ }).click();
    await expect(page).toHaveURL(/#\/tests\?q=sorts\+products&test=/);
    const address = page.url();
    await showView(page, 'History');
    await page.goBack();
    await expect(page.getByRole('tab', { name: 'Tests' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('test-detail').getByRole('heading', { level: 2 })).toHaveText('Failed: catalog › sorts products by price from low to high');

    // The same place after a reload, and after a visit to Spec Scan.
    await page.goto(address);
    await expect(page.getByTestId('test-detail').getByRole('heading', { level: 2 })).toHaveText('Failed: catalog › sorts products by price from low to high');
    await page.getByRole('link', { name: 'Spec Scan' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Spec Scan (Lite)' })).toBeVisible();
    await page.getByRole('link', { name: 'Report', exact: true }).click();
    expect(page.url()).toBe(address);
    await expect(page.getByTestId('test-detail')).toBeVisible();
  });

  test('works with the keyboard alone', async ({ page }) => {
    await openAnalyzer(page);
    const detailTitle = page.getByTestId('test-detail').getByRole('heading', { level: 2 });
    await page.keyboard.press('f');
    await expect(page.getByRole('button', { name: 'Failed: 14' })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('j');
    await expect(detailTitle).toHaveText('Failed: catalog › filters products by category');
    await page.keyboard.press('j');
    await page.keyboard.press('j');
    await expect(detailTitle).toHaveText('Failed: catalog › sorts products by price from low to high');
    await page.keyboard.press('k');
    await expect(detailTitle).toHaveText('Failed: catalog › filters products by category');
    await page.keyboard.press('Escape');
    await expect(page.getByText('Pick a test')).toBeVisible();

    await page.keyboard.press('/');
    const search = page.getByRole('searchbox', { name: 'Search tests' });
    await expect(search).toBeFocused();
    // Letters are text again while the search has the focus.
    await page.keyboard.type('jk');
    await expect(search).toHaveValue('jk');
    await page.keyboard.press('Escape');
    await page.keyboard.press('3');
    await expect(page.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('?');
    const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(help).toContainText('Next and previous test');
    await page.keyboard.press('Escape');
    await expect(help).toBeHidden();

    // The views are a WAI-ARIA tab list.
    await page.getByRole('tab', { name: 'Timeline' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Changes' })).toBeFocused();
    await page.keyboard.press('Home');
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('what can be copied', { tag: '@smoke' }, () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('a command, a bug report, and a prompt for one test, and commands for the start screen', async ({ page }) => {
    const clipboard = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());
    await openAnalyzer(page);
    await page.getByRole('button', { name: 'Copy the reporter setting' }).click();
    await expect.poll(clipboard).toBe("reporter: [['testdrift/reporter']]");

    await openReport(page, path.join(SHOWCASE_DIR, 'index.html'), 'index.html');
    await showView(page, 'Tests');
    await page.getByRole('searchbox', { name: 'Search tests' }).fill('order-total');
    await page.getByTestId('test-list').getByRole('button', { name: /chromium/ }).click();

    await page.getByRole('button', { name: 'Re-run command' }).click();
    await expect.poll(clipboard).toMatch(/^npx playwright test checkout\.spec\.ts:\d+ --project=chromium$/);
    await page.getByRole('button', { name: 'Bug report' }).click();
    await expect.poll(clipboard).toContain('checkout › adds the express shipping cost to the total');
    expect(await clipboard()).toContain('49.90');
    await page.getByRole('button', { name: 'AI prompt' }).click();
    await expect.poll(clipboard).toContain('toHaveText');
    // A link would lead nobody else to this report: it exists only on this page.
    await expect(page.getByRole('button', { name: 'Link', exact: true })).toHaveCount(0);
  });
});
