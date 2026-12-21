// Shared e2e fixtures and helpers. The `guard` fixture runs in every test: it
// records console errors and warnings, uncaught page errors, dialogs,
// Content-Security-Policy violations, and requests that leave the page's
// origin or open a connection, and fails the test if any of them happened.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test as base, expect, type Locator, type Page } from '@playwright/test';

export { expect };

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
export const REPORTS_DIR = path.join(REPO_ROOT, 'fixtures', 'reports');
/** Paired JSON and HTML reports of the same runs (Playwright's HTML reporter output, minimal shell). */
export const HTML_REPORTS_DIR = path.join(REPO_ROOT, 'fixtures', 'reports-html');
const CLI = path.join(REPO_ROOT, 'packages', 'cli', 'dist', 'cli.js');

/** Request types that open a connection from script; the CSP forbids all of them. */
const CONNECTION_TYPES = new Set(['fetch', 'xhr', 'websocket', 'eventsource', 'ping']);

export interface Guard {
  /** Everything that went wrong so far; the test fails if it is not empty at the end. */
  readonly problems: string[];
  /** URL of every request the page and its Worker made, in order. */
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
        if (new URL(url).origin !== origin) problems.push(`request to another origin: ${url}`);
        if (CONNECTION_TYPES.has(request.resourceType())) problems.push(`${request.resourceType()} request: ${url}`);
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

/** Opens the analyzer and waits until the initial sample is judged and the policy editor is ready. */
export async function openAnalyzer(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('source-label')).toHaveText('Showing: Flaky sample report');
  await expect(page.getByRole('button', { name: 'Export' })).toBeEnabled();
}

/** Picks a file through a button that opens the browser's file chooser. */
export async function chooseFile(page: Page, buttonName: string, file: string | { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: buttonName, exact: true }).click();
  await (await chooser).setFiles(file);
}

/**
 * Drags a file onto a drop zone: a real DataTransfer holding a real File goes
 * through dragenter, dragover, and drop, as when a file is dragged from the
 * desktop. (Playwright cannot drive an operating-system drag.) The MIME type
 * is `application/json` unless given, for example `text/html`.
 */
export async function dropFile(page: Page, zone: Locator, fileName: string, text: string, mimeType = 'application/json'): Promise<void> {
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
  await zone.dispatchEvent('drop', { dataTransfer });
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
