// @ts-check
// The release workflow contract (AGENTS.md §3) and the helpers behind it:
// dispatch-only trigger, the `release` environment, OIDC only on the publish
// job, an exact npm version, the version-exists guard, and the publish order.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkNpmReleaseVersion, readNpmReleaseVersion } from '../check-pins.mjs';
import { interpretNpmView } from '../check-release.mjs';
import { rulesByFile } from '../consumer-smoke.mjs';

/** @param {string} name */
function workflow(name) {
  return readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8');
}

const release = workflow('release.yml');
const ci = workflow('ci.yml');

describe('release.yml', () => {
  it('runs only when dispatched by hand, from main', () => {
    expect(release).toMatch(/^on:\n {2}workflow_dispatch:\n\n/m);
    expect(release).toContain("if: github.ref == 'refs/heads/main'");
  });

  it('grants id-token: write only to the publish job, which uses the release environment', () => {
    expect(release).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(release.match(/id-token: write/g)).toHaveLength(1);
    expect(release.match(/^ {2}[a-z-]+:$/gm)).toEqual(['  publish:']);
    expect(release).toContain('    environment: release\n');
  });

  it('upgrades npm to an exact NPM_RELEASE_VERSION, never @latest', () => {
    const version = readNpmReleaseVersion(release);
    expect(checkNpmReleaseVersion(version)).toEqual([]);
    expect(release).toContain('npm install -g "npm@${NPM_RELEASE_VERSION}"');
    expect(release).not.toMatch(/npm@latest/);
  });

  it('checks, tests, and guards before publishing core, then the ESLint plugin, then the CLI', () => {
    const steps = [
      'npm ci',
      'npm run lint',
      'npm test',
      'npm run build',
      'npm run sync-version -- --check',
      'node scripts/check-release.mjs',
      'npm publish -w packages/core --provenance --access public',
      'npm publish -w packages/eslint-plugin --provenance --access public',
      'npm publish -w packages/cli --provenance --access public',
    ];
    const positions = steps.map((step) => release.indexOf(`run: ${step}\n`));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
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
