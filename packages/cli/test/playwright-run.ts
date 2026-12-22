// Real Playwright runs for the tests of the reporter. They need no browser.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { ReportModel, TestDetails } from '@sorevalo/testdrift-core';
import { REPO_ROOT } from './helpers.js';

/**
 * A new folder for a run: below the repository, so that Node finds
 * @playwright/test and this package. A configuration in it needs an output
 * folder of its own, because Playwright empties the default one.
 */
export function playwrightDir(): string {
  mkdirSync(path.join(REPO_ROOT, 'bench-results'), { recursive: true });
  return mkdtempSync(path.join(REPO_ROOT, 'bench-results', 'reporter-'));
}

export function runPlaywright(dir: string, configFile: string, ...args: string[]) {
  // Playwright sets FORCE_COLOR for its workers, and Node warns when NO_COLOR
  // is set too. Neither these nor the variables of a CI system, from which
  // Playwright reads commit data, may come from the outer test run.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CI|CI_.*|GITHUB_.*|GITLAB_.*|JENKINS_.*|NO_COLOR|FORCE_COLOR|DEBUG_COLORS)$/.test(name)));
  const result = spawnSync(process.execPath, [path.join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '--config', configFile, ...args], { cwd: dir, encoding: 'utf8', env });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Reads a generated page the way its own script does. */
export function readReportPage(folder: string): { model: ReportModel; details: TestDetails[] } {
  const html = readFileSync(path.join(folder, 'index.html'), 'utf8');
  const payload = JSON.parse(/id="testdrift-data">([^<]*)</.exec(html)?.[1] ?? '') as { model: string; details: string[] };
  const unpack = (block: string): unknown => JSON.parse(inflateRawSync(Buffer.from(block, 'base64')).toString('utf8'));
  return { model: unpack(payload.model) as ReportModel, details: payload.details.flatMap((block) => unpack(block) as TestDetails[]) };
}
