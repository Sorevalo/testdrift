#!/usr/bin/env node
// @ts-check
/**
 * gen-showcase: writes fixtures/showcase/, the run that shows what the report
 * viewer can do. It is the web app's first sample and the input of the
 * viewer's own tests:
 *
 * - `index.html` + `data/`: an HTML report of examples/demo in two projects
 *   with several deliberate faults, including error texts, steps, console
 *   output, and screenshots of the last failed attempts;
 * - `baseline.html`: the same suite without faults;
 * - `history.json`: eight earlier runs with other faults, and this one;
 * - `small/`: the same screenshots as small WebP files. The web app has them
 *   built in, so that its example causes no request.
 *
 * Every file comes from real runs. Unlike the other fixtures, errors and steps
 * are kept in full, so the sanitizer here cleans them with the same rules:
 * demo paths become `/work/demo`, URL origins are removed, and findLeaks()
 * must find nothing. Start times are moved to fixed days.
 *
 * This is a manual step, not part of CI, like gen-fixtures.mjs. It needs the
 * built packages (`npm run build`) and Chromium.
 *
 * Usage: node scripts/gen-showcase.mjs [--small]
 *   --small only writes small/ again, from data/
 */
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { buildHtmlReport, decodeHtmlReport } from './lib/html-report.mjs';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';
import { FIXTURE_ROOT, findLeaks, htmlReportEntryTexts } from './sanitize-fixture.mjs';

const DEMO_DIR = path.join(REPO_ROOT, 'examples', 'demo');
export const SHOWCASE_DIR = path.join(REPO_ROOT, 'fixtures', 'showcase');

/** Faults per run, oldest first. The last one becomes the showcase, the first one its baseline. */
const RUNS = [
  { day: 1, faults: '' },
  { day: 2, faults: 'flaky' },
  { day: 3, faults: '' },
  { day: 4, faults: 'flaky,shipping' },
  { day: 5, faults: 'flaky' },
  { day: 8, faults: 'shipping' },
  { day: 9, faults: 'flaky,overlay' },
  { day: 10, faults: 'overlay' },
  { day: 11, faults: 'flaky,fail,skip,outage,overlay,shipping,slow' },
];

/** @typedef {Record<string, any>} Json */

/** @param {number} day */
const startOf = (day) => Date.UTC(2026, 11, day, 9, 0, 0);

/** @param {string} text */
function clean(text) {
  const roots = [path.join(DEMO_DIR, 'tests'), DEMO_DIR];
  let result = text;
  for (const root of roots) result = result.split(root).join(root === DEMO_DIR ? FIXTURE_ROOT : `${FIXTURE_ROOT}/tests`);
  return result.replace(/\bhttps?:\/\/(?:127\.0\.0\.1|localhost):\d+/g, '');
}

/**
 * @param {Json} step
 * @param {number} shift
 * @returns {Json}
 */
function cleanStep(step, shift) {
  return {
    title: clean(step.title),
    ...(step.subtitle === undefined ? {} : { subtitle: clean(step.subtitle) }),
    startTime: new Date(Date.parse(step.startTime) + shift).toISOString(),
    duration: step.duration,
    steps: step.steps.map((/** @type {Json} */ child) => cleanStep(child, shift)),
    attachments: [],
    ...(step.location === undefined ? {} : { location: step.location }),
    ...(step.error === undefined ? {} : { error: clean(step.error) }),
    count: step.count,
    skipped: step.skipped,
  };
}

/**
 * Keeps everything the viewer shows and drops the rest.
 * @param {string} text the raw index.html
 * @param {number} day
 * @returns {{ html: string, screenshots: string[] }}
 */
function cleanReport(text, day) {
  const entries = /** @type {Map<string, Json>} */ (decodeHtmlReport(text));
  const report = /** @type {Json} */ (entries.get('report.json'));
  const shift = startOf(day) - report['startTime'];
  /** @type {string[]} */
  const screenshots = [];
  const files = [...entries].filter(([name]) => name !== 'report.json').map(([, file]) => ({
    fileId: file['fileId'],
    fileName: file['fileName'],
    tests: file['tests'].map((/** @type {Json} */ test) => ({
      testId: test['testId'],
      title: test['title'],
      projectName: test['projectName'],
      location: test['location'],
      duration: test['duration'],
      annotations: test['annotations'].map((/** @type {Json} */ note) => ({ type: note['type'], ...(note['description'] === undefined ? {} : { description: note['description'] }) })),
      tags: test['tags'],
      outcome: test['outcome'],
      path: test['path'],
      ok: test['ok'],
      results: test['results'].map((/** @type {Json} */ result, /** @type {number} */ index) => ({
        duration: result['duration'],
        startTime: new Date(Date.parse(result['startTime']) + shift).toISOString(),
        retry: result['retry'],
        steps: result['steps'].map((/** @type {Json} */ step) => cleanStep(step, shift)),
        errors: result['errors'].map((/** @type {Json} */ error) => ({ message: clean(error['message']) })),
        status: result['status'],
        annotations: [],
        attachments: result['attachments'].flatMap((/** @type {Json} */ attachment) => {
          // One screenshot per failed test keeps the fixture small.
          if (attachment['contentType'] !== 'image/png' || index !== test['results'].length - 1) return [];
          screenshots.push(attachment['path']);
          return [{ name: attachment['name'], contentType: 'image/png', path: attachment['path'] }];
        }),
        workerIndex: result['workerIndex'],
      })),
    })),
  }));
  const html = buildHtmlReport(
    {
      metadata: { actualWorkers: report['metadata']?.actualWorkers },
      startTime: startOf(day),
      duration: report['duration'],
      files: report['files'].map((/** @type {Json} */ file) => ({ fileId: file['fileId'], fileName: file['fileName'], tests: [], stats: file['stats'] })),
      projectNames: report['projectNames'],
      stats: report['stats'],
      errors: [],
      options: {},
      machines: [],
    },
    files.map((file) => ({ fileId: file.fileId, value: file })),
  );
  return { html, screenshots };
}

/**
 * Runs the demo once and returns the folder of its raw HTML report.
 * @param {string} faults
 * @param {string} workDir
 */
function runDemo(faults, workDir) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, TESTDRIFT_SHOWCASE: '1', TESTDRIFT_FIXTURE_MODE: '1', TESTDRIFT_FAULTS: faults === '' ? 'none' : faults, TESTDRIFT_SLOW_MS: '2400', PLAYWRIGHT_HTML_OUTPUT_DIR: workDir, PLAYWRIGHT_HTML_OPEN: 'never' };
  delete env['CI'];
  const run = spawnSync('npx', ['playwright', 'test', '--reporter=html', '--output', path.join(workDir, '..', 'results')], { cwd: DEMO_DIR, env, stdio: ['ignore', 'ignore', 'inherit'] });
  if (run.error) throw run.error;
  return run.status;
}

/** Size and quality at which text in the screenshots is still easy to read. */
const SMALL_SCALE = 0.75;
const SMALL_QUALITY = 0.3;

/** Writes every screenshot of data/ to small/ as WebP. The browser that the demo runs in does the encoding. */
async function writeSmallPictures() {
  const from = path.join(SHOWCASE_DIR, 'data');
  const to = path.join(SHOWCASE_DIR, 'small');
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const name of (await readdir(from)).sort()) {
      const source = `data:image/png;base64,${(await readFile(path.join(from, name))).toString('base64')}`;
      const small = await page.evaluate(
        async ({ source, scale, quality }) => {
          // This function runs in the page; the scripts are checked without browser types.
          const { Image, document } = /** @type {any} */ (globalThis);
          const picture = new Image();
          picture.src = source;
          await picture.decode();
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(picture.naturalWidth * scale);
          canvas.height = Math.round(picture.naturalHeight * scale);
          const context = canvas.getContext('2d');
          if (context === null) throw new Error('no canvas');
          context.imageSmoothingQuality = 'high';
          context.drawImage(picture, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/webp', quality);
        },
        { source, scale: SMALL_SCALE, quality: SMALL_QUALITY },
      );
      await writeFile(path.join(to, name.replace(/\.png$/, '.webp')), Buffer.from(small.replace(/^data:image\/webp;base64,/, ''), 'base64'));
    }
  } finally {
    await browser.close();
  }
  console.log(`gen-showcase: wrote ${path.relative(REPO_ROOT, to)}`);
}

async function main() {
  if (process.argv.includes('--small')) {
    await writeSmallPictures();
    return;
  }
  const core = await import(path.join(REPO_ROOT, 'packages', 'core', 'dist', 'index.js'));
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'testdrift-showcase-'));
  let history = core.EMPTY_HISTORY;
  await rm(SHOWCASE_DIR, { recursive: true, force: true });
  await mkdir(path.join(SHOWCASE_DIR, 'data'), { recursive: true });
  try {
    for (const [index, { day, faults }] of RUNS.entries()) {
      const rawDir = path.join(workDir, String(index), 'html');
      const status = runDemo(faults, rawDir);
      const { html, screenshots } = cleanReport(await readFile(path.join(rawDir, 'index.html'), 'utf8'), day);
      const leaks = [...new Set([html, ...htmlReportEntryTexts(html)].flatMap((text) => findLeaks(text)))];
      if (leaks.length > 0) throw new Error(`run ${String(index + 1)}: the report still contains ${leaks.join(', ')}`);
      const analysis = core.analyzeReports({ reportText: html });
      history = core.addToHistory(history, analysis.current.run, { verdict: analysis.evaluation.verdict, label: `nightly ${String(index + 1)}` });
      console.log(`gen-showcase: run ${String(index + 1)} (${faults === '' ? 'no faults' : faults}): exit ${String(status)}, ${analysis.evaluation.verdict}`);
      if (index === 0) await writeFile(path.join(SHOWCASE_DIR, 'baseline.html'), html);
      if (index !== RUNS.length - 1) continue;
      await writeFile(path.join(SHOWCASE_DIR, 'index.html'), html);
      for (const file of new Set(screenshots)) await copyFile(path.join(rawDir, ...file.split('/')), path.join(SHOWCASE_DIR, ...file.split('/')));
    }
    await writeFile(path.join(SHOWCASE_DIR, 'history.json'), core.renderHistory(history));
    await writeSmallPictures();
    console.log(`gen-showcase: wrote ${path.relative(REPO_ROOT, SHOWCASE_DIR)}`);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (isMainModule(import.meta.url)) await main();
