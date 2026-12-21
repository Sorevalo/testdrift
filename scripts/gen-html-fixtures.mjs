#!/usr/bin/env node
// @ts-check
/**
 * gen-html-fixtures: writes the paired fixtures in fixtures/reports-html/.
 * Each scenario is one real run of examples/demo with `--reporter=json,html`,
 * so `<scenario>.json` and `<scenario>.html` describe the same tests. The JSON
 * report goes through sanitizeReport(), the HTML report through
 * sanitizeHtmlReport(), which keeps only the data block in a minimal shell
 * (Playwright's viewer is third-party code and is not committed).
 *
 * The `merged` scenario runs the demo as two shards with the blob reporter
 * and merges them with `merge-reports --reporter=json,html`.
 *
 * This is a manual step, not part of CI, like gen-fixtures.mjs. Requires
 * Chromium: `npx playwright install chromium`.
 *
 * Usage: node scripts/gen-html-fixtures.mjs [scenario ...]   (default: all)
 */
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SCENARIOS } from './gen-fixtures.mjs';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';
import { findLeaks, formatFixture, htmlReportEntryTexts, sanitizeHtmlReport, sanitizeReport } from './sanitize-fixture.mjs';

const DEMO_DIR = path.join(REPO_ROOT, 'examples', 'demo');
export const OUTPUT_DIR = path.join(REPO_ROOT, 'fixtures', 'reports-html');

/**
 * @typedef {{
 *   name: string,
 *   description: string,
 *   env: Record<string, string>,
 *   args: string[],
 *   shards?: number,
 * }} HtmlScenario
 */

/**
 * A scenario of gen-fixtures.mjs by name, so one name means the same run in both fixture sets.
 * @param {string} name
 * @returns {HtmlScenario}
 */
function shared(name) {
  const scenario = SCENARIOS.find((entry) => entry.name === name);
  if (scenario === undefined) throw new Error(`gen-fixtures.mjs has no scenario ${name}`);
  return scenario;
}

/** @type {readonly HtmlScenario[]} */
export const HTML_SCENARIOS = Object.freeze([
  shared('healthy'),
  shared('flaky'),
  shared('empty'),
  shared('all-skipped'),
  shared('compare-baseline'),
  shared('compare-pr'),
  {
    name: 'merged',
    description: 'Faults flaky, fail, skip, run as two shards with the blob reporter, then merge-reports --reporter=json,html. Expected verdict: FAIL.',
    env: { TESTDRIFT_FIXTURE_MODE: '1', TESTDRIFT_FAULTS: 'flaky,fail,skip' },
    args: [],
    shards: 2,
  },
]);

/**
 * @param {HtmlScenario} scenario
 * @param {Record<string, string>} extra
 * @returns {NodeJS.ProcessEnv}
 */
function demoEnv(scenario, extra) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, ...scenario.env, ...extra };
  delete env.CI;
  if (!('TESTDRIFT_FIXTURE_MODE' in scenario.env)) delete env.TESTDRIFT_FIXTURE_MODE;
  return env;
}

/**
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @returns {number | null}
 */
function playwright(args, env) {
  const isWindows = process.platform === 'win32';
  const run = spawnSync(isWindows ? 'npx.cmd' : 'npx', ['playwright', ...args], {
    cwd: DEMO_DIR,
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
    shell: isWindows,
  });
  if (run.error) throw run.error;
  return run.status;
}

/**
 * Runs one scenario; returns the paths of the raw JSON report and HTML report.
 * @param {HtmlScenario} scenario
 * @param {string} workDir
 */
function runScenario(scenario, workDir) {
  const jsonFile = path.join(workDir, `${scenario.name}.raw.json`);
  const htmlDir = path.join(workDir, `${scenario.name}-html`);
  const outputs = { PLAYWRIGHT_JSON_OUTPUT_FILE: jsonFile, PLAYWRIGHT_HTML_OUTPUT_DIR: htmlDir, PLAYWRIGHT_HTML_OPEN: 'never' };
  if (scenario.shards === undefined) {
    const status = playwright(['test', '--reporter=json,html', ...scenario.args], demoEnv(scenario, outputs));
    console.log(`gen-html-fixtures: ${scenario.name}: playwright exited with ${String(status)}`);
  }
  return { jsonFile, htmlFile: path.join(htmlDir, 'index.html'), outputs };
}

/**
 * Runs the shards with the blob reporter and merges them into JSON and HTML.
 * @param {HtmlScenario & { shards: number }} scenario
 * @param {string} workDir
 */
async function runMerged(scenario, workDir) {
  const { jsonFile, htmlFile, outputs } = runScenario(scenario, workDir);
  const mergeDir = path.join(workDir, `${scenario.name}-blobs`);
  await mkdir(mergeDir, { recursive: true });
  for (let shard = 1; shard <= scenario.shards; shard++) {
    const blobDir = path.join(workDir, `${scenario.name}-blob-${String(shard)}`);
    const status = playwright(
      ['test', '--reporter=blob', `--shard=${String(shard)}/${String(scenario.shards)}`, ...scenario.args],
      demoEnv(scenario, { PLAYWRIGHT_BLOB_OUTPUT_DIR: blobDir }),
    );
    console.log(`gen-html-fixtures: ${scenario.name}: shard ${String(shard)}/${String(scenario.shards)} exited with ${String(status)}`);
    for (const name of await readdir(blobDir)) await cp(path.join(blobDir, name), path.join(mergeDir, name));
  }
  const status = playwright(['merge-reports', '--reporter=json,html', mergeDir], demoEnv(scenario, outputs));
  console.log(`gen-html-fixtures: ${scenario.name}: merge-reports exited with ${String(status)}`);
  return { jsonFile, htmlFile };
}

/**
 * @param {string} label
 * @param {readonly string[]} texts
 */
function assertNoLeaks(label, texts) {
  const leaks = [...new Set(texts.flatMap((text) => findLeaks(text)))];
  if (leaks.length > 0) throw new Error(`${label}: the sanitized report still contains ${leaks.join(', ')}`);
}

/**
 * Runs one scenario and writes its sanitized pair.
 * @param {HtmlScenario} scenario
 * @param {string} workDir
 */
async function generate(scenario, workDir) {
  console.log(`gen-html-fixtures: ${scenario.name}: ${scenario.description}`);
  const { jsonFile, htmlFile } =
    scenario.shards === undefined ? runScenario(scenario, workDir) : await runMerged({ ...scenario, shards: scenario.shards }, workDir);
  const raw = /** @type {unknown} */ (JSON.parse(await readFile(jsonFile, 'utf8')));
  const jsonText = formatFixture(sanitizeReport(raw, { root: DEMO_DIR }));
  const htmlText = sanitizeHtmlReport(await readFile(htmlFile, 'utf8'), { root: DEMO_DIR });
  assertNoLeaks(`${scenario.name}.json`, [jsonText]);
  assertNoLeaks(`${scenario.name}.html`, [htmlText, ...htmlReportEntryTexts(htmlText)]);
  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFile(path.join(OUTPUT_DIR, `${scenario.name}.json`), jsonText, 'utf8');
  await writeFile(path.join(OUTPUT_DIR, `${scenario.name}.html`), htmlText, 'utf8');
  console.log(`gen-html-fixtures: wrote fixtures/reports-html/${scenario.name}.json and .html`);
}

async function main() {
  const requested = process.argv.slice(2);
  const unknown = requested.filter((name) => !HTML_SCENARIOS.some((scenario) => scenario.name === name));
  if (unknown.length > 0) {
    console.error(`Unknown scenario(s): ${unknown.join(', ')}. Known: ${HTML_SCENARIOS.map((scenario) => scenario.name).join(', ')}`);
    process.exitCode = 2;
    return;
  }
  const selected = requested.length === 0 ? HTML_SCENARIOS : HTML_SCENARIOS.filter((scenario) => requested.includes(scenario.name));
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'testdrift-html-fixtures-'));
  try {
    for (const scenario of selected) await generate(scenario, workDir);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (isMainModule(import.meta.url)) {
  await main();
}
