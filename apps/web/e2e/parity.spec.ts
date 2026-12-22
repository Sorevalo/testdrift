// CLI-vs-web parity (AGENTS.md §9): for every committed report fixture, JSON
// and HTML, the page shows the same verdict and byte-identical Markdown as
// `testdrift check` with the built CLI. Files go through the real file chooser.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  HTML_REPORTS_DIR,
  REPORTS_DIR,
  SHOWCASE_DIR,
  chooseBaseline,
  chooseFile,
  cliVerdict,
  exactText,
  expect,
  htmlReportFixtures,
  openAnalyzer,
  openReport,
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
    [SHOWCASE_DIR, 'baseline.html'] as const,
  ]) {
    test(`${name}: same verdict and Markdown as testdrift check`, async ({ page }) => {
      const expected = cliVerdict({ report: path.join(directory, name) });
      await openAnalyzer(page);
      await openReport(page, path.join(directory, name), name);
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
      await openReport(page, path.join(directory, current), current);
      await chooseBaseline(page, path.join(directory, baseline), baseline);
      await expect(page.getByTestId('verdict-badge')).toHaveText(expected.verdict);
      await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);
    });
  }

  test('an imported policy gives the same result as testdrift check --policy', async ({ page }, testInfo) => {
    const policy = testInfo.outputPath('team.policy.json');
    writeFileSync(policy, `${JSON.stringify(LENIENT_POLICY, null, 2)}\n`);
    const [report, baseline] = [path.join(REPORTS_DIR, 'compare-pr.json'), path.join(REPORTS_DIR, 'compare-baseline.json')];
    const single = cliVerdict({ report, policy });
    const compared = cliVerdict({ report, baseline, policy });

    await openAnalyzer(page);
    await page.getByRole('button', { name: 'Default policy' }).click();
    await chooseFile(page, 'Import', policy);
    await expect(page.getByTestId('policy-source')).toHaveText('Imported from team.policy.json.');
    await openReport(page, report, 'compare-pr.json');
    await expect(page.getByTestId('open-policy')).toHaveText('team.policy.json');
    await expect(page.getByTestId('verdict-badge')).toHaveText(single.verdict);
    await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(single.markdown);

    await chooseBaseline(page, baseline, 'compare-baseline.json');
    await expect(page.getByTestId('verdict-badge')).toHaveText(compared.verdict);
    await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(compared.markdown);
  });
});
