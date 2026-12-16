#!/usr/bin/env node
// @ts-check
/**
 * gen-fixtures: runs examples/demo with `--reporter=json` once per scenario,
 * sanitizes each raw report with scripts/sanitize-fixture.mjs, and writes it to
 * fixtures/reports/<scenario>.json.
 *
 * This is a manual step, not part of CI. Fixtures are generated once and
 * committed; regenerate them only when the demo or the report format changes,
 * then review the diff. Requires Chromium: `npx playwright install chromium`.
 *
 * Every scenario is a real run; no durations or statuses are edited afterwards.
 *
 * Usage: node scripts/gen-fixtures.mjs [scenario ...]   (default: all)
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';
import { findLeaks, formatFixture, sanitizeReport } from './sanitize-fixture.mjs';

const DEMO_DIR = path.join(REPO_ROOT, 'examples', 'demo');
const OUTPUT_DIR = path.join(REPO_ROOT, 'fixtures', 'reports');

/**
 * @typedef {{
 *   name: string,
 *   description: string,
 *   env: Record<string, string>,
 *   args: string[],
 * }} Scenario
 */

/** @type {readonly Scenario[]} */
export const SCENARIOS = Object.freeze([
  {
    name: 'healthy',
    description: 'Default mode: 24 passed, 1 skipped with a ticket reason. Expected verdict: PASS.',
    env: {},
    args: [],
  },
  {
    name: 'flaky',
    description: 'Faults flaky, fail, skip: one test passes only on retry, one always fails, one is skipped without a reason. Expected verdict: FAIL.',
    env: { TESTDRIFT_FIXTURE_MODE: '1', TESTDRIFT_FAULTS: 'flaky,fail,skip' },
    args: [],
  },
  {
    name: 'slow',
    description: 'Fault slow: two pages take 32 s. Expected verdict: WARN (P95 above 30 s, no failures, no flaky tests).',
    env: { TESTDRIFT_FIXTURE_MODE: '1', TESTDRIFT_FAULTS: 'slow', TESTDRIFT_SLOW_MS: '32000' },
    args: [],
  },
  {
    name: 'empty',
    description: 'A tag filter that matches nothing: zero tests. Expected verdict: FAIL (empty run).',
    env: {},
    args: ['--grep', '@no-such-tag', '--pass-with-no-tests'],
  },
  {
    name: 'all-skipped',
    description: 'Fault skip, filtered to the two skipped tests (one without a reason). Expected verdict: FAIL (empty run, skipped without reason).',
    env: { TESTDRIFT_FIXTURE_MODE: '1', TESTDRIFT_FAULTS: 'skip' },
    args: ['--grep', 'footer|CSV'],
  },
  {
    name: 'compare-baseline',
    description: 'Default mode, the baseline of the compare pair. Expected verdict: PASS.',
    env: {},
    args: [],
  },
  {
    name: 'compare-pr',
    description: 'Same suite, fault slow with 2.5 s pages: PASS on its own, WARN against compare-baseline (P95 regression).',
    env: { TESTDRIFT_FIXTURE_MODE: '1', TESTDRIFT_FAULTS: 'slow', TESTDRIFT_SLOW_MS: '2500' },
    args: [],
  },
]);

/**
 * Runs one scenario and writes its sanitized fixture.
 * @param {Scenario} scenario
 * @param {string} workDir
 */
async function generate(scenario, workDir) {
  const rawFile = path.join(workDir, `${scenario.name}.raw.json`);
  const isWindows = process.platform === 'win32';
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, ...scenario.env, PLAYWRIGHT_JSON_OUTPUT_FILE: rawFile };
  delete env.CI;
  if (!('TESTDRIFT_FIXTURE_MODE' in scenario.env)) delete env.TESTDRIFT_FIXTURE_MODE;
  console.log(`gen-fixtures: ${scenario.name}: ${scenario.description}`);
  const run = spawnSync(isWindows ? 'npx.cmd' : 'npx', ['playwright', 'test', '--reporter=json', ...scenario.args], {
    cwd: DEMO_DIR,
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
    shell: isWindows,
  });
  if (run.error) throw run.error;
  console.log(`gen-fixtures: ${scenario.name}: playwright exited with ${String(run.status)}`);

  const raw = /** @type {unknown} */ (JSON.parse(await readFile(rawFile, 'utf8')));
  const text = formatFixture(sanitizeReport(raw, { root: DEMO_DIR }));
  const leaks = findLeaks(text);
  if (leaks.length > 0) throw new Error(`${scenario.name}: the sanitized report still contains ${leaks.join(', ')}`);
  const output = path.join(OUTPUT_DIR, `${scenario.name}.json`);
  await writeFile(output, text, 'utf8');
  console.log(`gen-fixtures: wrote ${path.relative(REPO_ROOT, output)}`);
}

async function main() {
  const requested = process.argv.slice(2);
  const unknown = requested.filter((name) => !SCENARIOS.some((scenario) => scenario.name === name));
  if (unknown.length > 0) {
    console.error(`Unknown scenario(s): ${unknown.join(', ')}. Known: ${SCENARIOS.map((scenario) => scenario.name).join(', ')}`);
    process.exitCode = 2;
    return;
  }
  const selected = requested.length === 0 ? SCENARIOS : SCENARIOS.filter((scenario) => requested.includes(scenario.name));
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'testdrift-fixtures-'));
  try {
    for (const scenario of selected) await generate(scenario, workDir);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (isMainModule(import.meta.url)) {
  await main();
}
