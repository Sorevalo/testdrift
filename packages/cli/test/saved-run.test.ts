// `report.json`, which the reporter saves next to its page. That folder is
// passed on as a CI artifact, so the file may only hold what TestDrift needs:
// no e-mail address, no diff, and no folder of the machine.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseReport } from '@sorevalo/testdrift-core';
import { afterAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/index.js';
import { pathWriter } from '../src/report/run-json.js';
import { REPO_ROOT, fakeIo } from './helpers.js';
import { playwrightDir, readReportPage, runPlaywright } from './playwright-run.js';

const dir = playwrightDir();
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('paths in the saved run', () => {
  const write = pathWriter('/Users/ana.b/shop/e2e/tests', '/Users/ana.b/shop', '/Users/ana.b');

  it.each([
    ['/Users/ana.b/shop/e2e/tests/pay.spec.ts:3', 'pay.spec.ts:3'],
    ['at total (/Users/ana.b/shop/e2e/pages/total.ts:4:1)', 'at total (../pages/total.ts:4:1)'],
    ['/Users/ana.b/shop/lib/money.ts', '../../lib/money.ts'],
    ["open '/Users/ana.b/.ssh/id'", "open '~/.ssh/id'"],
    ['cwd: /Users/ana.b', 'cwd: ~'],
    ['/Users/ana.bella/x and /Users/anaxb/y', '/Users/ana.bella/x and /Users/anaxb/y'],
    ['/opt/hostedtoolcache/node', '/opt/hostedtoolcache/node'],
  ])('%s', (text, written) => {
    expect(write(text)).toBe(written);
  });

  it('without a known home folder, or with a slash at its end', () => {
    expect(pathWriter('/work/shop/e2e', '/work/shop', '')('/work/shop/e2e/a.ts and /root/b')).toBe('a.ts and /root/b');
    expect(pathWriter('/work/shop/e2e', '/work/shop', '/root/')('/work/shop/e2e/a.ts and /root/b')).toBe('a.ts and ~/b');
  });
});

describe('the saved run', () => {
  it('keeps only named facts in the saved run, whatever Playwright knows about the commit and this machine', () => {
    const shop = path.join(dir, 'shop');
    mkdirSync(path.join(shop, 'e2e', 'tests'), { recursive: true });
    mkdirSync(path.join(shop, 'e2e', 'pages'));
    writeFileSync(path.join(shop, 'e2e', 'pages', 'total.ts'), `import { expect } from '@playwright/test';\n\nexport function checkTotal(value: string): void {\n  expect(value, 'total').toBe('10');\n}\n`);
    writeFileSync(
      path.join(shop, 'e2e', 'tests', 'pay.spec.ts'),
      `import { homedir } from 'node:os';\nimport { test } from '@playwright/test';\nimport { checkTotal } from '../pages/total';\n\ntest('pays', { annotation: { type: 'issue', description: 'SHOP-1' } }, () => { checkTotal('9'); });\ntest('reads a file', () => { throw new Error('cannot open ' + homedir() + '/secrets/key.pem'); });\n`,
    );
    // What Playwright adds by itself on GitHub Actions.
    const metadata = {
      gitCommit: { hash: 'abcdef1234567', shortHash: 'abcdef1', branch: 'main', subject: 'Fix the total', body: 'PRIVATE-body', author: { name: 'PRIVATE-author', email: 'private-author@corp.test', time: 1 }, committer: { name: 'PRIVATE-committer', email: 'private-committer@corp.test', time: 1 } },
      gitDiff: 'diff --git a/PRIVATE-diff b/PRIVATE-diff',
      ci: { commitHref: 'https://git.corp.test/PRIVATE-commit', commitHash: 'abcdef1234567', prTitle: 'Totals', prHref: 'https://git.corp.test/pull/7', prBaseHash: 'PRIVATE-base', buildHref: 'https://git.corp.test/runs/1' },
      cookies: 'PRIVATE-cookies',
    };
    writeFileSync(path.join(shop, 'playwright.config.ts'), `export default { testDir: './e2e/tests', outputDir: './out', workers: 1, captureGitInfo: { commit: false, diff: false }, metadata: ${JSON.stringify(metadata)}, reporter: [['testdrift/reporter']] };\n`);
    expect(runPlaywright(dir, path.join('shop', 'playwright.config.ts')).stdout).toContain('Report: ');

    const folder = path.join(shop, 'testdrift-report');
    const saved = readFileSync(path.join(folder, 'report.json'), 'utf8');
    const page = readReportPage(folder);
    for (const text of [saved, JSON.stringify(page)]) {
      expect(text).not.toMatch(/PRIVATE|@corp|diff --git/i);
      expect(text).not.toContain(dir);
    }
    expect(saved).not.toContain(homedir());
    // A new field has to be added here on purpose.
    const keys = new Set<string>();
    JSON.parse(saved, (key, value: unknown) => {
      if (key !== '' && !/^\d+$/.test(key)) keys.add(key);
      return value;
    });
    expect([...keys].sort()).toEqual(
      ['actualWorkers', 'annotations', 'attachments', 'branch', 'buildHref', 'ci', 'column', 'config', 'description', 'duration', 'error', 'errors', 'expected', 'file', 'flaky', 'gitCommit', 'hash', 'id', 'line', 'location', 'message', 'metadata', 'parallelIndex', 'prHref', 'prTitle', 'projectName', 'results', 'retry', 'rootDir', 'shard', 'skipped', 'specs', 'startTime', 'stats', 'status', 'stderr', 'stdout', 'steps', 'subject', 'suites', 'tags', 'tests', 'title', 'type', 'unexpected', 'version', 'workerIndex', 'workers'].sort(),
    );
    // What a report shows about the run survives.
    expect(parseReport(saved, { details: true }).info).toMatchObject({ rootDir: '../e2e/tests', commit: 'abcdef1', branch: 'main', commitSubject: 'Fix the total', pullRequestTitle: 'Totals', pullRequestUrl: 'https://git.corp.test/pull/7', buildUrl: 'https://git.corp.test/runs/1' });
  }, 60_000);

  it('leads from the saved run to the failing line, also in a page object outside the test folder', async () => {
    const fake = fakeIo({ cwd: path.join(dir, 'shop'), env: { GITHUB_WORKSPACE: REPO_ROOT } });
    expect(await runCli(['check', 'testdrift-report', '--format', 'github'], fake.io)).toBe(1);
    const shop = path.relative(REPO_ROOT, path.join(dir, 'shop')).split(path.sep).join('/');
    const places = [...fake.stdout().matchAll(/^::error file=([^,]+),line=(\d+),title=([^:]*)::(.*)$/gm)].map(([, file, line, title, message]) => [file, line, title, message?.split('%0A')[0]]);
    expect(places).toEqual([
      [`${shop}/e2e/tests/pay.spec.ts`, '6', 'Failed%3A pay.spec.ts › reads a file [chromium]'.replace(' [chromium]', ' []'), 'cannot open ~/secrets/key.pem'],
      [`${shop}/e2e/pages/total.ts`, '4', 'Failed%3A pay.spec.ts › pays []', 'total: expected "10", received "9"'],
    ]);
  });
});
