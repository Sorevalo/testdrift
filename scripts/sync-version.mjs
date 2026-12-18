#!/usr/bin/env node
// @ts-check
/**
 * sync-version: keeps the three published packages (core, eslint-plugin, cli)
 * on one version (AGENTS.md §2).
 *
 * Usage:
 *   node scripts/sync-version.mjs --check
 *     Verifies that the three packages have their npm names (PUBLISHED_NAMES
 *     in scripts/lib/workspace.mjs) and share one version, that every internal
 *     dependency pins exactly that version, that the three packages declare
 *     the same engines range, and that every version module (see
 *     VERSION_MODULES) holds that version.
 *   node scripts/sync-version.mjs <x.y.z>
 *     Sets the version of all three packages, rewrites the internal exact
 *     dependencies and the version modules, and updates the matching
 *     package-lock.json entries.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEPENDENCY_FIELDS, PUBLISHED_NAMES, PUBLISHED_WORKSPACES, REPO_ROOT, isMainModule, loadPackages } from './lib/workspace.mjs';

/** The engines range every published package declares (AGENTS.md §2). */
export const PUBLISHED_ENGINES = '^22.13.0 || >=24';

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;

/**
 * Source files that carry the package version for runtime use, as one line
 * `export const VERSION = '<x.y.z>';` (the ESLint plugin's `meta.version` and
 * the CLI's `--version`).
 */
export const VERSION_MODULES = Object.freeze(['packages/eslint-plugin/src/version.ts', 'packages/cli/src/version.ts']);
const VERSION_CONSTANT = /^export const VERSION = '([^'\n]*)';$/m;

/**
 * @typedef {import('./lib/workspace.mjs').PackageEntry} PackageEntry
 * @typedef {import('./lib/workspace.mjs').PackageJson} PackageJson
 */

/**
 * True for a valid release version (`x.y.z`, optionally with a prerelease tag).
 * @param {string} version
 */
export function isValidVersion(version) {
  return VERSION_PATTERN.test(version);
}

/**
 * Finds the published workspaces, in publish order.
 * @param {PackageEntry[]} workspaces
 * @returns {{ published: PackageEntry[], problems: string[] }}
 */
function findPublished(workspaces) {
  /** @type {PackageEntry[]} */
  const published = [];
  /** @type {string[]} */
  const problems = [];
  for (const dir of PUBLISHED_WORKSPACES) {
    const entry = workspaces.find((ws) => ws.dir === dir);
    if (entry) published.push(entry);
    else problems.push(`${dir}/package.json is missing`);
  }
  return { published, problems };
}

/**
 * Lists every inconsistency between the published packages and the internal
 * dependency pins of all workspaces and the root package.
 * @param {{ root: PackageEntry, workspaces: PackageEntry[] }} packages
 * @returns {string[]} problems
 */
export function findVersionProblems({ root, workspaces }) {
  const { published, problems } = findPublished(workspaces);
  const versions = new Set(published.map((entry) => entry.json.version));
  const [version] = versions;

  for (const entry of published) {
    const where = `${entry.dir}/package.json`;
    const expectedName = PUBLISHED_NAMES[/** @type {keyof typeof PUBLISHED_NAMES} */ (entry.dir)];
    if (typeof entry.json.name !== 'string') problems.push(`${where}: "name" is missing`);
    else if (entry.json.name !== expectedName) problems.push(`${where}: "name" must be "${expectedName}", found "${entry.json.name}"`);
    if (typeof entry.json.version !== 'string' || !isValidVersion(entry.json.version)) {
      problems.push(`${where}: "version" must be x.y.z, found ${JSON.stringify(entry.json.version)}`);
    }
    if (entry.json.private === true) problems.push(`${where}: a published package must not be private`);
    if (entry.json.engines?.node !== PUBLISHED_ENGINES) {
      problems.push(`${where}: engines.node must be "${PUBLISHED_ENGINES}", found ${JSON.stringify(entry.json.engines?.node)}`);
    }
  }
  if (versions.size > 1) {
    problems.push(`published packages disagree on the version: ${published.map((entry) => `${entry.dir}=${String(entry.json.version)}`).join(', ')}`);
  }

  const internalNames = new Set(published.map((entry) => entry.json.name).filter((name) => typeof name === 'string'));
  for (const entry of [root, ...workspaces]) {
    for (const field of DEPENDENCY_FIELDS) {
      for (const [name, spec] of Object.entries(entry.json[field] ?? {})) {
        if (!internalNames.has(name)) continue;
        if (versions.size === 1 && spec !== version) {
          problems.push(`${entry.dir}/package.json: ${field} ${name} must be exactly "${String(version)}", found "${spec}"`);
        }
      }
    }
  }
  return problems;
}

/**
 * The version in a version module's text, or `null` when the line is missing.
 * @param {string} text
 * @returns {string | null}
 */
export function readVersionConstant(text) {
  return VERSION_CONSTANT.exec(text)?.[1] ?? null;
}

/**
 * The version module's text with `version` in its `VERSION` line.
 * @param {string} text
 * @param {string} version
 * @returns {string}
 */
export function writeVersionConstant(text, version) {
  if (readVersionConstant(text) === null) throw new Error("no line `export const VERSION = '<x.y.z>';`");
  return text.replace(VERSION_CONSTANT, `export const VERSION = '${version}';`);
}

/**
 * Lists the version modules that do not hold `version`.
 * @param {string | undefined} version the shared package version
 * @param {{ file: string, text: string | null }[]} modules
 * @returns {string[]} problems
 */
export function findVersionModuleProblems(version, modules) {
  /** @type {string[]} */
  const problems = [];
  for (const { file, text } of modules) {
    if (text === null) {
      problems.push(`${file} is missing`);
      continue;
    }
    const found = readVersionConstant(text);
    if (found === null) problems.push(`${file}: no line \`export const VERSION = '<x.y.z>';\``);
    else if (version !== undefined && found !== version) problems.push(`${file}: VERSION must be "${version}", found "${found}"`);
  }
  return problems;
}

/**
 * Reads the version modules; a missing file has `text: null`.
 * @returns {Promise<{ file: string, text: string | null }[]>}
 */
async function readVersionModules() {
  return Promise.all(
    VERSION_MODULES.map(async (file) => {
      try {
        return { file, text: await readFile(path.join(REPO_ROOT, file), 'utf8') };
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { file, text: null };
        throw error;
      }
    }),
  );
}

/**
 * The version all published packages share, or `undefined` when they disagree.
 * @param {{ workspaces: PackageEntry[] }} packages
 */
function sharedVersion({ workspaces }) {
  const versions = new Set(workspaces.filter((entry) => PUBLISHED_WORKSPACES.includes(entry.dir)).map((entry) => entry.json.version));
  const [version] = versions;
  return versions.size === 1 ? version : undefined;
}

/**
 * Rewrites the internal dependency pins of one dependency holder in place.
 * @param {Record<string, unknown>} holder a package.json or lockfile package entry
 * @param {ReadonlySet<string>} internalNames
 * @param {string} version
 */
function rewriteInternalPins(holder, internalNames, version) {
  for (const field of DEPENDENCY_FIELDS) {
    const deps = holder[field];
    if (typeof deps !== 'object' || deps === null) continue;
    const record = /** @type {Record<string, unknown>} */ (deps);
    for (const name of Object.keys(record)) {
      if (internalNames.has(name)) record[name] = version;
    }
  }
}

/**
 * Sets `version` on the published packages and every internal pin, in place.
 * @param {{ root: PackageEntry, workspaces: PackageEntry[] }} packages
 * @param {string} version
 * @returns {PackageEntry[]} the entries that changed
 */
export function applyVersion({ root, workspaces }, version) {
  const { published, problems } = findPublished(workspaces);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  const internalNames = new Set(published.map((entry) => entry.json.name).filter((name) => typeof name === 'string'));
  /** @type {PackageEntry[]} */
  const changed = [];
  for (const entry of [root, ...workspaces]) {
    const before = JSON.stringify(entry.json);
    if (published.includes(entry)) entry.json.version = version;
    rewriteInternalPins(entry.json, internalNames, version);
    if (JSON.stringify(entry.json) !== before) changed.push(entry);
  }
  return changed;
}

/**
 * Updates the workspace entries of a parsed package-lock.json in place.
 * @param {unknown} lock
 * @param {{ dir: string, name: string }[]} published
 * @param {string} version
 */
export function applyVersionToLockfile(lock, published, version) {
  if (typeof lock !== 'object' || lock === null) throw new Error('package-lock.json is not a JSON object');
  const entries = /** @type {Record<string, unknown>} */ (lock).packages;
  if (typeof entries !== 'object' || entries === null) throw new Error('package-lock.json has no "packages" map');
  const record = /** @type {Record<string, unknown>} */ (entries);
  const internalNames = new Set(published.map((entry) => entry.name));
  for (const { dir } of published) {
    const entry = record[dir];
    if (typeof entry !== 'object' || entry === null) throw new Error(`package-lock.json has no entry for ${dir}`);
    /** @type {Record<string, unknown>} */ (entry).version = version;
  }
  for (const entry of Object.values(record)) {
    if (typeof entry === 'object' && entry !== null) {
      rewriteInternalPins(/** @type {Record<string, unknown>} */ (entry), internalNames, version);
    }
  }
}

/**
 * @param {string} file
 * @param {unknown} value
 */
async function writeJson(file, value) {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function main() {
  const args = process.argv.slice(2);
  const [arg] = args;
  if (args.length !== 1 || arg === undefined || arg === '--help') {
    console.error('Usage: node scripts/sync-version.mjs --check | <x.y.z>');
    process.exitCode = 2;
    return;
  }

  const packages = await loadPackages();
  if (arg === '--check') {
    const problems = [...findVersionProblems(packages), ...findVersionModuleProblems(sharedVersion(packages), await readVersionModules())];
    if (problems.length > 0) {
      for (const problem of problems) console.error(`error: ${problem}`);
      process.exitCode = 1;
      return;
    }
    const version = packages.workspaces.find((ws) => ws.dir === PUBLISHED_WORKSPACES[0])?.json.version;
    console.log(
      `sync-version: ${PUBLISHED_WORKSPACES.join(', ')} share version ${String(version)}; internal pins, engines, and ${VERSION_MODULES.join(', ')} agree.`,
    );
    return;
  }

  if (!isValidVersion(arg)) {
    console.error(`error: "${arg}" is not a valid version (expected x.y.z)`);
    process.exitCode = 2;
    return;
  }
  const modules = await readVersionModules();
  const moduleProblems = findVersionModuleProblems(undefined, modules);
  if (moduleProblems.length > 0) {
    for (const problem of moduleProblems) console.error(`error: ${problem}`);
    process.exitCode = 1;
    return;
  }
  const changed = applyVersion(packages, arg);
  for (const entry of changed) await writeJson(entry.file, entry.json);
  for (const { file, text } of modules) {
    if (text !== null) await writeFile(path.join(REPO_ROOT, file), writeVersionConstant(text, arg), 'utf8');
  }

  const lockFile = path.join(REPO_ROOT, 'package-lock.json');
  const lock = /** @type {unknown} */ (JSON.parse(await readFile(lockFile, 'utf8')));
  const published = PUBLISHED_WORKSPACES.map((dir) => {
    const name = packages.workspaces.find((ws) => ws.dir === dir)?.json.name;
    if (typeof name !== 'string') throw new Error(`${dir}/package.json has no name`);
    return { dir, name };
  });
  applyVersionToLockfile(lock, published, arg);
  await writeJson(lockFile, lock);

  const updated = await loadPackages();
  const problems = [...findVersionProblems(updated), ...findVersionModuleProblems(sharedVersion(updated), await readVersionModules())];
  if (problems.length > 0) {
    for (const problem of problems) console.error(`error: ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `sync-version: set ${String(arg)} in ${[...changed.map((entry) => path.relative(REPO_ROOT, entry.file)), ...VERSION_MODULES].join(', ')} and package-lock.json.`,
  );
}

if (isMainModule(import.meta.url)) {
  await main();
}
