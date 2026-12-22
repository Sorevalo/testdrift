// The built executable (dist/cli.js) as a separate process, and the package
// contract: shebang, real streams and exit codes, the shipped policy schema and
// viewer, and runtime imports limited to core and a few Node.js APIs: no
// network, and no other program except the browser on request (open.ts).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_DIR, REPO_ROOT, fixturePath, fixtureText, htmlPairPath, tempDir } from './helpers.js';

const CLI = path.join(PACKAGE_DIR, 'dist', 'cli.js');
const packageJson = JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8')) as {
  version: string;
  bin: Record<string, string>;
  files: string[];
  exports: Record<string, unknown>;
  dependencies: Record<string, string>;
};

function cli(args: readonly string[], options: { input?: string; env?: Record<string, string> } = {}) {
  if (!existsSync(CLI)) throw new Error(`${CLI} is missing; run "npm run build" first.`);
  // A clean environment: no GITHUB_STEP_SUMMARY or NO_COLOR from the machine running the tests.
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', ...options.env };
  const result = spawnSync(process.execPath, [CLI, ...args], { input: options.input ?? '', env, encoding: 'utf8', cwd: REPO_ROOT });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('dist/cli.js', () => {
  it('starts with the node shebang', () => {
    expect(readFileSync(CLI, 'utf8').split('\n', 1)[0]).toBe('#!/usr/bin/env node');
    expect(packageJson.bin).toEqual({ testdrift: './dist/cli.js' });
  });

  it('prints the package version', () => {
    expect(cli(['--version'])).toEqual({ status: 0, stdout: `${packageJson.version}\n`, stderr: '' });
  });

  it('reads standard input, writes the report to stdout and the status to stderr, and exits with 1 on FAIL', () => {
    const result = cli(['check', '--report', '-'], { input: fixtureText('flaky') });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(readFileSync(path.join(REPO_ROOT, 'packages/core/test/golden/flaky.md'), 'utf8'));
    expect(result.stderr).toBe('testdrift: FAIL: 2 FAIL rules and 2 WARN rules triggered (exit code 1).\n');
  });

  it('exits with 0 on PASS and on WARN without --strict, and with 1 on WARN with --strict', () => {
    expect(cli(['check', '--report', fixturePath('healthy')]).status).toBe(0);
    expect(cli(['check', '--report', fixturePath('slow')]).status).toBe(0);
    expect(cli(['check', '--report', fixturePath('slow'), '--strict']).status).toBe(1);
  });

  it('exits with 2 on usage and file errors', () => {
    expect(cli(['check', '--unknown'])).toMatchObject({ status: 2, stdout: '' });
    expect(cli(['check', '--report', 'missing.json'])).toEqual({
      status: 2,
      stdout: '',
      stderr: 'testdrift: error: Cannot read the report file "missing.json": no such file.\n',
    });
  });

  it('reads a Playwright HTML report directory through its index.html', () => {
    const dir = path.join(tempDir(), 'playwright-report');
    mkdirSync(dir);
    copyFileSync(htmlPairPath('flaky', 'html'), path.join(dir, 'index.html'));
    const result = cli(['check', '--report', dir]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(readFileSync(path.join(REPO_ROOT, 'packages/core/test/golden/html/flaky.md'), 'utf8'));
    expect(result.stderr).toBe('testdrift: FAIL: 2 FAIL rules and 2 WARN rules triggered (exit code 1).\n');
  });

  it('appends to GITHUB_STEP_SUMMARY and prints annotations with --format github', () => {
    const summary = path.join(tempDir(), 'summary.md');
    writeFileSync(summary, '');
    const result = cli(['check', '--report', fixturePath('flaky'), '--format', 'github'], { env: { GITHUB_STEP_SUMMARY: summary, NO_COLOR: '1' } });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(readFileSync(path.join(PACKAGE_DIR, 'test/golden/flaky.github.txt'), 'utf8'));
    expect(readFileSync(summary, 'utf8')).toBe(readFileSync(path.join(REPO_ROOT, 'packages/core/test/golden/flaky.md'), 'utf8'));
  });
});

describe('package contract', () => {
  it('ships and exports the policy schema', () => {
    expect(packageJson.files).toEqual(['dist', 'viewer', 'README.md', 'LICENSE', 'testdrift.policy.schema.json']);
    expect(packageJson.exports['./testdrift.policy.schema.json']).toBe('./testdrift.policy.schema.json');
    expect(readFileSync(path.join(PACKAGE_DIR, 'testdrift.policy.schema.json'), 'utf8')).toBe(
      readFileSync(path.join(REPO_ROOT, 'testdrift.policy.schema.json'), 'utf8'),
    );
  });

  it('depends on the core only', () => {
    expect(Object.keys(packageJson.dependencies)).toEqual(['@sorevalo/testdrift-core']);
  });

  it('exports the reporter, which Playwright can load', async () => {
    expect(packageJson.exports['./reporter']).toEqual({ types: './dist/reporter.d.ts', default: './dist/reporter.js' });
    const module = (await import('testdrift/reporter')) as { default: unknown };
    expect(typeof module.default).toBe('function');
  });

  it('imports only the core, relative modules, and Node.js APIs without network access', () => {
    const allowed = new Set(['@sorevalo/testdrift-core', 'node:crypto', 'node:fs/promises', 'node:path', 'node:zlib']);
    const sourceDir = path.join(PACKAGE_DIR, 'src');
    const files = readdirSync(sourceDir, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
    let count = 0;
    for (const file of files) {
      const text = readFileSync(path.join(sourceDir, file), 'utf8');
      expect(text, `${file} uses a dynamic import or require`).not.toMatch(/\bimport\s*\(|\brequire\s*\(/);
      expect(text, `${file} opens a connection`).not.toMatch(/\bfetch\s*\(|\bWebSocket\b/);
      for (const match of text.matchAll(/^(?:import|export)\b[^;]*? from '([^']+)';$/gmu)) {
        const specifier = match[1] ?? '';
        count++;
        if (specifier.startsWith('./') || specifier.startsWith('../')) continue;
        if (file === 'open.ts' && specifier === 'node:child_process') continue;
        expect(allowed.has(specifier), `${file} imports ${specifier}`).toBe(true);
      }
    }
    expect(count).toBeGreaterThan(0);
  });
});
