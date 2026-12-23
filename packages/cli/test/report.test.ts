// `testdrift report`: the page it writes, its Content-Security-Policy, the
// files next to it, and what it refuses to do.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { ReportModel, TestDetails } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/index.js';
import { REPO_ROOT, fakeIo, fixturePath, htmlPairPath, syntheticHtmlReport, syntheticReport, tempDir } from './helpers.js';

const SHOWCASE = path.join(REPO_ROOT, 'fixtures', 'showcase');

async function run(args: readonly string[], cwd: string) {
  const opened: string[] = [];
  const fake = fakeIo({ cwd });
  const exitCode = await runCli(args, { ...fake.io, openFile: (file) => opened.push(file) });
  return { exitCode, stdout: fake.stdout(), stderr: fake.stderr(), opened };
}

interface Page {
  readonly html: string;
  readonly model: ReportModel;
  readonly details: readonly TestDetails[];
}

function unpack(block: string): unknown {
  return JSON.parse(inflateRawSync(Buffer.from(block, 'base64')).toString('utf8'));
}

/** Reads a generated page the way its own script does. */
function readPage(file: string): Page {
  const html = readFileSync(file, 'utf8');
  const data = /<script type="application\/json" id="testdrift-data">([^<]*)<\/script>/.exec(html)?.[1] ?? '';
  const payload = JSON.parse(data) as { model: string; details: string[] };
  return { html, model: unpack(payload.model) as ReportModel, details: payload.details.flatMap((block) => unpack(block) as TestDetails[]) };
}

/** A JSON report with one failed test that has the given attachments. */
function reportWithAttachments(attachments: readonly { name: string; contentType: string; path?: string; body?: string }[]): string {
  const report = JSON.parse(syntheticReport([{ title: 'fails', status: 'unexpected' }])) as { suites: { specs: { tests: { results: Record<string, unknown>[] }[] }[] }[] };
  const result = report.suites[0]?.specs[0]?.tests[0]?.results[0];
  if (result !== undefined) result.attachments = attachments;
  return JSON.stringify(report);
}

describe('the generated page', () => {
  it('holds the model and the details of every test', async () => {
    const dir = tempDir();
    const result = await run(['report', fixturePath('flaky'), '--title', 'Shop <e2e>'], dir);
    expect(result).toMatchObject({ exitCode: 0, stderr: '', opened: [] });
    const page = readPage(path.join(dir, 'testdrift-report', 'index.html'));
    expect(page.model).toMatchObject({ title: 'Shop <e2e>', verdict: 'FAIL', counts: { total: 25, failed: 1 } });
    expect(page.details.map((test) => test.id)).toEqual(page.model.tests.map((test) => test.id));
    expect(page.html).toContain('<title>FAIL · Shop &lt;e2e&gt;</title>');
    expect(readdirSync(path.join(dir, 'testdrift-report'))).toEqual(['index.html']);
  });

  it('allows exactly its own script and stylesheet, and no connection', async () => {
    const dir = tempDir();
    await run(['report', fixturePath('healthy')], dir);
    const { html } = readPage(path.join(dir, 'testdrift-report', 'index.html'));
    const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? '';
    const hashOf = (text: string): string => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
    expect(policy).toBe(`default-src 'none'; script-src ${hashOf(script)}; style-src ${hashOf(style)}; img-src 'self' data: file:; media-src 'self' data: file:; base-uri 'none'; form-action 'none'`);
    // The policy comes before anything it governs, and nothing is loaded from elsewhere.
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<style>'));
    expect(html).not.toMatch(/<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)=/);
    expect([...html.matchAll(/<script\b/g)]).toHaveLength(2);
  });

  it('keeps markup in titles and errors out of the page source', async () => {
    const dir = tempDir();
    const payload = '</script><script>document.title="xss"</script><!--';
    writeFileSync(path.join(dir, 'report.json'), syntheticReport([{ title: payload, status: 'unexpected', file: `${payload}.spec.ts`, project: payload }]));
    await run(['report', '--title', payload], dir);
    const { html, model } = readPage(path.join(dir, 'testdrift-report', 'index.html'));
    expect(model.tests[0]?.title).toBe(payload);
    expect(html).not.toContain('document.title="xss"');
    expect([...html.matchAll(/<script\b/g)]).toHaveLength(2);
  });

  it('says what to fix, how to run it again, and where the report is', async () => {
    const dir = tempDir();
    const { stdout } = await run(['report', path.join(SHOWCASE, 'index.html'), '--baseline', path.join(SHOWCASE, 'baseline.html')], dir);
    expect(stdout).toMatch(/^\n {2}FAIL {2}\d+ failed, \d+ flaky, \d+ passed, \d+ skipped, in /);
    expect(stdout).toMatch(/\d+ problems to fix:\n +\d+ × {2}\S/);
    expect(stdout).toContain('(new)');
    expect(stdout).toContain('Run the failed tests again:\n    npx playwright test ');
    expect(stdout).toContain(`Report: ${path.join('testdrift-report', 'index.html')}\n`);
  });

  it('cannot be tricked into printing control characters', async () => {
    const dir = tempDir();
    const report = JSON.parse(syntheticReport([{ title: 'x', status: 'unexpected', file: 'a\u001b[2J.spec.ts', project: 'p\u0007' }])) as { suites: { specs: { tests: { results: Record<string, unknown>[] }[] }[] }[] };
    const result = report.suites[0]?.specs[0]?.tests[0]?.results[0];
    if (result !== undefined) result.errors = [{ message: 'Error: boom \u001b]0;title\u0007\r\u001b[1A fake' }];
    writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report));
    // eslint-disable-next-line no-control-regex -- the point is to match control characters.
    expect((await run(['report'], dir)).stdout).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
  });
});

describe('attachments', () => {
  it('copies the files of an HTML report under their own names and shows them', async () => {
    const dir = tempDir();
    const { stdout } = await run(['report', SHOWCASE], dir);
    const page = readPage(path.join(dir, 'testdrift-report', 'index.html'));
    const shown = page.details.flatMap((test) => test.attempts).flatMap((attempt) => attempt.attachments).map((attachment) => attachment.path);
    expect(shown.length).toBeGreaterThan(0);
    const copied = readdirSync(path.join(dir, 'testdrift-report', 'data')).map((name) => `data/${name}`);
    expect(new Set(shown)).toEqual(new Set(copied));
    for (const file of copied) expect(readFileSync(path.join(dir, 'testdrift-report', file))).toEqual(readFileSync(path.join(SHOWCASE, file)));
    expect(stdout).not.toContain('could not be found');
  });

  it('puts screenshots into the page with --single-file', async () => {
    const dir = tempDir();
    await run(['report', SHOWCASE, '--single-file'], dir);
    expect(readdirSync(path.join(dir, 'testdrift-report'))).toEqual(['index.html']);
    const attachments = readPage(path.join(dir, 'testdrift-report', 'index.html')).details.flatMap((test) => test.attempts).flatMap((attempt) => attempt.attachments);
    expect(attachments.every((attachment) => attachment.path === null && Buffer.from(attachment.base64 ?? '', 'base64').subarray(1, 4).toString() === 'PNG')).toBe(true);
  });

  it('takes the files of a JSON report from the working directory only', async () => {
    const outside = tempDir();
    writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    const dir = tempDir();
    mkdirSync(path.join(dir, 'test-results'));
    writeFileSync(path.join(dir, 'test-results', 'shot.png'), 'png');
    writeFileSync(path.join(dir, 'test-results', 'note.txt'), 'a note');
    symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'test-results', 'link.txt'));
    writeFileSync(
      path.join(dir, 'report.json'),
      reportWithAttachments([
        { name: 'shot', contentType: 'image/png', path: path.join(dir, 'test-results', 'shot.png') },
        { name: 'note', contentType: 'text/plain', path: path.join(dir, 'test-results', 'note.txt') },
        { name: 'body', contentType: 'image/png', body: Buffer.from('inline').toString('base64') },
        { name: 'absolute', contentType: 'text/plain', path: path.join(outside, 'secret.txt') },
        { name: 'climbing', contentType: 'text/plain', path: `../${path.basename(outside)}/secret.txt` },
        { name: 'link', contentType: 'text/plain', path: path.join(dir, 'test-results', 'link.txt') },
        { name: 'gone', contentType: 'image/png', path: path.join(dir, 'test-results', 'gone.png') },
      ]),
    );
    const { stdout } = await run(['report'], dir);
    const report = path.join(dir, 'testdrift-report');
    const page = readPage(path.join(report, 'index.html'));
    const attachments = Object.fromEntries((page.details[0]?.attempts[0]?.attachments ?? []).map((attachment) => [attachment.name, attachment]));
    expect(attachments.shot?.path).toMatch(/^data\/[0-9a-f]{40}\.png$/);
    expect(attachments.note).toMatchObject({ path: null, text: 'a note' });
    expect(readFileSync(path.join(report, attachments.body?.path ?? ''), 'utf8')).toBe('inline');
    for (const name of ['absolute', 'climbing', 'link', 'gone']) expect(attachments[name]).toMatchObject({ path: null, text: null, base64: null });
    const everything = [JSON.stringify(page.details), ...readdirSync(path.join(report, 'data')).map((name) => readFileSync(path.join(report, 'data', name), 'utf8'))].join('\n');
    expect(everything).not.toContain('secret');
    expect(everything).not.toContain(dir);
    expect(stdout).toContain('1 attachment could not be found and is not in the report.');
    expect(stdout).toContain('3 attachments outside this folder were not copied.');
  });

  it('takes the files of an HTML report from its data folder only', async () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'secret.png'), 'secret');
    mkdirSync(path.join(dir, 'playwright-report', 'data'), { recursive: true });
    const attachments = ['data/../secret.png', path.join(dir, 'secret.png'), '../secret.png'].map((file) => ({ name: 'shot', contentType: 'image/png', path: file }));
    writeFileSync(path.join(dir, 'playwright-report', 'index.html'), syntheticHtmlReport([{ title: 'fails', status: 'unexpected', attachments }]));
    const { stdout } = await run(['report'], dir);
    expect(stdout).toContain('3 attachments outside this folder were not copied.');
    expect(existsSync(path.join(dir, 'testdrift-report', 'data'))).toBe(false);
  });
});

describe('the output folder', () => {
  it('replaces an earlier TestDrift report and its files', async () => {
    const dir = tempDir();
    await run(['report', SHOWCASE], dir);
    expect(existsSync(path.join(dir, 'testdrift-report', 'data'))).toBe(true);
    expect((await run(['report', fixturePath('healthy')], dir)).exitCode).toBe(0);
    expect(readdirSync(path.join(dir, 'testdrift-report'))).toEqual(['index.html']);
  });

  it('never overwrites a report of another tool', async () => {
    const dir = tempDir();
    cpSync(SHOWCASE, path.join(dir, 'playwright-report'), { recursive: true });
    const before = readFileSync(path.join(dir, 'playwright-report', 'index.html'), 'utf8');
    const result = await run(['report', '--out', 'playwright-report'], dir);
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toContain('The folder "playwright-report" holds another report. Choose an empty folder with --out.');
    expect(readFileSync(path.join(dir, 'playwright-report', 'index.html'), 'utf8')).toBe(before);
    expect(existsSync(path.join(dir, 'playwright-report', 'data'))).toBe(true);
  });

  it('opens the page only with --open', async () => {
    const dir = tempDir();
    expect((await run(['report', fixturePath('healthy'), '--open'], dir)).opened).toEqual([path.join(dir, 'testdrift-report', 'index.html')]);
  });
});

describe('finding the report', () => {
  it('looks in the default places and says what it reads', async () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'results.json'), readFileSync(fixturePath('healthy')));
    for (const command of ['report', 'check']) expect(await run([command], dir)).toMatchObject({ exitCode: 0, stderr: expect.stringContaining('testdrift: reading "results.json".\n') as string });
    mkdirSync(path.join(dir, 'playwright-report'));
    writeFileSync(path.join(dir, 'playwright-report', 'index.html'), readFileSync(htmlPairPath('flaky', 'html')));
    expect(await run(['check'], dir)).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('testdrift: reading "playwright-report".\n') as string });
  });

  it('explains what to pass when there is none', async () => {
    const result = await run(['report'], tempDir());
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toMatch(/^testdrift: error: no report given and none found in playwright-report\/, .*\. Pass the path of a Playwright JSON report, an HTML report folder, or its index\.html\.\n$/);
  });

  it('refuses its own page as input, with a way out', async () => {
    const dir = tempDir();
    await run(['report', fixturePath('healthy')], dir);
    expect((await run(['check', 'testdrift-report'], dir)).stderr).toContain('it holds a page made by "testdrift report". Pass the Playwright report it was made from.');
    // The reporter saves the run next to the page, so its folder works as a baseline.
    writeFileSync(path.join(dir, 'testdrift-report', 'report.json'), readFileSync(fixturePath('compare-baseline')));
    expect((await run(['check', fixturePath('compare-pr'), '--baseline', 'testdrift-report'], dir)).stdout).toContain('### Compare with baseline');
  });
});

describe('baseline and history', () => {
  it('shows what changed since the baseline', async () => {
    const dir = tempDir();
    await run(['report', path.join(SHOWCASE, 'index.html'), '--baseline', path.join(SHOWCASE, 'baseline.html')], dir);
    const { model } = readPage(path.join(dir, 'testdrift-report', 'index.html'));
    expect(model.changes?.rows.filter((row) => row.kind === 'new-failure')).toHaveLength(model.counts.failed);
    expect(model.problems.every((problem) => problem.newFailures === problem.failed.length)).toBe(true);
  });

  it('creates the history file, adds a run once, and shows it from the second run on', async () => {
    const dir = tempDir();
    const history = path.join('.testdrift', 'history.json');
    await run(['report', path.join(SHOWCASE, 'baseline.html'), '--history', history], dir);
    expect(readPage(path.join(dir, 'testdrift-report', 'index.html')).model.history).toBeNull();
    for (let time = 0; time < 2; time++) await run(['report', path.join(SHOWCASE, 'index.html'), '--history', history], dir);
    const { model } = readPage(path.join(dir, 'testdrift-report', 'index.html'));
    expect(model.history?.runs.map((entry) => entry.verdict)).toEqual(['PASS', 'FAIL']);
    expect(readdirSync(path.join(dir, '.testdrift'))).toEqual(['history.json']);
  });

  it('reports a damaged history file and leaves it alone', async () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'history.json'), '{"version": 2}');
    const result = await run(['report', fixturePath('healthy'), '--history', 'history.json'], dir);
    expect(result).toMatchObject({ exitCode: 2, stderr: 'testdrift: error: Invalid history at $.version: expected 1.\n' });
    expect(readFileSync(path.join(dir, 'history.json'), 'utf8')).toBe('{"version": 2}');
  });
});

describe('several reports of one run', () => {
  function shardDir(tests: Parameters<typeof syntheticReport>[0], shards: readonly number[], total = 3): string {
    const dir = tempDir();
    for (const [index, shard] of shards.entries()) {
      mkdirSync(path.join(dir, `shard-${String(shard)}`));
      const test = tests[index];
      writeFileSync(path.join(dir, `shard-${String(shard)}`, 'report.json'), syntheticReport(test === undefined ? [] : [test], { shard: { current: shard, total } }));
    }
    return dir;
  }
  const pathsOf = (...shards: number[]): string[] => shards.map((shard) => path.join(`shard-${String(shard)}`, 'report.json'));

  it('are judged and shown together, without a blob report', async () => {
    const dir = shardDir([{ title: 'a' }, { title: 'b', status: 'unexpected', error: 'Error: boom' }, { title: 'c' }], [1, 2, 3]);
    const check = await run(['check', ...pathsOf(1, 2, 3)], dir);
    expect(check).toMatchObject({ exitCode: 1, stderr: 'testdrift: FAIL: 1 FAIL rule and 0 WARN rules triggered (exit code 1).\n' });
    expect(check.stdout).toContain('1 of 3 tests failed.');
    const report = await run(['report', ...pathsOf(3, 1, 2)], dir);
    expect(report).toMatchObject({ exitCode: 0, stderr: '' });
    const { model } = readPage(path.join(dir, 'testdrift-report', 'index.html'));
    expect(model.tests.map((test) => test.title)).toEqual(['a', 'b', 'c']);
    expect(model.run).toMatchObject({ reports: 3, missingShards: [] });
  });

  it('warn about a shard that is missing', async () => {
    const dir = shardDir([{ title: 'a' }, { title: 'b' }], [1, 3], 4);
    const warning = 'testdrift: warning: the run is not complete, no report covers shards 2, 4.\n';
    const check = await run(['check', ...pathsOf(1, 3)], dir);
    expect(check).toMatchObject({ exitCode: 0, stderr: `${warning}testdrift: PASS: no policy rule triggered (exit code 0).\n` });
    expect(check.stdout).toContain('**This run is not complete: shards 2, 4 have no report here.**');
    expect((await run(['report', ...pathsOf(1, 3)], dir)).stderr).toBe(warning);
  });

  it('keep the screenshots of each report apart', async () => {
    const dir = tempDir();
    for (const [folder, title] of [['web', 'a'], ['api', 'b']] as const) {
      mkdirSync(path.join(dir, folder, 'data'), { recursive: true });
      writeFileSync(path.join(dir, folder, 'data', 'shot.png'), folder);
      const attachments = [{ name: 'shot', contentType: 'image/png', path: 'data/shot.png' }];
      const report = JSON.parse(reportWithAttachments(attachments).replaceAll('fails', title)) as { suites: { file: string; specs: { id: string; file: string }[] }[] };
      writeFileSync(path.join(dir, folder, 'report.json'), JSON.stringify(report).replaceAll('id-0', `id-${title}`));
    }
    await run(['report', path.join('web', 'report.json'), path.join('api', 'report.json')], dir);
    const { details, model } = readPage(path.join(dir, 'testdrift-report', 'index.html'));
    const contents = details.map((test, index) => [model.tests[index]?.title, readFileSync(path.join(dir, 'testdrift-report', test.attempts[0]?.attachments[0]?.path ?? ''), 'utf8')]);
    expect(contents).toEqual([['a', 'web'], ['b', 'api']]);
  });

  describe('one of them without tests', () => {
    /** Reports without a shard number, as every HTML report is. */
    function reportsDir(reports: Readonly<Record<string, string>>): string {
      const dir = tempDir();
      for (const [name, text] of Object.entries(reports)) writeFileSync(path.join(dir, `${name}.json`), text);
      return dir;
    }
    const some = syntheticReport([{ title: 'a' }]);
    const none = syntheticReport([]);
    const nothingFound = none.replace('"errors":[]', '"errors":[{"message":"Error: No tests found"}]');

    it('is a shard that got none: it is named, and the rest is judged', async () => {
      const dir = reportsDir({ one: some, two: none });
      const named = 'testdrift: "two.json" has no tests.\n';
      expect(await run(['check', 'one.json', 'two.json'], dir)).toMatchObject({ exitCode: 0, stderr: `${named}testdrift: PASS: no policy rule triggered (exit code 0).\n` });
      expect(await run(['report', 'two.json', 'one.json'], dir)).toMatchObject({ exitCode: 0, stderr: named });
      expect(readPage(path.join(dir, 'testdrift-report', 'index.html')).model.run.reports).toBe(2);
      writeFileSync(path.join(dir, 'three.json'), none);
      expect((await run(['check', 'one.json', 'two.json', 'three.json'], dir)).stderr).toContain('testdrift: "two.json" and "three.json" have no tests.\n');
    });

    it('is an error when Playwright found nothing to run there', async () => {
      const dir = reportsDir({ api: some, ui: nothingFound });
      expect(await run(['check', 'api.json', 'ui.json'], dir)).toMatchObject({
        exitCode: 2,
        stdout: '',
        stderr: 'testdrift: error: No test ran in "ui.json", and Playwright recorded an error there. Check the test filter (--grep, --project, shard) and the test directory, or leave the report out.\n',
      });
    });

    it('fails like a single empty report when no report has any', async () => {
      const dir = reportsDir({ one: none, two: nothingFound });
      const result = await run(['check', 'one.json', 'two.json'], dir);
      expect(result).toMatchObject({ exitCode: 1, stderr: 'testdrift: FAIL: 1 FAIL rule and 0 WARN rules triggered (exit code 1).\n' });
      expect(result.stdout).toContain('The report contains no tests');
    });
  });

  it('that share tests are different runs, and the message says what to do', async () => {
    const dir = tempDir();
    for (const name of ['old', 'new']) writeFileSync(path.join(dir, `${name}.json`), syntheticReport([{ title: 'a' }]));
    expect(await run(['check', 'old.json', 'new.json'], dir)).toMatchObject({
      exitCode: 2,
      stdout: '',
      stderr: 'testdrift: error: These reports are 2 different runs: "old.json"; "new.json". Pass the reports of one run, and another run with --baseline.\n',
    });
  });

  it('name the report that is damaged', async () => {
    const dir = shardDir([{ title: 'a' }, { title: 'b' }], [1, 2], 2);
    writeFileSync(path.join(dir, 'shard-2', 'report.json'), '{');
    const file = path.join('shard-2', 'report.json');
    expect((await run(['check', ...pathsOf(1, 2)], dir)).stderr).toContain(`The report ${JSON.stringify(file)} is not valid JSON`);
  });
});
