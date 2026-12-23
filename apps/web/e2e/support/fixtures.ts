// Shared e2e fixtures and helpers for the web app and for the page that the
// CLI writes. The `guard` fixture runs in every test: it
// records console errors and warnings, uncaught page errors, dialogs,
// Content-Security-Policy violations, and requests that leave the page's
// origin, open a connection, or ask the site for anything but the page
// itself, and fails the test if any of them happened.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Locator, type Page, type Request } from '@playwright/test';

export { expect };

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
export const REPORTS_DIR = path.join(REPO_ROOT, 'fixtures', 'reports');
/** Paired JSON and HTML reports of the same runs (Playwright's HTML reporter output, minimal shell). */
export const HTML_REPORTS_DIR = path.join(REPO_ROOT, 'fixtures', 'reports-html');
/** A real run with several problems, screenshots, a baseline, and a history. */
export const SHOWCASE_DIR = path.join(REPO_ROOT, 'fixtures', 'showcase');
const CLI = path.join(REPO_ROOT, 'packages', 'cli', 'dist', 'cli.js');

/** Request types that open a connection from script; the CSP forbids all of them. */
const CONNECTION_TYPES = new Set(['fetch', 'xhr', 'websocket', 'eventsource', 'ping']);

/** The guides, by their address. */
export const GUIDES = [
  '/guides/merge-playwright-reports',
  '/guides/open-playwright-report',
  '/guides/playwright-flaky-tests',
  '/guides/playwright-github-actions',
] as const;
/** Every page around the analyzer that search engines may show. */
export const STATIC_PAGES = ['/guides', ...GUIDES, '/privacy', '/reporter', '/terms'] as const;

/** What a page of the site consists of, next to its logo. Pictures of a report never come from the site. */
const PAGE_TYPES = new Set(['document', 'script', 'stylesheet']);
const LOGO = new Set(['/favicon.svg', '/favicon.png']);

/** A guide has pictures of its own; the analyzer has none. */
function isPictureOfGuide(request: Request): boolean {
  const page = new URL(request.frame().url()).pathname;
  return (page === '/reporter' || page.startsWith('/guides/')) && /^\/images\/[\w-]+\.png$/.test(new URL(request.url()).pathname);
}

function isPartOfSite(request: Request): boolean {
  const { protocol, pathname } = new URL(request.url());
  return !protocol.startsWith('http') || PAGE_TYPES.has(request.resourceType()) || LOGO.has(pathname) || isPictureOfGuide(request);
}

export interface Guard {
  /** Everything that went wrong so far; the test fails if it is not empty at the end. */
  readonly problems: string[];
  /** URL of every request the page and its Worker made, in order; `blob:` ones are read from memory. */
  readonly requests: string[];
  /** Returns the problems recorded so far and forgets them (for tests that cause one on purpose). */
  drain(): string[];
}

export const test = base.extend<{ guard: Guard }>({
  guard: [
    async ({ page, baseURL }, use) => {
      const origin = new URL(baseURL ?? 'http://127.0.0.1').origin;
      const problems: string[] = [];
      const requests: string[] = [];
      // Violations are reported through the console, which the listener below records.
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          console.error(`CSP violation: ${event.violatedDirective} blocked ${event.blockedURI}`);
        });
      });
      page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') problems.push(`console ${message.type()}: ${message.text()}`);
      });
      page.on('pageerror', (error) => {
        problems.push(`page error: ${error.message}`);
      });
      page.on('dialog', (dialog) => {
        problems.push(`dialog (${dialog.type()}): ${dialog.message()}`);
        void dialog.dismiss();
      });
      page.on('request', (request) => {
        const url = request.url();
        requests.push(url);
        // A page from disk may only load files next to it; `file:` has the origin "null".
        if (new URL(url).origin !== (url.startsWith('file:') ? 'null' : origin)) problems.push(`request to another origin: ${url}`);
        if (CONNECTION_TYPES.has(request.resourceType())) problems.push(`${request.resourceType()} request: ${url}`);
        if (!isPartOfSite(request)) problems.push(`${request.resourceType()} request to the site: ${url}`);
      });
      await use({
        problems,
        requests,
        drain: () => problems.splice(0),
      });
      expect(problems, 'console errors, CSP violations, dialogs, or connections').toEqual([]);
    },
    { auto: true },
  ],
});

function sortedFiles(directory: string, extension: string): string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(extension))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** File names of every committed JSON report fixture, sorted. */
export function reportFixtures(): string[] {
  return sortedFiles(REPORTS_DIR, '.json');
}

/** File names of every committed HTML report fixture, sorted. */
export function htmlReportFixtures(): string[] {
  return sortedFiles(HTML_REPORTS_DIR, '.html');
}

export function readFixture(name: string): string {
  return readFileSync(path.join(REPORTS_DIR, name), 'utf8');
}

/** A file of fixtures/reports-html/, for example `flaky.html`. */
export function readHtmlPairFixture(name: string): string {
  return readFileSync(path.join(HTML_REPORTS_DIR, name), 'utf8');
}

export interface CliResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs the built CLI (`packages/cli/dist/cli.js`) with the given arguments. */
export function runCli(args: readonly string[]): CliResult {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** The CLI's verdict and Markdown for a report, optionally with a baseline and a policy. */
export function cliVerdict(options: { report: string; baseline?: string; policy?: string }): { verdict: string; markdown: string } {
  const extra = [
    ...(options.baseline === undefined ? [] : ['--baseline', options.baseline]),
    ...(options.policy === undefined ? [] : ['--policy', options.policy]),
  ];
  const json = runCli(['check', '--report', options.report, ...extra, '--format', 'json']);
  const markdown = runCli(['check', '--report', options.report, ...extra, '--format', 'md']);
  const parsed: unknown = JSON.parse(json.stdout);
  if (typeof parsed !== 'object' || parsed === null || !('verdict' in parsed) || typeof parsed.verdict !== 'string') {
    throw new Error(`Unexpected CLI JSON output: ${json.stdout.slice(0, 200)}`);
  }
  return { verdict: parsed.verdict, markdown: markdown.stdout };
}

/** The title of the open report: the main heading, except for an example, which stands below the start screen. */
export function reportTitle(page: Page, name: string): Locator {
  return page.getByRole('heading', { level: name.startsWith('Example report: ') ? 2 : 1, name, exact: true });
}

/** Opens the analyzer and waits until the example is judged and the policy is ready. */
export async function openAnalyzer(page: Page): Promise<void> {
  await page.goto('/');
  await expect(reportTitle(page, 'Example report: demo shop, nightly 9')).toBeVisible();
  await expect(page.getByTestId('export-policy')).toBeEnabled();
}

type Upload = string | string[] | { name: string; mimeType: string; buffer: Buffer };

/** Picks files, or a folder, through a button that opens the browser's file chooser. */
export async function chooseFile(page: Page, buttonName: string, file: Upload): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: buttonName, exact: true }).click();
  await (await chooser).setFiles(file);
}

/** Opens a report of one's own and waits until it is on screen under `name`. */
export async function openReport(page: Page, file: Upload, name: string): Promise<void> {
  await chooseFile(page, 'Choose files', file);
  await expect(reportTitle(page, name)).toBeVisible();
}

/** The showcase as Playwright leaves it on disk, screenshots included. */
export function reportFolder(parent: string, name = 'playwright-report'): string {
  const folder = path.join(parent, name);
  mkdirSync(folder, { recursive: true });
  cpSync(path.join(SHOWCASE_DIR, 'index.html'), path.join(folder, 'index.html'));
  cpSync(path.join(SHOWCASE_DIR, 'data'), path.join(folder, 'data'), { recursive: true });
  return folder;
}

/** Scrolls to the screenshot of the open test and waits until the browser has decoded it, whatever its address says. */
export async function expectScreenshot(page: Page): Promise<void> {
  const image = page.getByTestId('test-detail').getByRole('img', { name: 'screenshot' });
  await image.scrollIntoViewIfNeeded();
  await expect(image).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
}

export const VIEWS = ['Overview', 'Tests', 'Timeline', 'Changes', 'History'] as const;

/** Shows one of the views of the report. */
export async function showView(page: Page, name: (typeof VIEWS)[number]): Promise<void> {
  await page.getByRole('tab', { name }).click();
}

/** Compares the open report with another one. */
export async function chooseBaseline(page: Page, file: Upload, name: string): Promise<void> {
  await showView(page, 'Changes');
  await chooseFile(page, 'Choose the other report', file);
  await expect(page.getByTestId('baseline-label')).toHaveText(`compared with ${name}`);
  await showView(page, 'Overview');
}

export const THEMES = ['Night', 'Day'] as const;
export type ThemeName = (typeof THEMES)[number];

export async function useTheme(page: Page, theme: ThemeName): Promise<void> {
  const themeSwitch = page.getByRole('switch', { name: 'Night theme' });
  const night = (await themeSwitch.getAttribute('aria-checked')) === 'true';
  if (night !== (theme === 'Night')) await themeSwitch.click();
  await expect(themeSwitch).toHaveAttribute('aria-checked', String(theme === 'Night'));
}

/** What axe-core calls serious or critical, one line per rule. */
export async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => `${violation.id} (${String(violation.impact)}): ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
}

/**
 * Drags a file onto a drop zone: a real DataTransfer holding a real File goes
 * through dragenter, dragover, and drop, as when a file is dragged from the
 * desktop. (Playwright cannot drive an operating-system drag.) The MIME type
 * is `application/json` unless given, for example `text/html`.
 */
export async function dropFile(page: Page, zone: Locator, fileName: string, text: string, mimeType = 'application/json'): Promise<void> {
  const dataTransfer = await dragOver(page, zone, fileName, text, mimeType);
  await zone.dispatchEvent('drop', { dataTransfer });
}

/** The part of a drag before the file is let go. */
export async function dragOver(page: Page, zone: Locator, fileName: string, text: string, mimeType = 'application/json') {
  const dataTransfer = await page.evaluateHandle(
    ([name, content, type]) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([content], name, { type }));
      return transfer;
    },
    [fileName, text, mimeType] as const,
  );
  await zone.dispatchEvent('dragenter', { dataTransfer });
  await zone.dispatchEvent('dragover', { dataTransfer });
  return dataTransfer;
}

/**
 * The exact text of an element. Parity compares bytes, so this avoids
 * toHaveText(), which normalizes whitespace and drops the zero-width spaces
 * that the Markdown puts after "@". Wrap it in expect.poll() to retry.
 */
export async function exactText(locator: Locator): Promise<string> {
  return locator.evaluate((element) => element.textContent);
}

/** True when nothing on the page is wider than the viewport. */
export async function hasNoHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}
