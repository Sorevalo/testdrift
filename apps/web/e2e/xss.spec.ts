// XSS fuzzing: markup and Markdown in report titles, tags, annotations, and
// error messages, in a spec, and in a policy key is shown as text. Nothing is
// injected, no dialog opens, and the CSP reports no violation (the guard
// fixture checks the last two in every test).
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { REPORTS_DIR, chooseFile, cliVerdict, exactText, expect, openAnalyzer, readFixture, test } from './support/fixtures.js';

const PAYLOADS = [
  `<img src=x onerror="document.title='xss'">`,
  `<script>document.title='xss'</script>`,
  `"><svg onload=alert(1)>`,
  `javascript:alert('xss')`,
  `[click](javascript:alert(1)) ![pixel](https://example.invalid/p.png)`,
  `@everyone <b>bold</b> | pipe | \`code\` **strong**`,
  `{{constructor.constructor('alert(1)')()}} __proto__`,
] as const;

const PAGE_TITLE = 'TestDrift · Playwright report verdicts in your browser';

interface HostileResult {
  error?: { message?: string };
}
interface HostileTest {
  annotations?: { type: string; description?: string }[];
  results: HostileResult[];
}
interface HostileSpec {
  title: string;
  tags?: string[];
  tests: HostileTest[];
}
interface HostileSuite {
  specs?: HostileSpec[];
  suites?: HostileSuite[];
}

function specsOf(suites: HostileSuite[]): HostileSpec[] {
  return suites.flatMap((suite) => [...(suite.specs ?? []), ...specsOf(suite.suites ?? [])]);
}

/** The flaky fixture with a payload in every spec title, tag, annotation, and error message. */
function hostileReport(): string {
  const report = JSON.parse(readFixture('flaky.json')) as { suites: HostileSuite[] };
  for (const [index, spec] of specsOf(report.suites).entries()) {
    const payload = PAYLOADS[index % PAYLOADS.length] ?? '';
    spec.title = `${payload} #${String(index)}`;
    spec.tags = [...(spec.tags ?? []), `@<i>${String(index)}</i>`];
    for (const entry of spec.tests) {
      for (const annotation of entry.annotations ?? []) annotation.description = payload;
      for (const result of entry.results) {
        if (result.error !== undefined) result.error.message = payload;
      }
    }
  }
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** Elements and attributes that would show an injection. */
async function injectedMarkup(page: Page): Promise<{ title: string; images: (string | null)[]; scripts: (string | null)[]; handlers: string[] }> {
  return page.evaluate(() => ({
    title: document.title,
    images: [...document.images].map((image) => image.getAttribute('src')),
    scripts: [...document.scripts].map((script) => script.getAttribute('src')),
    handlers: [...document.querySelectorAll('*')].flatMap((element) =>
      [...element.attributes].filter((attribute) => attribute.name.startsWith('on')).map((attribute) => `${element.tagName}[${attribute.name}]`),
    ),
  }));
}

test.describe('untrusted input is shown as text', { tag: '@security' }, () => {
  test('report payloads in the Single run view', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('hostile.json');
    writeFileSync(file, hostileReport());
    const expected = cliVerdict({ report: file });

    await openAnalyzer(page);
    const scriptsBefore = (await injectedMarkup(page)).scripts;
    await chooseFile(page, 'Choose report file', file);
    await expect(page.getByTestId('source-label')).toHaveText('Showing: hostile.json');
    const table = page.getByRole('table');
    for (const payload of PAYLOADS) await expect(table).toContainText(payload);
    await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);
    expect(await injectedMarkup(page)).toEqual({ title: PAGE_TITLE, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
  });

  test('report payloads in the Compare view', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('hostile-pr.json');
    writeFileSync(file, hostileReport());
    const expected = cliVerdict({ report: file, baseline: path.join(REPORTS_DIR, 'healthy.json') });

    await openAnalyzer(page);
    const scriptsBefore = (await injectedMarkup(page)).scripts;
    await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
    await chooseFile(page, 'Choose baseline report', path.join(REPORTS_DIR, 'healthy.json'));
    await chooseFile(page, 'Choose PR report', file);
    await expect(page.getByTestId('compare-source')).toHaveText('Showing: healthy.json vs hostile-pr.json');
    // The changed rows of this pair carry the <script> and javascript: payloads.
    await expect(page.getByRole('table')).toContainText(PAYLOADS[1]);
    await expect(page.getByRole('table')).toContainText(PAYLOADS[3]);
    await expect.poll(() => exactText(page.getByTestId('md-compare'))).toBe(expected.markdown);
    expect(await injectedMarkup(page)).toEqual({ title: PAGE_TITLE, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
  });

  test('payloads in a scanned spec and in a policy key', async ({ page }) => {
    await openAnalyzer(page);
    const scriptsBefore = (await injectedMarkup(page)).scripts;

    await chooseFile(page, 'Import', {
      name: 'hostile.policy.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 1, [PAYLOADS[0]]: 1 })),
    });
    // Core's JSON path quotes the key, escaping its own quotes.
    await expect(page.getByRole('alert')).toContainText('Invalid policy at $["<img src=x onerror=\\"document.title=');

    await page.getByRole('tab', { name: 'Spec Scan (Lite)' }).click();
    await page.getByLabel('Spec source').fill(
      PAYLOADS.map((payload, index) => `test('${payload}', async ({ page }) => { await page.waitForTimeout(${String(index + 1)}00); });`).join('\n'),
    );
    await page.getByRole('button', { name: 'Scan spec' }).click();
    await expect(page.getByTestId('spec-summary')).toHaveText(`${String(PAYLOADS.length)} findings`);
    expect(await injectedMarkup(page)).toEqual({ title: PAGE_TITLE, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
  });
});
