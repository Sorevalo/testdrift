// @ts-check
// Shared helpers for repository scripts: locating the repository root and
// reading the root and workspace package.json files.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path of the repository root. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Workspace directories of the three published packages, in publish order. */
export const PUBLISHED_WORKSPACES = Object.freeze(['packages/core', 'packages/eslint-plugin', 'packages/cli']);

/**
 * The npm name each published workspace must have. The CLI is unscoped
 * (`npm i -D testdrift`); the library packages keep the `@sorevalo` scope.
 * `@sorevalo/testdrift` is the CLI's old, deprecated name.
 */
export const PUBLISHED_NAMES = Object.freeze({
  'packages/core': '@sorevalo/testdrift-core',
  'packages/eslint-plugin': '@sorevalo/eslint-plugin-testdrift',
  'packages/cli': 'testdrift',
});

/**
 * The file name `npm pack` gives a package's tarball: the scope's `@` is
 * dropped and its `/` becomes `-` (`@sorevalo/testdrift-core` →
 * `sorevalo-testdrift-core-<version>.tgz`, `testdrift` → `testdrift-<version>.tgz`).
 * @param {string} name
 * @param {string} version
 */
export function tarballFileName(name, version) {
  return `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}

/**
 * @typedef {Record<string, string>} DependencyMap
 * @typedef {{
 *   name?: string,
 *   version?: string,
 *   private?: boolean,
 *   workspaces?: string[],
 *   engines?: Record<string, string>,
 *   dependencies?: DependencyMap,
 *   devDependencies?: DependencyMap,
 *   peerDependencies?: DependencyMap,
 *   optionalDependencies?: DependencyMap,
 *   overrides?: Record<string, unknown>,
 *   [key: string]: unknown
 * }} PackageJson
 * @typedef {{ dir: string, file: string, json: PackageJson }} PackageEntry
 */

/** Dependency fields of a package.json, in the order they are reported. */
export const DEPENDENCY_FIELDS = Object.freeze(
  /** @type {const} */ (['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']),
);

/**
 * Reads and parses a JSON file.
 * @param {string} file absolute path
 * @returns {Promise<unknown>}
 */
export async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

/**
 * Reads a package.json file and checks that it is a JSON object.
 * @param {string} file absolute path
 * @returns {Promise<PackageJson>}
 */
export async function readPackageJson(file) {
  const value = await readJson(file);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path.relative(REPO_ROOT, file)} is not a JSON object`);
  }
  return /** @type {PackageJson} */ (value);
}

/**
 * Lists the workspace directories declared in the root package.json. Only the
 * simple `<dir>/*` form is supported; anything else is an error, so a new glob
 * style cannot silently hide a workspace from the checks.
 * @param {PackageJson} rootPackage
 * @returns {Promise<string[]>} workspace directories relative to the root, sorted
 */
export async function listWorkspaceDirs(rootPackage) {
  const patterns = rootPackage.workspaces ?? [];
  /** @type {string[]} */
  const dirs = [];
  for (const pattern of patterns) {
    const match = /^([a-z0-9-]+)\/\*$/.exec(pattern);
    if (!match?.[1]) {
      throw new Error(`Unsupported workspace pattern "${pattern}" (expected "<dir>/*")`);
    }
    const parent = match[1];
    /** @type {import('node:fs').Dirent[]} */
    let entries;
    try {
      entries = await readdir(path.join(REPO_ROOT, parent), { withFileTypes: true });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = `${parent}/${entry.name}`;
      try {
        await readFile(path.join(REPO_ROOT, dir, 'package.json'));
        dirs.push(dir);
      } catch {
        // A directory without package.json is not a workspace.
      }
    }
  }
  return dirs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Loads the root package.json and every workspace package.json.
 * @returns {Promise<{ root: PackageEntry, workspaces: PackageEntry[] }>}
 */
export async function loadPackages() {
  const rootFile = path.join(REPO_ROOT, 'package.json');
  const root = { dir: '.', file: rootFile, json: await readPackageJson(rootFile) };
  const workspaces = [];
  for (const dir of await listWorkspaceDirs(root.json)) {
    const file = path.join(REPO_ROOT, dir, 'package.json');
    workspaces.push({ dir, file, json: await readPackageJson(file) });
  }
  return { root, workspaces };
}

/**
 * True when this module is the script Node was started with.
 * @param {string} moduleUrl the caller's import.meta.url
 */
export function isMainModule(moduleUrl) {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(moduleUrl);
}
