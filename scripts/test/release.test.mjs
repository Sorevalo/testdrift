// @ts-check
// The release workflow contract (AGENTS.md §3) and the helpers behind it:
// dispatch-only trigger, a build job without OIDC that checks, tests, and packs,
// a publish job in the `release` environment that only publishes the uploaded
// tarballs, an exact npm version, the version-exists guard, the publish order,
// and a last job that only tags the commit and creates the GitHub Release.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkNpmReleaseVersion, readNpmReleaseVersion } from '../check-pins.mjs';
import { interpretNpmView } from '../check-release.mjs';
import { rulesByFile } from '../consumer-smoke.mjs';
import { PUBLISHED_NAMES, PUBLISHED_WORKSPACES, tarballFileName } from '../lib/workspace.mjs';

/** @param {string} name */
function workflow(name) {
  return readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8');
}

const release = workflow('release.yml');
const ci = workflow('ci.yml');

/**
 * The text of one job in a workflow, from its key to the next job key.
 * @param {string} text
 * @param {string} job
 */
function jobSection(text, job) {
  const start = text.indexOf(`\n  ${job}:\n`);
  if (start < 0) throw new Error(`no job "${job}"`);
  const next = text.slice(start + 1).search(/\n {2}[a-z-]+:\n/);
  return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next + 1);
}

/**
 * Asserts that every needle occurs in the text, in the given order.
 * @param {string} text
 * @param {string[]} needles
 */
function expectInOrder(text, needles) {
  const positions = needles.map((needle) => text.indexOf(needle));
  for (const [index, position] of positions.entries()) expect(position, needles[index]).toBeGreaterThan(0);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
}

// Tarball base names (`npm pack` file names without `-<version>.tgz`), in publish order.
const PACKAGES_IN_ORDER = ['sorevalo-testdrift-core', 'sorevalo-eslint-plugin-testdrift', 'testdrift'];

describe('release.yml', () => {
  const build = jobSection(release, 'build');
  const publish = jobSection(release, 'publish');
  const githubRelease = jobSection(release, 'github-release');

  it('runs only when dispatched by hand, from main', () => {
    expect(release).toMatch(/^on:\n {2}workflow_dispatch:\n\n/m);
    expect(build).toContain("    if: github.ref == 'refs/heads/main'\n");
    expect(publish).toContain("    if: github.ref == 'refs/heads/main'\n");
    expect(githubRelease).toContain("    if: github.ref == 'refs/heads/main'\n");
  });

  it('has a build job, a publish job that needs it, and a release job that needs both', () => {
    expect(release.match(/^ {2}[a-z-]+:$/gm)).toEqual(['  build:', '  publish:', '  github-release:']);
    expect(publish).toContain('    needs: build\n');
    expect(githubRelease).toContain('    needs: [build, publish]\n');
  });

  it('grants id-token: write and the release environment only to the publish job', () => {
    expect(release).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(release.match(/id-token: write/g)).toHaveLength(1);
    expect(release.match(/environment:/g)).toHaveLength(1);
    expect(publish).toContain('    permissions:\n      contents: read\n      id-token: write\n');
    expect(publish).toContain('    environment: release\n');
    expect(build).toContain('    permissions:\n      contents: read\n    outputs:');
  });

  it('lets only the last job write to the repository, and lets it do nothing else', () => {
    expect(release.match(/contents: write/g)).toHaveLength(1);
    expect(githubRelease).toContain('    permissions:\n      contents: write\n    steps:');
    expect(githubRelease).not.toMatch(/id-token|environment:|uses:|npm (?:ci|publish)|npx|node /);
    expect(githubRelease.match(/ {8}run: /g)).toHaveLength(1);
  });

  it.skipIf(process.platform === 'win32')('tags the released commit and writes notes with links to the packages', () => {
    const script = /\n {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(githubRelease)?.[1]?.replace(/^ {10}/gm, '') ?? 'exit 9';
    const dir = mkdtempSync(path.join(tmpdir(), 'testdrift-release-'));
    try {
      // Stands in for GitHub's command-line tool: prints what it was asked to do.
      writeFileSync(path.join(dir, 'gh'), '#!/bin/sh\nprintf "%s\\n" "$@"\necho "--- notes"\ncat\n');
      chmodSync(path.join(dir, 'gh'), 0o755);
      const env = { PATH: `${dir}:${process.env['PATH'] ?? ''}`, VERSION: '1.2.3', GITHUB_SHA: 'abc123' };
      const { status, stdout, stderr } = spawnSync('bash', ['-eo', 'pipefail', '-c', script], { env, encoding: 'utf8' });
      expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
      const [command = '', notes = ''] = stdout.split('--- notes\n');
      expect(command.trim().split('\n')).toEqual(
        ['release', 'create', 'v1.2.3', '--target', 'abc123', '--title', 'TestDrift 1.2.3', '--generate-notes', '--notes-file', '-'],
      );
      expect(notes).toMatch(/^ {4}npm install --save-dev testdrift@1\.2\.3\n\n- /);
      for (const name of Object.values(PUBLISHED_NAMES)) expect(notes).toContain(`[${name}](https://www.npmjs.com/package/${name}/v/1.2.3)`);
      expect(notes).toContain('(https://testdrift.sorevalo.com)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('upgrades npm to an exact NPM_RELEASE_VERSION in both jobs, never @latest', () => {
    const version = readNpmReleaseVersion(release);
    expect(checkNpmReleaseVersion(version)).toEqual([]);
    for (const job of [build, publish]) expect(job).toContain('npm install -g "npm@${NPM_RELEASE_VERSION}"');
    expect(release).not.toMatch(/npm@latest/);
  });

  it('checks, tests, guards, packs, and uploads in the build job', () => {
    expectInOrder(build, [
      'run: npm ci\n',
      'run: npm run lint\n',
      'run: npm run build\n',
      'run: npm test\n',
      'run: npm run sync-version -- --check\n',
      'run: node scripts/check-release.mjs\n',
      'npm pack -w packages/core -w packages/eslint-plugin -w packages/cli --pack-destination "$RUNNER_TEMP/tarballs"\n',
      'uses: actions/upload-artifact@',
    ]);
    expect(build).toContain('          name: npm-tarballs\n');
    expect(build).toContain('          if-no-files-found: error\n');
    expect(build).not.toMatch(/npm publish/);
  });

  it('packs and checks the tarballs under the npm names, the CLI as unscoped testdrift', () => {
    const names = PUBLISHED_WORKSPACES.map((dir) => PUBLISHED_NAMES[/** @type {keyof typeof PUBLISHED_NAMES} */ (dir)]);
    expect(PACKAGES_IN_ORDER.map((base) => `${base}-1.2.3.tgz`)).toEqual(names.map((name) => tarballFileName(name, '1.2.3')));
    const loop = `          for name in ${PACKAGES_IN_ORDER.join(' ')}; do\n`;
    expect(build).toContain(loop);
    expect(publish).toContain(loop);
    expect(release).not.toContain('sorevalo-testdrift-${VERSION}');
    expect(release).not.toContain('sorevalo-testdrift;');
    expect(release).toContain('      - name: Publish testdrift (CLI)\n');
  });

  it('only downloads the tarballs and publishes core, then the ESLint plugin, then the CLI', () => {
    const uses = [...publish.matchAll(/uses: ([\w.-]+\/[\w.-]+)@/g)].map((match) => match[1]);
    expect(uses).toEqual(['actions/setup-node', 'actions/download-artifact']);
    expect(publish).not.toMatch(/npm (ci|install(?! -g "npm@)|run|test)|node scripts|actions\/checkout/);
    expect(publish).toContain('          name: npm-tarballs\n');
    expect(publish).toContain('          digest-mismatch: error\n');
    expectInOrder(
      publish,
      ['uses: actions/download-artifact@', ...PACKAGES_IN_ORDER.map((name) => `run: npm publish "./${name}-\${VERSION}.tgz" --provenance --access public\n`)],
    );
    expect(release.match(/npm publish/g)).toHaveLength(3);
  });
});

describe.each([
  ['ci.yml', ci],
  ['release.yml', release],
])('%s', (_name, text) => {
  it('pins every action by full commit SHA', () => {
    const uses = [...text.matchAll(/uses: (\S+)/g)].map((match) => match[1] ?? '');
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });

  it('checks out without persisting credentials', () => {
    const checkouts = text.match(/uses: actions\/checkout@\S+[^\n]*\n {8}with:\n {10}persist-credentials: false\n/g) ?? [];
    expect(checkouts.length).toBe((text.match(/uses: actions\/checkout@/g) ?? []).length);
  });

  it('reads contents only at the workflow level', () => {
    expect(text).toMatch(/^permissions:\n {2}contents: read\n\n/m);
  });
});

describe('interpretNpmView', () => {
  it('reads a published version', () => {
    expect(interpretNpmView({ status: 0, stdout: '"0.1.0"\n', stderr: '' }, '0.1.0')).toBe('published');
  });

  it('treats an empty answer and E404 as unpublished', () => {
    expect(interpretNpmView({ status: 0, stdout: '', stderr: '' }, '0.1.1')).toBe('unpublished');
    const e404 = JSON.stringify({ error: { code: 'E404', summary: 'No match found for version 0.1.1' } });
    expect(interpretNpmView({ status: 1, stdout: e404, stderr: 'npm error code E404\n' }, '0.1.1')).toBe('unpublished');
    expect(interpretNpmView({ status: 1, stdout: '', stderr: 'npm error code E404\n' }, '0.1.1')).toBe('unpublished');
  });

  it('treats any other failure as an error', () => {
    const offline = JSON.stringify({ error: { code: 'ENOTFOUND', summary: 'request failed' } });
    expect(interpretNpmView({ status: 1, stdout: offline, stderr: 'npm error code ENOTFOUND\n' }, '0.1.1')).toBe('error');
    expect(interpretNpmView({ status: 0, stdout: '"0.1.0"', stderr: '' }, '0.1.1')).toBe('error');
    expect(interpretNpmView({ status: 0, stdout: 'not json', stderr: '' }, '0.1.1')).toBe('error');
  });
});

describe('consumer-smoke rulesByFile', () => {
  it('groups unique rule ids by file and names fatal parse errors', () => {
    const output = JSON.stringify([
      { filePath: '/x/tests/bad.spec.js', messages: [{ ruleId: 'b/rule', message: '' }, { ruleId: 'a/rule', message: '' }, { ruleId: 'a/rule', message: '' }] },
      { filePath: '/x/tests/good.spec.ts', messages: [{ ruleId: null, message: 'Parsing error' }] },
    ]);
    expect(rulesByFile(output)).toEqual({ 'bad.spec.js': ['a/rule', 'b/rule'], 'good.spec.ts': ['fatal: Parsing error'] });
  });
});
