#!/usr/bin/env node
// @ts-check
/**
 * check-pins: enforces the supply-chain pin policy (AGENTS.md §3).
 *
 * - Root and workspace devDependencies (and root dependencies/overrides) are
 *   exact versions (`x.y.z`).
 * - Every pinned version was published on or before the cutoff date
 *   (UTC, inclusive), i.e. before CUTOFF_EXCLUSIVE, according to
 *   `npm view <pkg> time --json`, unless scripts/pin-exceptions.json lists that
 *   exact version with the advisory it fixes.
 * - External runtime dependencies of workspaces use a caret range whose minimum
 *   equals the root dev pin; external peer dependencies have a root dev pin.
 * - typescript stays below 6.1.0 (the typescript-eslint 8.x peer range).
 * - NPM_RELEASE_VERSION in .github/workflows/release.yml, once that workflow
 *   exists, is an exact npm 11.x version >= 11.5.1 within the cutoff.
 *
 * Usage: node scripts/check-pins.mjs
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { DEPENDENCY_FIELDS, REPO_ROOT, isMainModule, loadPackages, readJson } from './lib/workspace.mjs';

const execFileAsync = promisify(execFile);

/** Last day (UTC, inclusive) on which a pinned version may have been published. */
export const CUTOFF_DATE = '2026-11-23';
/** First instant after the cutoff. */
export const CUTOFF_EXCLUSIVE = '2026-11-24T00:00:00Z';
const CUTOFF_EXCLUSIVE_MS = Date.parse(CUTOFF_EXCLUSIVE);

const MIN_NPM_RELEASE_VERSION = '11.5.1';
const NPM_RELEASE_MAJOR = 11;
const TYPESCRIPT_UPPER_BOUND = '6.1.0';
const EXCEPTIONS_FILE = 'scripts/pin-exceptions.json';
const RELEASE_WORKFLOW = '.github/workflows/release.yml';
const FETCH_CONCURRENCY = 8;

/**
 * @typedef {import('./lib/workspace.mjs').PackageEntry} PackageEntry
 * @typedef {{ name: string, version: string, source: string }} Pin
 * @typedef {{ package: string, version: string, advisories: string[], reason: string }} PinException
 */

/**
 * True when a publish timestamp falls on or before the cutoff date (UTC).
 * @param {string} isoTimestamp
 */
export function isWithinCutoff(isoTimestamp) {
  const ms = Date.parse(isoTimestamp);
  return Number.isFinite(ms) && ms < CUTOFF_EXCLUSIVE_MS;
}

/**
 * Parses an exact `x.y.z` version.
 * @param {string} spec
 * @returns {[number, number, number] | null}
 */
export function parseExactVersion(spec) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(spec);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Compares two exact versions.
 * @param {[number, number, number]} a
 * @param {[number, number, number]} b
 * @returns {number} negative, zero, or positive
 */
export function compareVersions(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/**
 * Collects every pin the policy covers and reports structural problems that
 * need no registry lookup.
 * @param {{ root: PackageEntry, workspaces: PackageEntry[] }} packages
 * @returns {{ pins: Pin[], problems: string[] }}
 */
export function collectPins({ root, workspaces }) {
  /** @type {Pin[]} */
  const pins = [];
  /** @type {string[]} */
  const problems = [];
  const internalNames = new Set(workspaces.map((ws) => ws.json.name).filter((name) => typeof name === 'string'));
  const rootDev = root.json.devDependencies ?? {};

  /**
   * @param {string} name
   * @param {string} spec
   * @param {string} source
   */
  const addExact = (name, spec, source) => {
    if (parseExactVersion(spec) === null) {
      problems.push(`${source}: ${name} must be an exact version (x.y.z), found "${spec}"`);
      return;
    }
    pins.push({ name, version: spec, source });
  };

  for (const field of /** @type {const} */ (['dependencies', 'devDependencies'])) {
    for (const [name, spec] of Object.entries(root.json[field] ?? {})) {
      addExact(name, spec, `package.json ${field}`);
    }
  }

  /**
   * @param {unknown} value
   * @param {string} trail
   */
  const visitOverrides = (value, trail) => {
    if (typeof value !== 'object' || value === null) return;
    for (const [key, child] of Object.entries(value)) {
      const name = key === '.' ? trail : key;
      if (typeof child === 'string') addExact(name, child, 'package.json overrides');
      else visitOverrides(child, name);
    }
  };
  visitOverrides(root.json.overrides, '');

  for (const ws of workspaces) {
    const where = `${ws.dir}/package.json`;
    for (const field of DEPENDENCY_FIELDS) {
      for (const [name, spec] of Object.entries(ws.json[field] ?? {})) {
        if (internalNames.has(name)) continue; // checked by sync-version
        const rootPin = rootDev[name];
        if (field === 'devDependencies') {
          addExact(name, spec, `${where} devDependencies`);
        } else if (field === 'peerDependencies') {
          if (rootPin === undefined) {
            problems.push(`${where}: peer dependency ${name} needs an exact pin in the root devDependencies`);
          }
        } else if (rootPin === undefined) {
          problems.push(`${where}: ${field} ${name} needs an exact pin in the root devDependencies`);
        } else if (spec !== `^${rootPin}`) {
          problems.push(`${where}: ${field} ${name} must be "^${rootPin}" (caret range from the root pin), found "${spec}"`);
        }
      }
    }
  }

  const typescript = rootDev.typescript;
  const typescriptVersion = typescript === undefined ? null : parseExactVersion(typescript);
  const upperBound = parseExactVersion(TYPESCRIPT_UPPER_BOUND);
  if (typescriptVersion && upperBound && compareVersions(typescriptVersion, upperBound) >= 0) {
    problems.push(`package.json devDependencies: typescript must stay below ${TYPESCRIPT_UPPER_BOUND} (typescript-eslint 8.x peer range), found "${typescript}"`);
  }

  return { pins, problems };
}

/**
 * Validates the contents of scripts/pin-exceptions.json.
 * @param {unknown} value parsed JSON
 * @returns {{ exceptions: PinException[], problems: string[] }}
 */
export function parseExceptions(value) {
  /** @type {PinException[]} */
  const exceptions = [];
  /** @type {string[]} */
  const problems = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { exceptions, problems: [`${EXCEPTIONS_FILE}: expected a JSON object`] };
  }
  const list = /** @type {Record<string, unknown>} */ (value).exceptions;
  if (!Array.isArray(list)) {
    return { exceptions, problems: [`${EXCEPTIONS_FILE}: "exceptions" must be an array`] };
  }
  list.forEach((entry, index) => {
    const where = `${EXCEPTIONS_FILE}: exceptions[${String(index)}]`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      problems.push(`${where} must be an object`);
      return;
    }
    const record = /** @type {Record<string, unknown>} */ (entry);
    const { package: name, version, advisory, reason } = record;
    const advisories = typeof advisory === 'string' ? [advisory] : Array.isArray(advisory) ? advisory : [];
    const advisoriesValid =
      advisories.length > 0 && advisories.every((link) => typeof link === 'string' && /^https:\/\/\S+$/.test(link));
    if (typeof name !== 'string' || name === '') problems.push(`${where}.package must be a non-empty string`);
    if (typeof version !== 'string' || parseExactVersion(version) === null) problems.push(`${where}.version must be an exact version`);
    if (!advisoriesValid) problems.push(`${where}.advisory must be an https link to the advisory, or a non-empty array of such links`);
    if (typeof reason !== 'string' || reason.trim() === '') problems.push(`${where}.reason must explain how the advisory affects this repository`);
    if (typeof name === 'string' && typeof version === 'string' && advisoriesValid && typeof reason === 'string') {
      exceptions.push({ package: name, version, advisories: /** @type {string[]} */ (advisories), reason });
    }
  });
  return { exceptions, problems };
}

/**
 * Extracts NPM_RELEASE_VERSION from the release workflow text.
 * @param {string} text
 * @returns {string | null}
 */
export function readNpmReleaseVersion(text) {
  const match = /^\s*NPM_RELEASE_VERSION:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/m.exec(text);
  return match?.[1] ?? null;
}

/**
 * Validates NPM_RELEASE_VERSION without the registry lookup.
 * @param {string | null} version
 * @returns {string[]} problems
 */
export function checkNpmReleaseVersion(version) {
  if (version === null) return [`${RELEASE_WORKFLOW}: NPM_RELEASE_VERSION is missing`];
  const parsed = parseExactVersion(version);
  const minimum = parseExactVersion(MIN_NPM_RELEASE_VERSION);
  if (parsed === null || minimum === null) return [`${RELEASE_WORKFLOW}: NPM_RELEASE_VERSION must be an exact version, found "${version}"`];
  if (parsed[0] !== NPM_RELEASE_MAJOR || compareVersions(parsed, minimum) < 0) {
    return [`${RELEASE_WORKFLOW}: NPM_RELEASE_VERSION must be an npm ${String(NPM_RELEASE_MAJOR)}.x release >= ${MIN_NPM_RELEASE_VERSION}, found "${version}"`];
  }
  return [];
}

/**
 * Fetches the publish times of every version of a package.
 * @param {string} name
 * @returns {Promise<Record<string, string>>}
 */
async function fetchPublishTimes(name) {
  const isWindows = process.platform === 'win32';
  const { stdout } = await execFileAsync(isWindows ? 'npm.cmd' : 'npm', ['view', name, 'time', '--json'], {
    cwd: REPO_ROOT,
    maxBuffer: 64 * 1024 * 1024,
    shell: isWindows,
  });
  const parsed = /** @type {unknown} */ (JSON.parse(stdout));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`unexpected "npm view ${name} time" output`);
  }
  return /** @type {Record<string, string>} */ (parsed);
}

/**
 * Runs `task` over `items` with at most `limit` tasks in flight.
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} task
 * @returns {Promise<R[]>}
 */
async function mapWithConcurrency(items, limit, task) {
  /** @type {R[]} */
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(/** @type {T} */ (items[index]));
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function main() {
  const packages = await loadPackages();
  const { pins, problems } = collectPins(packages);

  const exceptionsFile = path.join(REPO_ROOT, EXCEPTIONS_FILE);
  const parsedExceptions = parseExceptions(await readJson(exceptionsFile));
  problems.push(...parsedExceptions.problems);
  const exceptions = parsedExceptions.exceptions;

  /** @type {string[]} */
  const notices = [];
  let releaseText = null;
  try {
    releaseText = await readFile(path.join(REPO_ROOT, RELEASE_WORKFLOW), 'utf8');
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  if (releaseText === null) {
    notices.push(`${RELEASE_WORKFLOW} does not exist yet; the NPM_RELEASE_VERSION check is skipped.`);
  } else {
    const npmVersion = readNpmReleaseVersion(releaseText);
    const releaseProblems = checkNpmReleaseVersion(npmVersion);
    problems.push(...releaseProblems);
    if (npmVersion !== null && releaseProblems.length === 0) {
      pins.push({ name: 'npm', version: npmVersion, source: `${RELEASE_WORKFLOW} NPM_RELEASE_VERSION` });
    }
  }

  /** @type {Map<string, Map<string, string[]>>} package -> version -> sources */
  const byPackage = new Map();
  for (const pin of pins) {
    const versions = byPackage.get(pin.name) ?? new Map();
    versions.set(pin.version, [...(versions.get(pin.version) ?? []), pin.source]);
    byPackage.set(pin.name, versions);
  }
  for (const exception of exceptions) {
    if (!byPackage.get(exception.package)?.has(exception.version)) {
      problems.push(`${EXCEPTIONS_FILE}: ${exception.package}@${exception.version} is not pinned anywhere; remove the stale exception`);
    }
  }

  const names = [...byPackage.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const times = await mapWithConcurrency(names, FETCH_CONCURRENCY, async (name) => {
    try {
      return { name, time: await fetchPublishTimes(name), error: null };
    } catch (error) {
      return { name, time: null, error: error instanceof Error ? error.message : String(error) };
    }
  });

  /** @type {string[]} */
  const rows = [];
  for (const { name, time, error } of times) {
    const versions = byPackage.get(name) ?? new Map();
    if (time === null) {
      problems.push(`npm view ${name} time failed: ${String(error)}`);
      continue;
    }
    for (const [version, sources] of versions) {
      const published = time[version];
      const exception = exceptions.find((entry) => entry.package === name && entry.version === version);
      let status = 'ok';
      if (published === undefined) {
        problems.push(`${name}@${version} does not exist on the registry (${sources.join(', ')})`);
        status = 'missing';
      } else if (isWithinCutoff(published)) {
        if (exception) problems.push(`${name}@${version} was published within the cutoff; remove its exception from ${EXCEPTIONS_FILE}`);
      } else if (exception) {
        status = `exception: ${exception.advisories.join(', ')}`;
      } else {
        problems.push(`${name}@${version} was published ${published}, after the cutoff ${CUTOFF_DATE} (UTC), and has no exception in ${EXCEPTIONS_FILE}`);
        status = 'after cutoff';
      }
      rows.push(`  ${`${name}@${version}`.padEnd(42)} ${(published ?? '-').padEnd(26)} ${status}`);
    }
  }

  console.log(`Pinned versions (cutoff ${CUTOFF_DATE} UTC, inclusive):`);
  for (const row of rows) console.log(row);
  for (const notice of notices) console.log(`notice: ${notice}`);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`error: ${problem}`);
    console.error(`check-pins: ${String(problems.length)} problem(s) found.`);
    process.exitCode = 1;
    return;
  }
  console.log(`check-pins: ${String(rows.length)} pinned version(s) comply with the policy.`);
}

if (isMainModule(import.meta.url)) {
  await main();
}
