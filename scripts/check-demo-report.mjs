#!/usr/bin/env node
// @ts-check
/**
 * check-demo-report: parses the JSON report of a fresh examples/demo run with
 * the built core and requires the PASS verdict. CI runs it after the demo in
 * default mode, so a Playwright report format change or a regression in the
 * clean demo fails the build. (Phase 3 replaces it with `testdrift check`.)
 *
 * Usage: node scripts/check-demo-report.mjs [report.json]
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT } from './lib/workspace.mjs';

const reportPath = path.resolve(process.argv[2] ?? path.join(REPO_ROOT, 'examples/demo/playwright-report/report.json'));
const { ParseError, analyzeReports } = await import('../packages/core/dist/index.js');

try {
  const analysis = analyzeReports({ reportText: await readFile(reportPath, 'utf8') });
  const { metrics } = analysis.current;
  console.log(`${analysis.evaluation.verdict}: ${String(metrics.total)} tests, ${String(metrics.executed)} executed, ${String(metrics.failed)} failed, ${String(metrics.flaky)} flaky, ${String(metrics.skipped)} skipped.`);
  if (analysis.evaluation.verdict !== 'PASS') {
    console.error(analysis.markdown);
    process.exitCode = 1;
  }
} catch (error) {
  if (!(error instanceof ParseError)) throw error;
  console.error(`check-demo-report: ${error.message}`);
  process.exitCode = 2;
}
