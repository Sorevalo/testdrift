#!/usr/bin/env node
// @ts-check
/**
 * bench: times the core pipeline on the 20,000-test report from
 * gen-large-report.mjs and records the result in bench-results/ (not
 * committed). It asserts nothing: shared CI runners are too noisy for timing
 * gates (AGENTS.md §9).
 *
 * Usage: npm run bench   (builds core, generates the report if missing)
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DEFAULT_OUTPUT, DEFAULT_TEST_COUNT, buildLargeReport } from './gen-large-report.mjs';
import { REPO_ROOT } from './lib/workspace.mjs';

const RUNS = 7;
const core = await import('../packages/core/dist/index.js');

if (!existsSync(DEFAULT_OUTPUT)) {
  await mkdir(path.dirname(DEFAULT_OUTPUT), { recursive: true });
  await writeFile(DEFAULT_OUTPUT, `${JSON.stringify(buildLargeReport(DEFAULT_TEST_COUNT))}\n`);
}
const reportText = await readFile(DEFAULT_OUTPUT, 'utf8');
const policy = core.DEFAULT_POLICY;
const options = { minSampleForPercentiles: policy.limits.minSampleForPercentiles };

/**
 * Times `action` RUNS times after one warm-up run.
 * @param {() => unknown} action
 */
function time(action) {
  action();
  /** @type {number[]} */
  const samples = [];
  for (let index = 0; index < RUNS; index++) {
    const start = performance.now();
    action();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const round = (/** @type {number} */ value) => Math.round(value * 10) / 10;
  return { medianMs: round(samples[Math.floor(RUNS / 2)] ?? 0), minMs: round(samples[0] ?? 0), maxMs: round(samples[RUNS - 1] ?? 0) };
}

const run = core.parsePlaywrightReport(reportText);
const metrics = core.computeMetrics(run, options);
const evaluation = core.evaluatePolicy({ run, metrics, policy });
const comparison = core.compareRuns(run, run, options);

const stages = {
  parse: time(() => core.parsePlaywrightReport(reportText)),
  metrics: time(() => core.computeMetrics(run, options)),
  evaluate: time(() => core.evaluatePolicy({ run, metrics, policy })),
  compare: time(() => core.compareRuns(run, run, options)),
  markdown: time(() => core.renderMarkdown({ metrics, evaluation, comparison })),
  'analyze (whole pipeline, no baseline)': time(() => core.analyzeReports({ reportText })),
  'analyze (whole pipeline, with baseline)': time(() => core.analyzeReports({ reportText, baselineText: reportText })),
};

const record = {
  tests: run.tests.length,
  reportCharacters: reportText.length,
  verdict: evaluation.verdict,
  runsPerStage: RUNS,
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  cpu: `${os.cpus()[0]?.model ?? 'unknown'} × ${String(os.cpus().length)}`,
  stages,
};

console.log(`TestDrift core bench: ${String(record.tests)} tests, ${(record.reportCharacters / 1e6).toFixed(1)} M characters, ${record.node}, ${record.platform}`);
console.table(Object.fromEntries(Object.entries(stages).map(([name, value]) => [name, value])));
const out = path.join(REPO_ROOT, 'bench-results', 'bench.json');
await writeFile(out, `${JSON.stringify(record, null, 2)}\n`);
console.log(`Recorded in ${path.relative(REPO_ROOT, out)} (not committed; no assertion is made on these timings).`);
