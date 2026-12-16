#!/usr/bin/env node
// @ts-check
/**
 * check-licenses: npm packs only the LICENSE inside a package directory, so
 * every packages/* directory holds a byte-identical copy of the root LICENSE
 * (AGENTS.md §2). Exits 1 when a copy is missing or differs.
 *
 * Usage: node scripts/check-licenses.mjs
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT, isMainModule } from './lib/workspace.mjs';

/**
 * Compares each package's LICENSE with the root LICENSE.
 * @param {Buffer} rootLicense
 * @param {{ dir: string, license: Buffer | null }[]} packages
 * @returns {string[]} problems
 */
export function findLicenseProblems(rootLicense, packages) {
  /** @type {string[]} */
  const problems = [];
  for (const { dir, license } of packages) {
    if (license === null) problems.push(`${dir}/LICENSE is missing`);
    else if (!license.equals(rootLicense)) problems.push(`${dir}/LICENSE differs from the root LICENSE`);
  }
  return problems;
}

async function main() {
  const rootLicense = await readFile(path.join(REPO_ROOT, 'LICENSE'));
  const entries = await readdir(path.join(REPO_ROOT, 'packages'), { withFileTypes: true });
  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const packages = await Promise.all(
    dirs.map(async (dir) => {
      try {
        return { dir, license: await readFile(path.join(REPO_ROOT, dir, 'LICENSE')) };
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { dir, license: null };
        throw error;
      }
    }),
  );
  const problems = findLicenseProblems(rootLicense, packages);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`error: ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(`check-licenses: ${dirs.join(', ')} match the root LICENSE.`);
}

if (isMainModule(import.meta.url)) {
  await main();
}
