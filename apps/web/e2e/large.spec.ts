// A 20,000-test report, as JSON and as HTML: the Worker parses and judges it while the page keeps
// reacting to input. Timing is recorded as an annotation, never asserted
// (AGENTS.md §9: no timing assertions as CI gates).
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, chooseFile, cliVerdict, exactText, expect, openAnalyzer, test } from './support/fixtures.js';

interface FrameProbe {
  __frameProbe?: { longestGapMs: number; stop: boolean };
}

test.describe('large report', { tag: '@performance' }, () => {
  for (const format of ['json', 'html'] as const) {
    test(`a 20,000-test ${format.toUpperCase()} report is judged in the Worker while the page stays interactive`, async ({ page }, testInfo) => {
      test.slow();
      const file = testInfo.outputPath(`large-report.${format}`);
      execFileSync(process.execPath, [path.join('scripts', 'gen-large-report.mjs'), '--format', format, '--out', file], { cwd: REPO_ROOT });
      const expected = cliVerdict({ report: file });

      await openAnalyzer(page);
      // Measures the longest gap between animation frames on the main thread
      // while the Worker works (informational only).
      await page.evaluate(() => {
        const probe = { longestGapMs: 0, stop: false };
        (window as FrameProbe).__frameProbe = probe;
        let last = performance.now();
        const tick = (now: number): void => {
          probe.longestGapMs = Math.max(probe.longestGapMs, now - last);
          last = now;
          if (!probe.stop) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });

      await chooseFile(page, 'Choose report file', file);
      const busyWhileWorking = await page.getByTestId('single-results').getAttribute('aria-busy');
      // The page reacts to input while the report is on its way.
      const themeSwitch = page.getByRole('switch', { name: 'Night theme' });
      await themeSwitch.click();
      await expect(themeSwitch).toHaveAttribute('aria-checked', 'false');

      await expect(page.getByTestId('source-label')).toHaveText(`Showing: large-report.${format}`);
      await expect(page.getByTestId('verdict-badge')).toHaveText(expected.verdict);
      await expect(page.getByTestId('diag-note')).toHaveText('Showing the first 500 of 20000 tests. The verdict and the PR summary cover all of them.');
      await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);

      const longestGapMs = await page.evaluate(() => {
        const probe = (window as FrameProbe).__frameProbe;
        if (probe !== undefined) probe.stop = true;
        return probe?.longestGapMs ?? -1;
      });
      testInfo.annotations.push(
        { type: 'report size (bytes)', description: String(statSync(file).size) },
        { type: 'results busy right after the file was chosen', description: String(busyWhileWorking) },
        { type: 'longest main-thread frame gap (ms, informational)', description: longestGapMs.toFixed(0) },
      );
      expect(longestGapMs).toBeGreaterThan(0);
    });
  }
});
