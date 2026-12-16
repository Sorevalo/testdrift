#!/usr/bin/env node
// @ts-check
/**
 * check-release: stops a release before anything is published when any of the
 * three packages already has its version on the npm registry. npm versions
 * are immutable (AGENTS.md §3), so a re-run of release.yml must not publish
 * half of the packages again. A package or version the registry does not have
 * (E404) counts as unpublished; any other registry error fails the check.
 *
 * Usage: node scripts/check-release.mjs
 */
import { spawnSync } from 'node:child_process';
import { PUBLISHED_WORKSPACES, REPO_ROOT, isMainModule, loadPackages } from './lib/workspace.mjs';

/**
 * Reads the result of `npm view <name>@<version> version --json`.
 * @param {{ status: number | null, stdout: string, stderr: string }} result
 * @param {string} version
 * @returns {'published' | 'unpublished' | 'error'}
 */
export function interpretNpmView({ status, stdout, stderr }, version) {
  const output = stdout.trim();
  if (status === 0) {
    if (output === '') return 'unpublished';
    try {
      return JSON.parse(output) === version ? 'published' : 'error';
    } catch {
      return 'error';
    }
  }
  /** @type {unknown} */
  let parsed = null;
  try {
    parsed = JSON.parse(output);
  } catch {
    // Older npm versions print the error to stderr only.
  }
  const code =
    typeof parsed === 'object' && parsed !== null && 'error' in parsed && typeof parsed.error === 'object' && parsed.error !== null && 'code' in parsed.error
      ? parsed.error.code
      : null;
  if (code === 'E404' || /\bE404\b/.test(stderr)) return 'unpublished';
  return 'error';
}

async function main() {
  const { workspaces } = await loadPackages();
  const isWindows = process.platform === 'win32';
  /** @type {string[]} */
  const problems = [];
  for (const dir of PUBLISHED_WORKSPACES) {
    const { name, version } = workspaces.find((entry) => entry.dir === dir)?.json ?? {};
    if (typeof name !== 'string' || typeof version !== 'string') {
      problems.push(`${dir}/package.json has no name or version`);
      continue;
    }
    const result = spawnSync(isWindows ? 'npm.cmd' : 'npm', ['view', `${name}@${version}`, 'version', '--json'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      shell: isWindows,
    });
    if (result.error) throw result.error;
    const state = interpretNpmView({ status: result.status, stdout: result.stdout, stderr: result.stderr }, version);
    if (state === 'published') problems.push(`${name}@${version} is already on the registry; bump the version with scripts/sync-version.mjs`);
    else if (state === 'error') problems.push(`npm view ${name}@${version} failed:\n${result.stdout}${result.stderr}`);
    else console.log(`check-release: ${name}@${version} is not published yet.`);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`error: ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log('check-release: no package version exists on the registry yet.');
}

if (isMainModule(import.meta.url)) {
  await main();
}
