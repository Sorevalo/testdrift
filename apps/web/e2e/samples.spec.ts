// Every bundled sample renders its verdict, and loading samples makes no
// request at all: they are part of the Worker bundle.
import { expect, openAnalyzer, test } from './support/fixtures.js';

const SINGLE_SAMPLES = [
  { button: 'Healthy · PASS', source: 'Healthy sample report', verdict: 'PASS' },
  { button: 'Flaky · FAIL', source: 'Flaky sample report', verdict: 'FAIL' },
  { button: 'Slow · WARN', source: 'Slow sample report', verdict: 'WARN' },
  { button: 'Empty run · FAIL', source: 'Empty run sample report', verdict: 'FAIL' },
] as const;

test.describe('bundled samples', { tag: '@smoke' }, () => {
  test('each sample renders its verdict without a single request', async ({ page, guard }) => {
    await openAnalyzer(page);
    const before = guard.requests.length;

    for (const sample of SINGLE_SAMPLES) {
      await test.step(sample.button, async () => {
        await page.getByRole('button', { name: sample.button }).click();
        await expect(page.getByTestId('source-label')).toHaveText(`Showing: ${sample.source}`);
        await expect(page.getByTestId('verdict-badge')).toHaveText(sample.verdict);
      });
    }

    await test.step('compare pair', async () => {
      await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
      await page.getByRole('button', { name: 'Load sample pair' }).click();
      await expect(page.getByTestId('compare-source')).toHaveText('Showing: Baseline (main) sample report vs PR sample report');
      await expect(page.getByTestId('compare-badge')).toHaveText('WARN');
    });

    await test.step('spec samples', async () => {
      await page.getByRole('tab', { name: 'Spec Scan (Lite)' }).click();
      await page.getByRole('button', { name: 'Load problematic spec' }).click();
      await expect(page.getByTestId('spec-summary')).toHaveText('7 findings');
      await page.getByRole('button', { name: 'Load clean spec' }).click();
      await expect(page.getByText('No heuristic findings.')).toBeVisible();
    });

    expect(guard.requests.slice(before)).toEqual([]);
  });
});
