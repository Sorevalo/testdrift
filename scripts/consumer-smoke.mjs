#!/usr/bin/env node
// @ts-check
/**
 * consumer-smoke: installs the three packed tarballs into an empty directory
 * outside the monorepo, the way a consumer would, and checks (AGENTS.md §2):
 *
 * 1. `testdrift --help`, `testdrift --version`, `testdrift check` on two JSON
 *    report fixtures (PASS → exit 0, FAIL → exit 1), an HTML report file, and
 *    an HTML report directory read through its index.html; `testdrift report`
 *    writes a page with the viewer from the package; and
 *    `testdrift/reporter` loads without Playwright installed;
 * 2. linting `.js` specs through an `eslint.config.mjs` and an
 *    `eslint.config.cjs` that load `configs.recommended`, while
 *    typescript-eslint is not installed;
 * 3. after installing typescript-eslint, linting `.ts` specs with
 *    `languageOptions.parser: tseslint.parser` plus `configs.recommended`.
 *
 * eslint, typescript-eslint, and typescript are installed at the versions the
 * root package.json pins. Registry packages resolve as they stood at the pin
 * cutoff (`npm install --before`), with install scripts off. Run it with the
 * Node.js version under test; CI uses 22.13.0 and the latest 24.
 *
 * Usage: node scripts/consumer-smoke.mjs <tarball-dir> [work-dir]
 *   (create the tarballs with `mkdir -p <tarball-dir>` and
 *    npm pack -w packages/core -w packages/eslint-plugin -w packages/cli --pack-destination <tarball-dir>;
 *    npm pack does not create the directory)
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CUTOFF_EXCLUSIVE } from './check-pins.mjs';
import { PUBLISHED_NAMES, PUBLISHED_WORKSPACES, REPO_ROOT, isMainModule, loadPackages, tarballFileName } from './lib/workspace.mjs';

/** Rule ids the `.js` bad spec must produce, and nothing else. */
export const EXPECTED_JS_RULES = Object.freeze([
  'playwright/no-wait-for-timeout',
  'testdrift/no-sleep-bypass',
  'testdrift/no-trivial-assertions',
]);

/** Rule ids the `.ts` bad spec must produce, and nothing else. */
export const EXPECTED_TS_RULES = Object.freeze(['testdrift/no-module-state', 'testdrift/serial-needs-reason']);

const FILES = {
  'eslint.config.mjs': `import testdrift from '@sorevalo/eslint-plugin-testdrift';

export default [{ ...testdrift.configs.recommended, files: ['tests/**/*.js'] }];
`,
  'eslint.config.cjs': `const { configs } = require('@sorevalo/eslint-plugin-testdrift');

module.exports = [{ ...configs.recommended, files: ['tests/**/*.js'] }];
`,
  'eslint.typescript.config.mjs': `import testdrift from '@sorevalo/eslint-plugin-testdrift';
import tseslint from 'typescript-eslint';

export default [
  { ...testdrift.configs.recommended, files: ['tests/**/*.ts'] },
  { files: ['tests/**/*.ts'], languageOptions: { parser: tseslint.parser } },
];
`,
  'tests/good.spec.js': `import { expect, test } from '@playwright/test';

test('shows the welcome heading', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
});
`,
  'tests/bad.spec.js': `import { expect, test } from '@playwright/test';

test('waits instead of asserting', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(1000);
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(true).toBe(true);
});
`,
  'tests/good.spec.ts': `import { expect, test, type Page } from '@playwright/test';

async function openHome(page: Page): Promise<void> {
  await page.goto('/');
}

test('shows the welcome heading', async ({ page }) => {
  await openHome(page);
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
});
`,
  'tests/bad.spec.ts': `import { expect, test } from '@playwright/test';

const visited: string[] = [];

test.describe.serial('checkout', () => {
  test('remembers the page', async ({ page }) => {
    visited.push(page.url() as string);
    await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible();
  });
});
`,
};

/**
 * Runs a command and returns its result; prints it on failure.
 * @param {string} command
 * @param {string[]} args
 * @param {string} cwd
 */
function run(command, args, cwd) {
  const isWindows = process.platform === 'win32';
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', shell: isWindows, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * Throws with the command output when `condition` is false.
 * @param {boolean} condition
 * @param {string} message
 * @param {{ stdout: string, stderr: string } | undefined} [output]
 */
function check(condition, message, output) {
  if (condition) {
    console.log(`ok: ${message}`);
    return;
  }
  if (output) console.error(`--- stdout ---\n${output.stdout}\n--- stderr ---\n${output.stderr}`);
  throw new Error(`consumer-smoke failed: ${message}`);
}

/**
 * The sorted rule ids ESLint reported per linted file (by base name).
 * @param {string} stdout ESLint `--format json` output
 * @returns {Record<string, string[]>}
 */
export function rulesByFile(stdout) {
  const results = /** @type {{ filePath: string, messages: { ruleId: string | null, message: string }[] }[]} */ (JSON.parse(stdout));
  return Object.fromEntries(
    results.map((result) => [
      path.basename(result.filePath),
      [...new Set(result.messages.map((message) => message.ruleId ?? `fatal: ${message.message}`))].sort(),
    ]),
  );
}

/**
 * Lints `pattern` with `config` and checks the bad spec's rule ids and a clean good spec.
 * @param {string} dir
 * @param {string} config
 * @param {string} extension
 * @param {readonly string[]} expected
 */
function lint(dir, config, extension, expected) {
  const eslint = path.join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'eslint.cmd' : 'eslint');
  const output = run(eslint, ['--config', config, '--format', 'json', `tests/good.spec.${extension}`, `tests/bad.spec.${extension}`], dir);
  check(output.status === 1, `${config}: ESLint exits with 1 because of the bad spec`, output);
  const rules = rulesByFile(output.stdout);
  check(JSON.stringify(rules[`good.spec.${extension}`]) === '[]', `${config}: good.spec.${extension} has no findings`, output);
  check(
    JSON.stringify(rules[`bad.spec.${extension}`]) === JSON.stringify([...expected].sort()),
    `${config}: bad.spec.${extension} reports exactly ${expected.join(', ')} (found ${JSON.stringify(rules[`bad.spec.${extension}`])})`,
    output,
  );
}

async function main() {
  const [tarballArg, workArg] = process.argv.slice(2);
  if (tarballArg === undefined) {
    console.error('Usage: node scripts/consumer-smoke.mjs <tarball-dir> [work-dir]');
    process.exitCode = 2;
    return;
  }
  const tarballDir = path.resolve(tarballArg);
  const dir = workArg === undefined ? mkdtempSync(path.join(os.tmpdir(), 'testdrift-consumer-')) : path.resolve(workArg);
  if (!path.relative(REPO_ROOT, dir).startsWith('..')) throw new Error(`the work directory ${dir} must be outside the repository`);
  mkdirSync(path.join(dir, 'tests'), { recursive: true });
  if (readdirSync(dir).some((entry) => entry !== 'tests')) throw new Error(`the work directory ${dir} must be empty`);

  const { root, workspaces } = await loadPackages();
  const rootDev = root.json.devDependencies ?? {};
  const pins = ['eslint', 'typescript-eslint', 'typescript'].map((name) => {
    const version = rootDev[name];
    if (version === undefined) throw new Error(`the root package.json pins no ${name}`);
    return `${name}@${version}`;
  });
  const [eslintPin, ...typescriptPins] = pins;
  const tarballs = PUBLISHED_WORKSPACES.map((workspace) => {
    const json = workspaces.find((entry) => entry.dir === workspace)?.json;
    if (typeof json?.name !== 'string' || typeof json.version !== 'string') throw new Error(`${workspace}/package.json has no name or version`);
    const file = path.join(tarballDir, tarballFileName(json.name, json.version));
    if (!existsSync(file)) throw new Error(`${file} is missing; pack the packages first`);
    return file;
  });
  const version = workspaces.find((entry) => entry.dir === 'packages/cli')?.json.version;

  console.log(`consumer-smoke: Node ${process.version}, npm ${run('npm', ['--version'], dir).stdout.trim()}, in ${dir}`);
  writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ name: 'testdrift-consumer-smoke', version: '0.0.0', private: true }, null, 2)}\n`);
  for (const [file, text] of Object.entries(FILES)) writeFileSync(path.join(dir, file), text);
  for (const name of ['healthy', 'flaky']) copyFileSync(path.join(REPO_ROOT, 'fixtures', 'reports', `${name}.json`), path.join(dir, `${name}.json`));
  copyFileSync(path.join(REPO_ROOT, 'fixtures', 'reports-html', 'flaky.html'), path.join(dir, 'flaky.html'));
  mkdirSync(path.join(dir, 'playwright-report'));
  copyFileSync(path.join(REPO_ROOT, 'fixtures', 'reports-html', 'healthy.html'), path.join(dir, 'playwright-report', 'index.html'));

  const installFlags = ['install', '--no-audit', '--no-fund', '--ignore-scripts', `--before=${CUTOFF_EXCLUSIVE}`];
  const install = run('npm', [...installFlags, ...tarballs, String(eslintPin)], dir);
  check(install.status === 0, `npm install of the three tarballs and ${String(eslintPin)}`, install);
  check(!existsSync(path.join(dir, 'node_modules', 'typescript-eslint')), 'typescript-eslint is not installed');
  check(!existsSync(path.join(dir, 'node_modules', '@typescript-eslint', 'parser')), '@typescript-eslint/parser is not installed');

  // 1. The CLI, through the bin link npm created.
  const testdrift = path.join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'testdrift.cmd' : 'testdrift');
  const help = run(testdrift, ['--help'], dir);
  check(help.status === 0 && help.stdout.startsWith('Usage: testdrift report'), 'testdrift --help exits with 0', help);
  const versionOutput = run(testdrift, ['--version'], dir);
  check(versionOutput.status === 0 && versionOutput.stdout === `${String(version)}\n`, `testdrift --version prints ${String(version)}`, versionOutput);
  const healthy = run(testdrift, ['check', '--report', 'healthy.json'], dir);
  check(healthy.status === 0 && healthy.stdout.startsWith('## TestDrift verdict: PASS\n'), 'testdrift check on healthy.json: PASS, exit 0', healthy);
  const flaky = run(testdrift, ['check', '--report', 'flaky.json', '--format', 'json'], dir);
  check(flaky.status === 1 && JSON.parse(flaky.stdout).verdict === 'FAIL', 'testdrift check on flaky.json: FAIL, exit 1', flaky);
  const flakyHtml = run(testdrift, ['check', '--report', 'flaky.html', '--format', 'json'], dir);
  check(
    flakyHtml.status === 1 && JSON.parse(flakyHtml.stdout).verdict === 'FAIL' && JSON.parse(flakyHtml.stdout).metrics.workerRestarts === null,
    'testdrift check on flaky.html: FAIL, exit 1, no worker restarts',
    flakyHtml,
  );
  const htmlDir = run(testdrift, ['check', '--report', 'playwright-report'], dir);
  check(htmlDir.status === 0 && htmlDir.stdout.startsWith('## TestDrift verdict: PASS\n'), 'testdrift check on the playwright-report directory: PASS, exit 0', htmlDir);
  const report = run(testdrift, ['report', 'flaky.html', '--title', 'Smoke'], dir);
  const page = path.join(dir, 'testdrift-report', 'index.html');
  check(
    report.status === 0 && existsSync(page) && readFileSync(page, 'utf8').includes('<title>FAIL · Smoke</title>') && readFileSync(page, 'utf8').includes('<script>'),
    'testdrift report writes testdrift-report/index.html with the viewer inside',
    report,
  );
  const reporter = run(process.execPath, ['--input-type=module', '--eval', "const { default: Reporter } = await import('testdrift/reporter'); console.log(typeof new Reporter({}).onEnd);"], dir);
  check(reporter.status === 0 && reporter.stdout === 'function\n', 'testdrift/reporter loads, and needs no Playwright to do so', reporter);
  const schema = path.join(dir, 'node_modules', ...PUBLISHED_NAMES['packages/cli'].split('/'), 'testdrift.policy.schema.json');
  check(existsSync(schema), 'the CLI package ships testdrift.policy.schema.json');

  // 2. JavaScript specs through ESM and CommonJS configs, without typescript-eslint.
  lint(dir, 'eslint.config.mjs', 'js', EXPECTED_JS_RULES);
  lint(dir, 'eslint.config.cjs', 'js', EXPECTED_JS_RULES);

  // 3. TypeScript specs with the TypeScript parser.
  const installTypescript = run('npm', [...installFlags, ...typescriptPins], dir);
  check(installTypescript.status === 0, `npm install of ${typescriptPins.join(' and ')}`, installTypescript);
  lint(dir, 'eslint.typescript.config.mjs', 'ts', EXPECTED_TS_RULES);

  console.log('consumer-smoke: all checks passed.');
}

if (isMainModule(import.meta.url)) {
  await main();
}
