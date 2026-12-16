#!/usr/bin/env node
// @ts-check
/**
 * gen-large-report: writes a synthetic Playwright JSON report with 20,000
 * tests to bench-results/large-report.json (not committed) for `npm run bench`.
 *
 * The report is generated, not recorded: a seeded PRNG spreads tests over
 * files, describe blocks, two projects, statuses, retries, and parallel slots
 * so that every code path of the analyzer runs. The same seed always produces
 * the same bytes.
 *
 * Usage: node scripts/gen-large-report.mjs [--tests 20000] [--out bench-results/large-report.json]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';

export const DEFAULT_TEST_COUNT = 20_000;
export const DEFAULT_OUTPUT = path.join(REPO_ROOT, 'bench-results', 'large-report.json');
const PROJECTS = ['chromium', 'firefox'];
const PARALLEL_SLOTS = 8;
const SPECS_PER_FILE = 50;

/**
 * Seeded PRNG (mulberry32).
 * @param {number} seed
 */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds the report object.
 * @param {number} testCount number of tests (spec × project pairs)
 * @param {number} [seed]
 */
export function buildLargeReport(testCount, seed = 20_000) {
  const random = seededRandom(seed);
  const duration = () => Math.round(50 + random() * random() * 4000);
  const specCount = Math.ceil(testCount / PROJECTS.length);
  const fileCount = Math.ceil(specCount / SPECS_PER_FILE);
  let workerIndex = PARALLEL_SLOTS;
  let made = 0;
  const totals = { expected: 0, skipped: 0, unexpected: 0, flaky: 0 };
  /** @type {unknown[]} */
  const suites = [];

  for (let fileIndex = 0; fileIndex < fileCount && made < testCount; fileIndex++) {
    const file = `area-${String(fileIndex % 20).padStart(2, '0')}/feature-${String(fileIndex).padStart(4, '0')}.spec.ts`;
    /** @type {unknown[]} */
    const describes = [];
    for (let groupIndex = 0; groupIndex < SPECS_PER_FILE / 10 && made < testCount; groupIndex++) {
      /** @type {unknown[]} */
      const specs = [];
      for (let specIndex = 0; specIndex < 10 && made < testCount; specIndex++) {
        const id = `${String(fileIndex).padStart(4, '0')}${String(groupIndex)}${String(specIndex)}`;
        /** @type {unknown[]} */
        const tests = [];
        for (const projectName of PROJECTS) {
          if (made >= testCount) break;
          made++;
          const roll = random();
          const parallelIndex = Math.floor(random() * PARALLEL_SLOTS);
          /** @type {{ status: string, results: Record<string, unknown>[], annotations: Record<string, unknown>[] }} */
          let test;
          const attempt = (/** @type {string} */ status, /** @type {number} */ retry) => ({
            workerIndex: retry === 0 ? parallelIndex : workerIndex++,
            parallelIndex,
            status,
            duration: status === 'skipped' ? 0 : duration(),
            retry,
            annotations: [],
            ...(status === 'failed' ? { error: { message: `Error: expected the order total to be visible (case ${id})` } } : {}),
          });
          if (roll < 0.02) {
            test = { status: 'skipped', results: [attempt('skipped', 0)], annotations: roll < 0.015 ? [{ type: 'skip', description: `DEMO-${id}` }] : [{ type: 'skip' }] };
            totals.skipped++;
          } else if (roll < 0.03) {
            test = { status: 'flaky', results: [attempt('failed', 0), attempt('passed', 1)], annotations: [] };
            totals.flaky++;
          } else if (roll < 0.035) {
            test = { status: 'unexpected', results: [attempt('failed', 0), attempt('failed', 1)], annotations: [] };
            totals.unexpected++;
          } else {
            test = { status: 'expected', results: [attempt('passed', 0)], annotations: [] };
            totals.expected++;
          }
          tests.push({ timeout: 30_000, annotations: test.annotations, expectedStatus: 'passed', projectId: projectName, projectName, results: test.results, status: test.status });
        }
        specs.push({ title: `handles case ${id}`, ok: true, tags: random() < 0.2 ? ['critical'] : ['regression'], tests, id, file, line: 10 + specIndex * 8, column: 5 });
      }
      describes.push({ title: `group ${String(groupIndex)}`, file, line: 5 + groupIndex * 90, column: 6, specs });
    }
    suites.push({ title: file, file, column: 0, line: 0, specs: [], suites: describes });
  }

  return {
    config: { rootDir: '/work/large/tests', version: '1.65.1', workers: PARALLEL_SLOTS, shard: null, projects: PROJECTS.map((name) => ({ id: name, name, retries: 1 })) },
    suites,
    errors: [],
    stats: { startTime: '2026-01-01T00:00:00.000Z', duration: 1_800_000, ...totals },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const countIndex = args.indexOf('--tests');
  const outIndex = args.indexOf('--out');
  const count = countIndex === -1 ? DEFAULT_TEST_COUNT : Number(args[countIndex + 1]);
  const out = outIndex === -1 ? DEFAULT_OUTPUT : path.resolve(args[outIndex + 1] ?? '');
  if (!Number.isInteger(count) || count < 1) throw new Error('--tests needs a positive whole number');
  const text = `${JSON.stringify(buildLargeReport(count))}\n`;
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, text);
  console.log(`Wrote ${path.relative(REPO_ROOT, out)}: ${String(count)} tests, ${String(text.length)} characters.`);
}

if (isMainModule(import.meta.url)) await main();
