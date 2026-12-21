// CLI-vs-web parity (AGENTS.md §9): for every committed report fixture, JSON
// and HTML, the page shows the same verdict and byte-identical Markdown as
// `testdrift check` with the built CLI. Files go through the real file chooser.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  HTML_REPORTS_DIR,
  REPORTS_DIR,
  chooseFile,
  cliVerdict,
  exactText,
  expect,
  htmlReportFixtures,
  openAnalyzer,
  reportFixtures,
  test,
} from './support/fixtures.js';

const LENIENT_POLICY = {
  version: 1,
  failOn: { failedTests: 5 },
  warnOn: { flakyTests: 3, retriedShare: 0.5 },
  compare: { warnOn: { p95RegressionPct: 50 } },
};

test.describe('CLI and web parity', { tag: '@parity' }, () => {
  for (const [directory, name] of [
    ...reportFixtures().map((file) => [REPORTS_DIR, file] as const),
    ...htmlReportFixtures().map((file) => [HTML_REPORTS_DIR, file] as const),
  ]) {
    test(`${name}: same verdict and Markdown as testdrift check`, async ({ page }) => {
      const expected = cliVerdict({ report: path.join(directory, name) });
      await openAnalyzer(page);
      await chooseFile(page, 'Choose report file', path.join(directory, name));
      await expect(page.getByTestId('source-label')).toHaveText(`Showing: ${name}`);
      await expect(page.getByTestId('verdict-badge')).toHaveText(expected.verdict);
      await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);
    });
  }

  for (const [directory, baseline, current] of [
    [REPORTS_DIR, 'compare-baseline.json', 'compare-pr.json'],
    [REPORTS_DIR, 'healthy.json', 'flaky.json'],
    [HTML_REPORTS_DIR, 'compare-baseline.html', 'compare-pr.html'],
    [HTML_REPORTS_DIR, 'healthy.html', 'flaky.html'],
    // The format is detected per file, so the two reports may differ in it.
    [HTML_REPORTS_DIR, 'compare-baseline.json', 'compare-pr.html'],
    [HTML_REPORTS_DIR, 'compare-baseline.html', 'compare-pr.json'],
  ] as const) {
    test(`${baseline} vs ${current}: same verdict and Markdown as testdrift check --baseline`, async ({ page }) => {
      const expected = cliVerdict({ report: path.join(directory, current), baseline: path.join(directory, baseline) });
      await openAnalyzer(page);
      await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
      await chooseFile(page, 'Choose baseline report', path.join(directory, baseline));
      await chooseFile(page, 'Choose PR report', path.join(directory, current));
      await expect(page.getByTestId('compare-source')).toHaveText(`Showing: ${baseline} vs ${current}`);
      await expect(page.getByTestId('compare-badge')).toHaveText(expected.verdict);
      await expect.poll(() => exactText(page.getByTestId('md-compare'))).toBe(expected.markdown);
    });
  }

  test('an imported policy gives the same result as testdrift check --policy', async ({ page }, testInfo) => {
    const policyFile = testInfo.outputPath('team.policy.json');
    writeFileSync(policyFile, `${JSON.stringify(LENIENT_POLICY, null, 2)}\n`);
    const single = cliVerdict({ report: path.join(REPORTS_DIR, 'flaky.json'), policy: policyFile });
    const compared = cliVerdict({
      report: path.join(REPORTS_DIR, 'compare-pr.json'),
      baseline: path.join(REPORTS_DIR, 'compare-baseline.json'),
      policy: policyFile,
    });

    await openAnalyzer(page);
    await chooseFile(page, 'Import', policyFile);
    await expect(page.getByTestId('policy-source')).toHaveText('Imported from team.policy.json.');
    await chooseFile(page, 'Choose report file', path.join(REPORTS_DIR, 'flaky.json'));
    await expect(page.getByTestId('source-label')).toHaveText('Showing: flaky.json');
    await expect(page.getByTestId('verdict-badge')).toHaveText(single.verdict);
    await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(single.markdown);

    await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
    await chooseFile(page, 'Choose baseline report', path.join(REPORTS_DIR, 'compare-baseline.json'));
    await chooseFile(page, 'Choose PR report', path.join(REPORTS_DIR, 'compare-pr.json'));
    await expect(page.getByTestId('compare-source')).toHaveText('Showing: compare-baseline.json vs compare-pr.json');
    await expect(page.getByTestId('compare-badge')).toHaveText(compared.verdict);
    await expect.poll(() => exactText(page.getByTestId('md-compare'))).toBe(compared.markdown);
  });
});
