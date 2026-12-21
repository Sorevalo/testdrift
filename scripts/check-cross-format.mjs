#!/usr/bin/env node
// @ts-check
/**
 * check-cross-format: runs the built CLI with `--format md` on the JSON and
 * the HTML report of one Playwright run and checks that both give the same
 * exit code and byte-identical Markdown, except the worker-restarts row,
 * which an HTML report cannot fill (AGENTS.md §7.2). In CI this checks real,
 * unmodified Playwright HTML output, viewer included, on every demo run.
 *
 * Usage: node scripts/check-cross-format.mjs [<json report> <html report file or directory>]
 * Defaults to the demo's playwright-report/report.json and playwright-report/html.
 * Exits 1 when the outputs differ and 2 when the CLI cannot be run.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';

export const CLI = path.join(REPO_ROOT, 'packages', 'cli', 'dist', 'cli.js');
export const DEFAULT_JSON_REPORT = path.join(REPO_ROOT, 'examples', 'demo', 'playwright-report', 'report.json');
export const DEFAULT_HTML_REPORT = path.join(REPO_ROOT, 'examples', 'demo', 'playwright-report', 'html');

export const WORKER_RESTARTS_ROW = '| Worker restarts (usually after failures) |';
export const HTML_WORKER_RESTARTS_ROW = `${WORKER_RESTARTS_ROW} n/a (not recorded in HTML reports) |`;

/**
 * Compares the Markdown of a JSON report with the Markdown of the HTML report
 * of the same run. Returns the differences as messages; empty when they agree.
 *
 * @param {string} jsonMarkdown
 * @param {string} htmlMarkdown
 * @returns {string[]}
 */
export function compareMarkdown(jsonMarkdown, htmlMarkdown) {
  const jsonLines = jsonMarkdown.split('\n');
  const htmlLines = htmlMarkdown.split('\n');
  const problems = [];
  if (jsonLines.length !== htmlLines.length) {
    problems.push(`The JSON Markdown has ${String(jsonLines.length)} lines and the HTML Markdown ${String(htmlLines.length)}.`);
  }
  const workerRows = jsonLines.filter((line) => line.startsWith(WORKER_RESTARTS_ROW)).length;
  if (workerRows !== 1) problems.push(`The JSON Markdown has ${String(workerRows)} worker-restarts rows instead of 1.`);
  const count = Math.min(jsonLines.length, htmlLines.length);
  for (let index = 0; index < count; index++) {
    const jsonLine = jsonLines[index] ?? '';
    const htmlLine = htmlLines[index] ?? '';
    if (jsonLine.startsWith(WORKER_RESTARTS_ROW)) {
      if (htmlLine !== HTML_WORKER_RESTARTS_ROW) problems.push(`Line ${String(index + 1)}: expected ${JSON.stringify(HTML_WORKER_RESTARTS_ROW)} in the HTML Markdown, found ${JSON.stringify(htmlLine)}.`);
    } else if (jsonLine !== htmlLine) {
      problems.push(`Line ${String(index + 1)} differs: JSON ${JSON.stringify(jsonLine)}, HTML ${JSON.stringify(htmlLine)}.`);
    }
  }
  return problems;
}

/**
 * @param {string} report
 * @returns {{ status: number | null; stdout: string; stderr: string }}
 */
function runCli(report) {
  const result = spawnSync(process.execPath, [CLI, 'check', '--report', report, '--format', 'md'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', NO_COLOR: '1' } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * @param {readonly string[]} args
 * @returns {number}
 */
export function main(args) {
  if (args.length !== 0 && args.length !== 2) {
    console.error('Usage: node scripts/check-cross-format.mjs [<json report> <html report file or directory>]');
    return 2;
  }
  const [jsonReport = DEFAULT_JSON_REPORT, htmlReport = DEFAULT_HTML_REPORT] = args;
  if (!existsSync(CLI)) {
    console.error(`check-cross-format: ${CLI} is missing; run "npm run build" first.`);
    return 2;
  }
  const json = runCli(jsonReport);
  const html = runCli(htmlReport);
  for (const [name, result] of /** @type {const} */ ([['JSON', json], ['HTML', html]])) {
    if (result.status !== 0 && result.status !== 1) {
      console.error(`check-cross-format: the CLI failed on the ${name} report (exit code ${String(result.status)}):\n${result.stderr}`);
      return 2;
    }
  }
  const problems = compareMarkdown(json.stdout, html.stdout);
  if (json.status !== html.status) problems.unshift(`Exit codes differ: ${String(json.status)} for JSON, ${String(html.status)} for HTML.`);
  if (problems.length > 0) {
    console.error(`check-cross-format: the JSON and HTML reports disagree:\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
    return 1;
  }
  const verdict = json.stdout.split('\n', 1)[0] ?? '';
  console.log(`check-cross-format: OK. JSON and HTML give the same Markdown except the worker-restarts row (${verdict.replace(/^## /u, '')}, exit code ${String(json.status)}).`);
  return 0;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
