#!/usr/bin/env node
// @ts-check
/**
 * bench: times the core pipeline on the 20,000-test reports from
 * gen-large-report.mjs, JSON and HTML (the same synthetic tests), and records
 * the result in bench-results/ (not committed). It also records the peak
 * resident memory of one analysis per format, each in a fresh process. It
 * asserts nothing: shared CI runners are too noisy for timing gates
 * (AGENTS.md §9).
 *
 * Usage: npm run bench   (builds core, generates the reports if missing)
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { DEFAULT_HTML_OUTPUT, DEFAULT_OUTPUT, DEFAULT_TEST_COUNT, buildLargeHtmlReport, buildLargeReport } from './gen-large-report.mjs';
import { REPO_ROOT } from './lib/workspace.mjs';

const RUNS = 7;
const CORE_ENTRY = path.join(REPO_ROOT, 'packages', 'core', 'dist', 'index.js');
const core = await import(pathToFileURL(CORE_ENTRY).href);

await mkdir(path.dirname(DEFAULT_OUTPUT), { recursive: true });
if (!existsSync(DEFAULT_OUTPUT)) await writeFile(DEFAULT_OUTPUT, `${JSON.stringify(buildLargeReport(DEFAULT_TEST_COUNT))}\n`);
if (!existsSync(DEFAULT_HTML_OUTPUT)) await writeFile(DEFAULT_HTML_OUTPUT, buildLargeHtmlReport(DEFAULT_TEST_COUNT));
const reportText = await readFile(DEFAULT_OUTPUT, 'utf8');
const htmlText = await readFile(DEFAULT_HTML_OUTPUT, 'utf8');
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

/**
 * Peak resident memory (MB) of a fresh Node process that reads a report and,
 * unless `readOnly`, analyzes it once.
 * @param {string} file
 * @param {boolean} readOnly
 */
function peakRssMb(file, readOnly) {
  const script = [
    `const core = await import(${JSON.stringify(pathToFileURL(CORE_ENTRY).href)});`,
    `const text = (await import('node:fs')).readFileSync(${JSON.stringify(file)}, 'utf8');`,
    readOnly ? '' : 'core.analyzeReports({ reportText: text });',
    'console.log(process.resourceUsage().maxRSS);',
  ].join('\n');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`peak memory probe failed: ${result.stderr}`);
  // maxRSS is in kilobytes.
  return Math.round(Number(result.stdout.trim()) / 1024);
}

const run = core.parsePlaywrightReport(reportText);
const htmlRun = core.parseReport(htmlText);
if (htmlRun.tests.length !== run.tests.length) throw new Error('The JSON and HTML reports do not hold the same tests');
const metrics = core.computeMetrics(run, options);
const evaluation = core.evaluatePolicy({ run, metrics, policy });
const comparison = core.compareRuns(run, run, options);
const problems = core.groupProblems(run);
const analysis = core.analyzeReports({ reportText, baselineText: reportText });

const stages = {
  parse: time(() => core.parsePlaywrightReport(reportText)),
  metrics: time(() => core.computeMetrics(run, options)),
  evaluate: time(() => core.evaluatePolicy({ run, metrics, policy })),
  compare: time(() => core.compareRuns(run, run, options)),
  problems: time(() => core.groupProblems(run)),
  markdown: time(() => core.renderMarkdown({ run, metrics, problems, evaluation, comparison })),
  'report model (for the viewer)': time(() => core.buildReportModel(analysis)),
  'analyze (whole pipeline, no baseline)': time(() => core.analyzeReports({ reportText })),
  'analyze (whole pipeline, with baseline)': time(() => core.analyzeReports({ reportText, baselineText: reportText })),
  'HTML: detect format': time(() => core.detectReportFormat(htmlText)),
  'HTML: parse (data block, archive, entries)': time(() => core.parseReport(htmlText)),
  'HTML: analyze (whole pipeline, no baseline)': time(() => core.analyzeReports({ reportText: htmlText })),
  'HTML: analyze (whole pipeline, with baseline)': time(() => core.analyzeReports({ reportText: htmlText, baselineText: htmlText })),
};

const peakMemoryMb = {
  'node + read JSON report': peakRssMb(DEFAULT_OUTPUT, true),
  'node + read and analyze JSON report': peakRssMb(DEFAULT_OUTPUT, false),
  'node + read HTML report': peakRssMb(DEFAULT_HTML_OUTPUT, true),
  'node + read and analyze HTML report': peakRssMb(DEFAULT_HTML_OUTPUT, false),
};

const record = {
  tests: run.tests.length,
  reportCharacters: reportText.length,
  htmlReportCharacters: htmlText.length,
  verdict: evaluation.verdict,
  htmlVerdict: core.analyzeReports({ reportText: htmlText }).evaluation.verdict,
  runsPerStage: RUNS,
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  cpu: `${os.cpus()[0]?.model ?? 'unknown'} × ${String(os.cpus().length)}`,
  stages,
  peakMemoryMb,
};

console.log(
  `TestDrift core bench: ${String(record.tests)} tests, JSON ${(record.reportCharacters / 1e6).toFixed(1)} M characters, HTML (minimal shell) ${(record.htmlReportCharacters / 1e6).toFixed(2)} M characters, ${record.node}, ${record.platform}`,
);
console.table(Object.fromEntries(Object.entries(stages).map(([name, value]) => [name, value])));
console.table(peakMemoryMb);
const out = path.join(REPO_ROOT, 'bench-results', 'bench.json');
await writeFile(out, `${JSON.stringify(record, null, 2)}\n`);
console.log(`Recorded in ${path.relative(REPO_ROOT, out)} (not committed; no assertion is made on these timings).`);
