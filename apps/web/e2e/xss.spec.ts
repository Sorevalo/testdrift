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
  chooseBaseline,
  chooseFile,
  cliVerdict,
  exactText,
  expect,
  openAnalyzer,
  openReport,
  readFixture,
  readHtmlPairFixture,
  showView,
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

const SITE_TITLE = 'Playwright report viewer online: open HTML or ZIP · TestDrift';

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

/** Every test title and error of the report, with all groups open. */
async function listText(page: Page): Promise<string> {
  await showView(page, 'Tests');
  await page.getByLabel('Group by').selectOption('none');
  return exactText(page.getByTestId('test-list'));
}

/** Opens every test that needs attention, where errors, tags, and annotations are shown in full. */
async function openEveryFailure(page: Page): Promise<string> {
  await page.getByRole('searchbox', { name: 'Search tests' }).fill('-status:passed');
  const detail = page.getByTestId('test-detail');
  let text = '';
  for (const row of await page.getByTestId('test-list').getByRole('listitem').getByRole('button').all()) {
    await row.click();
    await expect(detail).toHaveAttribute('aria-busy', 'false');
    text += await exactText(detail);
  }
  return text;
}

test.describe('untrusted input is shown as text', { tag: '@security' }, () => {
  for (const [format, name, build, baseline] of [
    ['a JSON', 'hostile.json', hostileReport, path.join(REPORTS_DIR, 'healthy.json')],
    ['an HTML', 'hostile.html', hostileHtmlReport, path.join(HTML_REPORTS_DIR, 'healthy.html')],
  ] as const) {
    test(`payloads in ${format} report`, async ({ page }, testInfo) => {
      const file = testInfo.outputPath(name);
      writeFileSync(file, build());
      const expected = cliVerdict({ report: file });

      await openAnalyzer(page);
      const scriptsBefore = (await injectedMarkup(page)).scripts;
      await openReport(page, file, name);
      await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);
      const shown = await listText(page);
      for (const payload of PAYLOADS) expect(shown).toContain(payload);
      expect(await openEveryFailure(page)).toContain('@<i>');
      for (const view of ['Timeline', 'Changes', 'History'] as const) await showView(page, view);
      expect(await injectedMarkup(page)).toEqual({ title: `FAIL · ${name}`, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
    });

    test(`payloads in ${format} report with a baseline`, async ({ page }, testInfo) => {
      const file = testInfo.outputPath(name);
      writeFileSync(file, build());
      const expected = cliVerdict({ report: file, baseline });

      await openAnalyzer(page);
      const scriptsBefore = (await injectedMarkup(page)).scripts;
      await openReport(page, file, name);
      await chooseBaseline(page, baseline, path.basename(baseline));
      await expect.poll(() => exactText(page.getByTestId('md-output'))).toBe(expected.markdown);
      await showView(page, 'Changes');
      const changed = await exactText(page.getByTestId('change-list'));
      expect(PAYLOADS.filter((payload) => changed.includes(payload)).length).toBeGreaterThan(0);
      expect(await injectedMarkup(page)).toEqual({ title: `FAIL · ${name}`, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
    });
  }

  test('payloads in a file name and in the error about an HTML report', async ({ page }) => {
    await openAnalyzer(page);
    const scriptsBefore = (await injectedMarkup(page)).scripts;
    const name = '<img src=x onerror=alert(1)>.html';
    await chooseFile(page, 'Choose files', { name, mimeType: 'text/html', buffer: Buffer.from(hostileHtmlReport(PAYLOADS[1])) });
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(JSON.stringify(PAYLOADS[1]));
    await expect(alert).toContainText('report.json › $.files[0].fileName');
    await openReport(page, { name, mimeType: 'text/html', buffer: Buffer.from(readHtmlPairFixture('healthy.html')) }, name);
    expect(await injectedMarkup(page)).toEqual({ title: `PASS · ${name}`, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
  });

  test('payloads in an address, a scanned spec, and a policy key', async ({ page }) => {
    await page.goto(`/#/tests?q=${encodeURIComponent(PAYLOADS[0])}&test=${encodeURIComponent(PAYLOADS[1])}`);
    await expect(page.getByRole('searchbox', { name: 'Search tests' })).toHaveValue(PAYLOADS[0]);
    await openAnalyzer(page);
    const scriptsBefore = (await injectedMarkup(page)).scripts;

    await page.getByRole('button', { name: 'Default policy' }).click();
    await chooseFile(page, 'Import', {
      name: 'hostile.policy.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 1, [PAYLOADS[0]]: 1 })),
    });
    // Core's JSON path quotes the key, escaping its own quotes.
    await expect(page.getByRole('alert')).toContainText('Invalid policy at $["<img src=x onerror=\\"document.title=');
    await page.keyboard.press('Escape');

    await page.getByRole('link', { name: 'Spec Scan' }).click();
    await page.getByLabel('Spec source').fill(
      PAYLOADS.map((payload, index) => `test('${payload}', async ({ page }) => { await page.waitForTimeout(${String(index + 1)}00); });`).join('\n'),
    );
    await page.getByRole('button', { name: 'Scan spec' }).click();
    await expect(page.getByTestId('spec-summary')).toHaveText(`${String(PAYLOADS.length)} findings`);
    expect(await injectedMarkup(page)).toEqual({ title: SITE_TITLE, images: ['/favicon.svg'], scripts: scriptsBefore, handlers: [] });
  });
});
