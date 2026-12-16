// @ts-check
import { describe, expect, it } from 'vitest';
import { collectPins, isWithinCutoff } from '../check-pins.mjs';
import { findVersionProblems } from '../sync-version.mjs';

/**
 * Builds the root and workspace package entries the scripts work on.
 * @param {{ rootDev?: Record<string, string>, pluginDeps?: Record<string, string>, cliVersion?: string }} [options]
 */
function fakeRepo({ rootDev = { eslint: '10.15.0', 'eslint-plugin-playwright': '2.12.2' }, pluginDeps, cliVersion = '0.1.0' } = {}) {
  const engines = { node: '^22.13.0 || >=24' };
  return {
    root: { dir: '.', file: 'package.json', json: { private: true, devDependencies: rootDev } },
    workspaces: [
      { dir: 'packages/cli', file: 'packages/cli/package.json', json: { name: '@sorevalo/testdrift', version: cliVersion, engines, dependencies: { '@sorevalo/testdrift-core': '0.1.0' } } },
      { dir: 'packages/core', file: 'packages/core/package.json', json: { name: '@sorevalo/testdrift-core', version: '0.1.0', engines } },
      {
        dir: 'packages/eslint-plugin',
        file: 'packages/eslint-plugin/package.json',
        json: {
          name: '@sorevalo/eslint-plugin-testdrift',
          version: '0.1.0',
          engines,
          dependencies: pluginDeps ?? { '@sorevalo/testdrift-core': '0.1.0', 'eslint-plugin-playwright': '^2.12.2' },
          peerDependencies: { eslint: '^10.0.0' },
        },
      },
    ],
  };
}

describe('repository scripts sanity', () => {
  it('treats 2026-11-23 (UTC) as the last day inside the pin cutoff', () => {
    expect(isWithinCutoff('2026-11-23T23:59:59.999Z')).toBe(true);
    expect(isWithinCutoff('2026-11-24T00:00:00.000Z')).toBe(false);
    expect(isWithinCutoff('not a timestamp')).toBe(false);
  });

  it('accepts a consistent repository and reports range and version drift', () => {
    const clean = fakeRepo();
    expect(collectPins(clean).problems).toEqual([]);
    expect(findVersionProblems(clean)).toEqual([]);

    const drifted = fakeRepo({
      rootDev: { eslint: '^10.15.0', 'eslint-plugin-playwright': '2.12.2' },
      pluginDeps: { '@sorevalo/testdrift-core': '0.1.0', 'eslint-plugin-playwright': '^2.12.0' },
      cliVersion: '0.2.0',
    });
    expect(collectPins(drifted).problems).toEqual([
      'package.json devDependencies: eslint must be an exact version (x.y.z), found "^10.15.0"',
      'packages/eslint-plugin/package.json: dependencies eslint-plugin-playwright must be "^2.12.2" (caret range from the root pin), found "^2.12.0"',
    ]);
    expect(findVersionProblems(drifted)).toEqual([
      'published packages disagree on the version: packages/core=0.1.0, packages/eslint-plugin=0.1.0, packages/cli=0.2.0',
    ]);
  });
});
