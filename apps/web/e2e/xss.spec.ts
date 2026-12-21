// XSS fuzzing: markup and Markdown in report titles, tags, annotations, and
// error messages, in a spec, and in a policy key is shown as text. Nothing is
// injected, no dialog opens, and the CSP reports no violation (the guard
// fixture checks the last two in every test).
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { buildHtmlReport, decodeHtmlReport } from '../../../scripts/lib/html-report.mjs';
import {
  HTML_REPORTS_DIR,
  REPORTS_DIR,
  chooseFile,
  cliVerdict,
  exactText,
  expect,
  openAnalyzer,
  readFixture,
  readHtmlPairFixture,
  test,
} from './support/fixtures.js';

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

interface HostileHtmlTest {
  title: string;
  path: string[];
  tags: string[];
  annotations: { type: string; description?: string }[];
  results: { errors: { message?: string }[] }[];
}
interface HostileHtmlEntry {
  fileId: string;
  fileName: string;
  tests: HostileHtmlTest[];
}
interface HostileHtmlIndex {
  metadata: Record<string, unknown>;
  files: { fileId: string; fileName: string }[];
}

/**
 * The flaky HTML fixture with a payload in every test title, describe title,
 * tag, annotation, and error message, and in the metadata that is never read.
 * With `renamed`, `report.json` also names its first spec file differently
 * from that file's entry, which core rejects with a message quoting the name.
 */
function hostileHtmlReport(renamed?: string): string {
  const decoded = decodeHtmlReport(readHtmlPairFixture('flaky.html'));
  const index = decoded.get('report.json') as HostileHtmlIndex;
  index.metadata = { gitCommit: { subject: PAYLOADS[1] } };
  const entries = [...decoded].filter(([name]) => name !== 'report.json').map(([, value]) => value as HostileHtmlEntry);
  for (const [position, entry] of entries.flatMap((file) => file.tests).entries()) {
    const payload = PAYLOADS[position % PAYLOADS.length] ?? '';
    entry.title = `${payload} #${String(position)}`;
    entry.path = [...entry.path, payload];
    entry.tags = [...entry.tags, `@<i>${String(position)}</i>`];
    for (const annotation of entry.annotations) annotation.description = payload;
    for (const error of entry.results.flatMap((result) => result.errors)) error.message = payload;
  }
  if (renamed !== undefined) {
    const file = entries.find((entry) => entry.fileId === index.files[0]?.fileId);
    if (file === undefined) throw new Error('The fixture has no spec file');
    file.fileName = renamed;
  }
  return buildHtmlReport(
    index,
    entries.map((entry) => ({ fileId: entry.fileId, value: entry })),
  );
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

  test('payloads in an HTML report in the Single run view', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('hostile.html');
    writeFileSync(file, hostileHtmlReport());
    const expected = cliVerdict({ report: file });

    await openAnalyzer(page);
    const scriptsBefore = (await injectedMarkup(page)).scripts;
    await chooseFile(page, 'Choose report file', file);
    await expect(page.getByTestId('source-label')).toHaveText('Showing: hostile.html');
    const table = page.getByRole('table');
    for (const payload of PAYLOADS) await expect(table).toContainText(payload);
    await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);
    expect(await injectedMarkup(page)).toEqual({ title: PAGE_TITLE, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
  });

  test('payloads in an HTML report in the Compare view', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('hostile-pr.html');
    writeFileSync(file, hostileHtmlReport());
    const baseline = path.join(HTML_REPORTS_DIR, 'healthy.html');
    const expected = cliVerdict({ report: file, baseline });

    await openAnalyzer(page);
    const scriptsBefore = (await injectedMarkup(page)).scripts;
    await page.getByRole('tab', { name: 'Compare runs (baseline vs PR)' }).click();
    await chooseFile(page, 'Choose baseline report', baseline);
    await chooseFile(page, 'Choose PR report', file);
    await expect(page.getByTestId('compare-source')).toHaveText('Showing: healthy.html vs hostile-pr.html');
    // The changed rows of this pair carry some of the payloads, shown as text.
    const changed = await exactText(page.getByRole('table'));
    expect(PAYLOADS.filter((payload) => changed.includes(payload)).length).toBeGreaterThan(0);
    await expect.poll(() => exactText(page.getByTestId('md-compare'))).toBe(expected.markdown);
    expect(await injectedMarkup(page)).toEqual({ title: PAGE_TITLE, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
  });

  test('a payload in the error about an HTML report', async ({ page }) => {
    await openAnalyzer(page);
    const scriptsBefore = (await injectedMarkup(page)).scripts;
    await chooseFile(page, 'Choose report file', { name: 'hostile.html', mimeType: 'text/html', buffer: Buffer.from(hostileHtmlReport(PAYLOADS[1])) });
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(JSON.stringify(PAYLOADS[1]));
    await expect(alert).toContainText('report.json › $.files[0].fileName');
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
