// The "Analyzing…" indicator: it appears when the Worker takes longer than
// ~150 ms, keeps the previous result visible without colour, and disappears when
// the answer arrives. Timing is recorded as an annotation, never asserted
// (AGENTS.md §9). Where a test needs the indicator on screen for a known
// time, it keeps the Worker busy first, so it never depends on machine speed.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { REPORTS_DIR, REPO_ROOT, THEMES, chooseFile, cliVerdict, expect, openAnalyzer, openReport, reportTitle, seriousViolations, showView, test, useTheme } from './support/fixtures.js';

interface BusyEvent {
  readonly at: number;
  readonly busy: boolean;
  readonly text: string;
}

interface BusyRecorder {
  __busyEvents?: BusyEvent[];
}

/** Records every change of the indicator (host class and status text) with its time. */
async function recordBusy(page: Page, hostId: string, statusId: string): Promise<void> {
  await page.evaluate(
    ([host, status]) => {
      const hostNode = document.getElementById(host);
      const statusNode = document.getElementById(status);
      if (hostNode === null || statusNode === null) throw new Error('missing busy elements');
      const events: BusyEvent[] = [{ at: performance.now(), busy: hostNode.classList.contains('is-busy'), text: statusNode.textContent }];
      (window as BusyRecorder).__busyEvents = events;
      const observer = new MutationObserver(() => {
        const busy = hostNode.classList.contains('is-busy');
        const text = statusNode.textContent;
        const last = events.at(-1);
        if (last?.busy !== busy || last.text !== text) events.push({ at: performance.now(), busy, text });
      });
      observer.observe(hostNode, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true, characterData: true });
    },
    [hostId, statusId] as const,
  );
}

async function busyEvents(page: Page): Promise<BusyEvent[]> {
  return page.evaluate(() => (window as BusyRecorder).__busyEvents ?? []);
}

/**
 * Keeps the analyzer Worker busy for `ms`, so the next request waits in its
 * queue and the indicator must appear. `done` settles when the Worker is free.
 */
async function holdWorker(page: Page, ms: number): Promise<{ done: Promise<void> }> {
  await expect.poll(() => page.workers().length).toBe(1);
  const [worker] = page.workers();
  if (worker === undefined) throw new Error('no analyzer Worker');
  const done = worker.evaluate((duration) => {
    const end = performance.now() + duration;
    while (performance.now() < end) {
      // Busy on purpose: the Worker answers nothing until the time is up.
    }
  }, ms);
  return { done };
}

/** The CSS animation of the spinner inside an indicator (it has no role or text to find it by). */
async function spinnerAnimation(page: Page, statusId: string): Promise<string> {
  return page.getByTestId(statusId).evaluate((status) => {
    const spinner = status.querySelector('.busy-spinner');
    return spinner === null ? 'missing' : getComputedStyle(spinner).animationName;
  });
}

test.describe('busy indicator', { tag: '@busy' }, () => {
  test('appears while a 20,000-test report is judged and disappears with the verdict', async ({ page }, testInfo) => {
    test.slow();
    const file = testInfo.outputPath('large-report.json');
    execFileSync(process.execPath, [path.join('scripts', 'gen-large-report.mjs'), '--out', file], { cwd: REPO_ROOT });
    const expected = cliVerdict({ report: file });
    await openAnalyzer(page);

    // As is: whether the indicator shows depends on the machine, so this run is recorded only.
    await recordBusy(page, 'report-host', 'busy-report');
    await openReport(page, file, 'large-report.json');
    const unheld = await busyEvents(page);
    testInfo.annotations.push({
      type: 'indicator shown for the 20,000-test report without a hold (informational)',
      description: String(unheld.some((event) => event.busy)),
    });

    // With the Worker kept busy for 1.5 s first, the indicator must appear, and
    // it must go away when the verdict for the 20,000 tests arrives.
    await chooseFile(page, 'Open another report', path.join(REPORTS_DIR, 'healthy.json'));
    await expect(reportTitle(page, 'healthy.json')).toBeVisible();
    await recordBusy(page, 'report-host', 'busy-report');
    const hold = await holdWorker(page, 1500);
    await chooseFile(page, 'Open another report', file);
    await expect(page.getByTestId('busy-report')).toHaveText('Analyzing…');
    await expect(page.getByTestId('report-view')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('verdict-badge')).toHaveText('PASS');
    await hold.done;

    await expect(reportTitle(page, 'large-report.json')).toBeVisible();
    await expect(page.getByTestId('verdict-badge')).toHaveText(expected.verdict);
    await expect(page.getByTestId('report-host')).not.toHaveClass(/is-busy/);
    await expect(page.getByTestId('busy-report')).toHaveText('');
    await expect(page.getByTestId('report-view')).toHaveAttribute('aria-busy', 'false');
    // Shown with its text, then hidden again, exactly once.
    const states = (await busyEvents(page)).map((event) => `${String(event.busy)}:${event.text}`);
    expect(states).toEqual(['false:', 'true:Analyzing…', 'false:']);
  });

  for (const theme of THEMES) {
    test(`in ${theme}: the previous result stays visible without colour, the page stays usable, and axe passes`, async ({ page }) => {
      await openAnalyzer(page);
      await useTheme(page, theme);
      const themeSwitch = page.getByRole('switch', { name: 'Night theme' });

      const hold = await holdWorker(page, 8000);
      await page.getByRole('button', { name: 'All passed' }).click();
      const status = page.getByTestId('busy-report');
      await expect(status).toHaveText('Analyzing…');
      await expect(status).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: 'Analyzing…' })).toHaveCount(1);
      await expect(page.getByTestId('report-host')).toHaveClass(/is-busy/);
      await expect(page.getByTestId('report-view')).toHaveAttribute('aria-busy', 'true');
      await expect.poll(() => spinnerAnimation(page, 'busy-report')).toBe('busy-spin');
      // The previous verdict stays on screen, without colour (see app.css).
      await expect(page.getByTestId('verdict-badge')).toHaveText('FAIL');
      await expect(page.getByTestId('report-view')).toHaveCSS('filter', 'grayscale(1)');
      // Nothing blocks the page: the theme switch still reacts.
      await themeSwitch.click();
      await themeSwitch.click();
      await expect(themeSwitch).toHaveAttribute('aria-checked', String(theme === 'Night'));
      expect(await seriousViolations(page)).toEqual([]);
      await expect(status, 'axe ran while the indicator showed').toHaveText('Analyzing…');

      await hold.done;
      await expect(page.getByTestId('verdict-badge')).toHaveText('PASS');
      await expect(status).toHaveText('');
      await expect(page.getByTestId('report-host')).not.toHaveClass(/is-busy/);
      await expect(page.getByTestId('report-view')).toHaveCSS('filter', 'none');
    });
  }

  test('a comparison shows it, and the Changes view stays open', async ({ page }) => {
    await openAnalyzer(page);
    await openReport(page, path.join(REPORTS_DIR, 'compare-pr.json'), 'compare-pr.json');
    await showView(page, 'Changes');
    const hold = await holdWorker(page, 1500);
    await chooseFile(page, 'Choose the other report', path.join(REPORTS_DIR, 'compare-baseline.json'));
    await expect(page.getByTestId('busy-report')).toHaveText('Analyzing…');
    await hold.done;
    await expect(page.getByTestId('change-list')).toBeVisible();
    await expect(page.getByTestId('busy-report')).toHaveText('');
  });

  test('Spec Scan shows it while the spec is scanned', async ({ page }) => {
    await openAnalyzer(page);
    await page.getByRole('link', { name: 'Spec Scan' }).click();
    const hold = await holdWorker(page, 1500);
    await page.getByRole('button', { name: 'Load problematic spec' }).click();
    await expect(page.getByTestId('busy-spec')).toHaveText('Analyzing…');
    await expect(page.getByTestId('spec-results')).toHaveAttribute('aria-busy', 'true');
    await hold.done;
    await expect(page.getByTestId('spec-summary')).toHaveText('7 findings');
    await expect(page.getByTestId('busy-spec')).toHaveText('');
    await expect(page.getByTestId('spec-host')).not.toHaveClass(/is-busy/);
  });

  test('policy import shows it while the file is checked, and an error hides it too', async ({ page }) => {
    await openAnalyzer(page);
    await page.getByRole('button', { name: 'Default policy' }).click();
    const policy = { name: 'team.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, warnOn: { retriedShare: 0.5 } })) };
    const hold = await holdWorker(page, 1500);
    await chooseFile(page, 'Import', policy);
    await expect(page.getByTestId('busy-policy')).toHaveText('Analyzing…');
    await expect(page.getByTestId('policy-fields')).toHaveAttribute('aria-busy', 'true');
    await hold.done;
    await expect(page.getByTestId('policy-source')).toHaveText('Imported from team.json.');
    await expect(page.getByTestId('busy-policy')).toHaveText('');
    await expect(page.getByTestId('policy-fields')).toHaveAttribute('aria-busy', 'false');

    const broken = { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{ "version": 1, "nope": 1 }') };
    const holdAgain = await holdWorker(page, 1500);
    await chooseFile(page, 'Import', broken);
    await expect(page.getByTestId('busy-policy')).toHaveText('Analyzing…');
    await holdAgain.done;
    await expect(page.getByRole('alert')).toContainText('$.nope');
    await expect(page.getByTestId('busy-policy')).toHaveText('');
    await expect(page.getByTestId('policy-host')).not.toHaveClass(/is-busy/);
  });
});

test.describe('busy indicator with reduced motion', { tag: '@busy' }, () => {
  test.use({ reducedMotion: 'reduce' });

  test('pulses instead of spinning', async ({ page }) => {
    await openAnalyzer(page);
    const hold = await holdWorker(page, 1500);
    await page.getByRole('button', { name: 'Slow pages' }).click();
    await expect(page.getByTestId('busy-report')).toHaveText('Analyzing…');
    await expect.poll(() => spinnerAnimation(page, 'busy-report')).toBe('busy-pulse');
    await hold.done;
    await expect(page.getByTestId('verdict-badge')).toHaveText('WARN');
  });
});
