// The Worker side of the web app: what a drop may contain, the open report,
// its baseline and history, the policy, and errors. Runs in Node; the same
// modules run in the browser Worker.
import { DEFAULT_POLICY, MAX_POLICY_CHARS, POLICY_SCHEMA, analyzeReports, parsePolicy, type ReportModel } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { buildHtmlReport, decodeHtmlReport } from '../../../scripts/lib/html-report.mjs';
import { SAMPLE_NAMES, type InputFile, type SampleName, type WorkerResponse } from '../src/protocol.js';
import { NOTHING_FOUND } from '../src/worker/find.js';
import { MAX_POLICY_BYTES, policyFileText } from '../src/worker/handle.js';
import { expectType, fixture, fixtureBytes, inputFile, showcaseFolder, startWorker, unreadableFile } from './helpers.js';
import { zipOf } from './zip.js';

type Ask = ReturnType<typeof startWorker>;

const files = (...list: InputFile[]) => ({ kind: 'files', files: list }) as const;
const open = (ask: Ask, list: InputFile[], policyText: string | null = null): Promise<WorkerResponse> => ask({ type: 'open', input: files(...list), policyText });
const opened = async (ask: Ask, list: InputFile[], policyText: string | null = null) => expectType(await open(ask, list, policyText), 'report');
const problemOf = async (response: Promise<WorkerResponse>) => expectType(await response, 'error').error;

/** A JSON report with a start time, a shard, and one test per title; `!` marks a failure. */
function report(options: { titles: readonly string[]; startTime?: string; shard?: readonly [number, number]; attachment?: string; errors?: readonly string[] }): string {
  const { titles, startTime, shard, attachment, errors = [] } = options;
  const attachments = attachment === undefined ? [] : [{ name: 'screenshot', contentType: 'image/png', path: attachment }];
  return JSON.stringify({
    config: { shard: shard === undefined ? null : { current: shard[0], total: shard[1] }, workers: 2 },
    suites: [
      {
        title: 'a.spec.ts',
        file: 'a.spec.ts',
        specs: titles.map((name) => {
          const failed = name.endsWith('!');
          const title = name.replace('!', '');
          const result = { workerIndex: 0, parallelIndex: 0, status: failed ? 'failed' : 'passed', duration: 100, retry: 0, attachments, ...(failed ? { errors: [{ message: 'Error: nope' }] } : {}) };
          return { title, tags: [], id: `id-${title}`, file: 'a.spec.ts', line: 3, column: 1, tests: [{ projectName: 'chromium', status: failed ? 'unexpected' : 'expected', annotations: [], results: [result] }] };
        }),
      },
    ],
    errors: errors.map((message) => ({ message })),
    stats: { ...(startTime === undefined ? {} : { startTime }), duration: 1000, expected: 0, skipped: 0, unexpected: 0, flaky: 0 },
  });
}

const day = (number: number, hour = 8): string => `2026-03-0${String(number)}T0${String(hour)}:00:00.000Z`;
const titlesOf = (model: ReportModel): string[] => model.tests.map((test) => test.title);

describe('bundled examples', () => {
  const verdicts: Record<SampleName, string> = { broken: 'FAIL', healthy: 'PASS', slow: 'WARN', empty: 'FAIL' };

  it.each(SAMPLE_NAMES)('%s shows its verdict under the default policy', async (sample) => {
    const response = expectType(await startWorker()({ type: 'open', input: { kind: 'sample', sample }, policyText: null }), 'report');
    expect(response.model.verdict).toBe(verdicts[sample]);
    expect(response.sources.sample).toBe(sample);
    expect(response.model.title).toBe(response.sources.current);
  });

  it('the broken run fills every view and has a screenshot for its failures', async () => {
    const ask = startWorker();
    const { model, sources, report: id } = expectType(await ask({ type: 'open', input: { kind: 'sample', sample: 'broken' }, policyText: null }), 'report');
    expect(sources.baseline).toBe('nightly 1');
    expect(model.problems.length).toBeGreaterThan(3);
    expect(model.timeline?.lanes).toBeGreaterThan(1);
    expect(model.changes?.rows.length).toBeGreaterThan(5);
    expect(model.history?.runs.map((run) => run.label)).toEqual(Array.from({ length: 9 }, (_, index) => `nightly ${String(index + 1)}`));
    const failed = model.tests.findIndex((test) => test.status === 'failed');
    const { details } = expectType(await ask({ type: 'details', report: id, test: failed }), 'details');
    expect(details.id).toBe(model.tests[failed]?.id);
    expect(details.attempts.flatMap((attempt) => attempt.attachments).map((attachment) => attachment.path)).toEqual([expect.stringMatching(/^data\/[0-9a-f]{40}\.png$/)]);
  });

  it('the broken run brings its screenshots along, so that none is ever requested', async () => {
    const ask = startWorker();
    const { model, report: id } = expectType(await ask({ type: 'open', input: { kind: 'sample', sample: 'broken' }, policyText: null }), 'report');
    const pictures = new Set<string>();
    for (const test of model.tests.keys()) {
      const { details } = expectType(await ask({ type: 'details', report: id, test }), 'details');
      for (const { path } of details.attempts.flatMap((attempt) => attempt.attachments)) {
        const { file } = expectType(await ask({ type: 'attachment', report: id, test, path: path ?? '' }), 'attachment');
        const bytes = new Uint8Array(await (file ?? new Blob()).arrayBuffer());
        expect([path, String.fromCharCode(...bytes.slice(0, 4)), String.fromCharCode(...bytes.slice(8, 12))]).toEqual([path, 'RIFF', 'WEBP']);
        pictures.add(path ?? '');
      }
    }
    expect(pictures.size).toBe(11);
  });
});

describe('what a drop may contain', () => {
  it('one report file, named after the file, with the verdict and Markdown of core', async () => {
    const ask = startWorker();
    for (const name of ['reports/flaky.json', 'reports-html/flaky.html']) {
      const text = fixture(name);
      const { model, sources } = await opened(ask, [inputFile(name.split('/')[1] ?? '', text)]);
      const analysis = analyzeReports({ reportText: text });
      expect(model.verdict).toBe(analysis.evaluation.verdict);
      expect(model.markdown).toBe(analysis.markdown);
      expect(sources).toEqual({ sample: null, current: name.split('/')[1], baseline: null, notes: [] });
    }
  });

  it('a playwright-report folder, whose screenshots can be shown', async () => {
    const ask = startWorker();
    const { model, sources, report: id } = await opened(ask, showcaseFolder());
    expect(sources.current).toBe('playwright-report');
    const test = model.tests.findIndex((entry) => entry.status === 'failed');
    const { details } = expectType(await ask({ type: 'details', report: id, test }), 'details');
    const path = details.attempts.at(-1)?.attachments[0]?.path ?? '';
    const { file } = expectType(await ask({ type: 'attachment', report: id, test, path }), 'attachment');
    expect(file?.type).toBe('image/png');
    expect(new Uint8Array(await (file ?? new Blob()).arrayBuffer())).toEqual(fixtureBytes(`showcase/${path}`));
  });

  it('the ZIP file of a CI artifact, with and without a folder inside', async () => {
    const ask = startWorker();
    const images = showcaseFolder().slice(1, 3);
    for (const folder of ['', 'playwright-report/']) {
      const zip = zipOf([
        { path: `${folder}index.html`, content: fixture('showcase/index.html'), streamed: true },
        ...(await Promise.all(images.map(async ({ path, file }) => ({ path: `${folder}${path.replace('playwright-report/', '')}`, content: new Uint8Array(await file.arrayBuffer()) })))),
      ]);
      const { model, sources } = await opened(ask, [inputFile('artifact.zip', zip)]);
      expect(model.counts.total).toBe(50);
      expect(sources.current).toBe(folder === '' ? 'artifact.zip' : 'artifact.zip/playwright-report');
    }
  });

  it('a folder with other files, of which only the report is read', async () => {
    const { sources } = await opened(startWorker(), [
      inputFile('work/package.json', '{"name":"shop"}'),
      inputFile('work/notes.html', '<p>hello</p>'),
      inputFile('work/node_modules/x/report.json', fixture('reports/healthy.json')),
      inputFile('work/playwright-report/trace/index.html', '<!doctype html><title>Playwright Trace Viewer</title>'),
      inputFile('work/playwright-report/index.html', fixture('reports-html/flaky.html')),
      unreadableFile('work/huge.json', DEFAULT_POLICY.limits.maxReportBytes + 1),
    ]);
    expect(sources.current).toBe('work/playwright-report');
    expect(sources.notes).toEqual([expect.stringMatching(/^work\/huge\.json was left out: The report file is \d+ bytes, above limits\.maxReportBytes/)]);
  });

  it('nothing it knows: says what to open', async () => {
    const ask = startWorker();
    expect(await problemOf(open(ask, [inputFile('a/readme.md', ''), inputFile('a/package.json', '{}')]))).toEqual({ kind: 'input', message: NOTHING_FOUND, path: null, entry: null });
    expect((await problemOf(open(ask, [inputFile('empty.zip', zipOf([]))]))).message).toBe(NOTHING_FOUND);
  });

  it('files that look like a report but are something else, with the next step', async () => {
    const ask = startWorker();
    const blob = inputFile('blob-report-1.zip', zipOf([{ path: 'report.jsonl', content: '{}' }]));
    expect((await problemOf(open(ask, [blob]))).message).toBe(
      'blob-report-1.zip is a blob report. Join the blob reports with "npx playwright merge-reports --reporter=html", then open the playwright-report folder.',
    );
    const trace = inputFile('failure.zip', zipOf([{ path: '0-trace.trace', content: '{}' }]));
    expect((await problemOf(open(ask, [trace]))).message).toBe('failure.zip is a trace, not a report. Open it with "npx playwright show-trace failure.zip".');
    const page = inputFile('index.html', '<!doctype html>\n<html><head><meta name="generator" content="TestDrift 0.4.0"></head></html>');
    expect((await problemOf(open(ask, [page]))).message).toMatch(/^index\.html is a page that TestDrift made from a Playwright report\./);
    // Next to a real report they are only mentioned.
    const { sources } = await opened(ask, [blob, trace, inputFile('report.json', fixture('reports/healthy.json'))]);
    expect(sources.current).toBe('report.json');
    expect(sources.notes).toHaveLength(2);
  });

  it('the saved run next to a page that the TestDrift reporter wrote', async () => {
    const page = '<!doctype html>\n<html><head><meta name="generator" content="TestDrift 0.4.0"></head></html>';
    const { sources, model } = await opened(startWorker(), [inputFile('testdrift-report/index.html', page), inputFile('testdrift-report/report.json', fixture('reports/slow.json'))]);
    expect(sources.current).toBe('testdrift-report/report.json');
    expect(model.verdict).toBe('WARN');
  });
});

describe('several reports at once', () => {
  it('the newest is open, compared with the one before it, and the rest is history', async () => {
    const { model, sources } = await opened(startWorker(), [
      inputFile('second.json', report({ titles: ['a', 'b'], startTime: day(2) })),
      inputFile('third.json', report({ titles: ['a!', 'b'], startTime: day(3) })),
      inputFile('first.json', report({ titles: ['a', 'b!'], startTime: day(1) })),
    ]);
    expect(sources).toMatchObject({ current: 'third.json', baseline: 'second.json', notes: ['The newest of 3 runs is open, compared with the one before it.'] });
    expect(model.changes?.rows.map((row) => [row.title, row.kind])).toEqual([['a', 'new-failure']]);
    expect(model.history?.runs.map((run) => [run.label, run.verdict])).toEqual([['first.json', 'FAIL'], ['second.json', 'PASS'], ['third.json', 'FAIL']]);
  });

  it('the shards of one run become one run, and a missing one is named', async () => {
    const ask = startWorker();
    const shard = (number: number, titles: readonly string[]) => inputFile(`shard-${String(number)}/report.json`, report({ titles, startTime: day(1), shard: [number, 3] }));
    const { model, sources } = await opened(ask, [shard(1, ['a']), shard(3, ['c!'])]);
    expect(titlesOf(model)).toEqual(['a', 'c']);
    expect(model.run).toMatchObject({ reports: 2, missingShards: [2] });
    expect(sources.current).toBe('shard-1/report.json and 1 more report');
    expect(sources.notes).toEqual(['2 reports without a common test are shown as one run.']);
    expect((await opened(ask, [shard(1, ['a']), shard(2, ['b']), shard(3, ['c'])])).model.run.missingShards).toEqual([]);
  });

  it('a shard that got no tests is part of the run, and it is named', async () => {
    // Like an HTML report, these do not say which shard they are.
    const shard = (number: number, titles: readonly string[], errors: readonly string[] = []) => inputFile(`shard-${String(number)}/report.json`, report({ titles, startTime: `2026-03-01T08:0${String(number)}:00.000Z`, errors }));
    const { model, sources } = await opened(startWorker(), [shard(1, ['a!']), shard(2, ['b']), shard(3, [])]);
    expect(titlesOf(model)).toEqual(['a', 'b']);
    expect(sources).toMatchObject({ baseline: null, notes: ['3 reports without a common test are shown as one run.', 'shard-3/report.json has no tests.'] });

    // A run in which Playwright found nothing is not hidden behind the others.
    const nothingRan = await opened(startWorker(), [shard(1, ['a!']), shard(2, ['b']), shard(3, [], ['Error: No tests found'])]);
    expect(nothingRan.model.summary).toContain('contains no tests');
    expect(nothingRan.sources.notes).toEqual(['The newest of 2 runs is open, compared with the one before it.']);
    const nothingRanFirst = await opened(startWorker(), [shard(1, [], ['Error: No tests found']), shard(2, ['b'])]);
    expect(nothingRanFirst.sources.notes).toEqual(['The newest of 2 runs is open, compared with the one before it.', 'shard-1/report.json has no tests.']);
  });

  it('attachments of joined reports come from the right folder', async () => {
    const ask = startWorker();
    const part = (name: string, title: string) => [
      inputFile(`${name}/report.json`, report({ titles: [title], startTime: day(1), attachment: 'data/shot.png' })),
      inputFile(`${name}/data/shot.png`, name),
    ];
    const { model, report: id } = await opened(ask, [...part('web', 'a'), ...part('api', 'b')]);
    const contentOf = async (title: string): Promise<string> => {
      const response = expectType(await ask({ type: 'attachment', report: id, test: model.tests.findIndex((test) => test.title === title), path: 'data/shot.png' }), 'attachment');
      return response.file?.text() ?? 'missing';
    };
    expect([await contentOf('a'), await contentOf('b')]).toEqual(['web', 'api']);
  });

  it('one run in two formats is shown once, from its HTML report', async () => {
    const entries = decodeHtmlReport(fixture('reports-html/healthy.html'));
    const index = { ...(entries.get('report.json') as object), startTime: Date.parse(day(1)) };
    const html = buildHtmlReport(index, [...entries].filter(([name]) => name !== 'report.json').map(([name, value]) => ({ fileId: name.replace('.json', ''), value })));
    const data = JSON.parse(fixture('reports-html/healthy.json')) as { stats: object };
    const json = JSON.stringify({ ...data, stats: { ...data.stats, startTime: day(1) } });
    for (const list of [
      [inputFile('out/results.json', json), inputFile('out/html/index.html', html)],
      [inputFile('out/z/results.json', json), inputFile('out/index.html', html)],
    ]) {
      const { sources, model } = await opened(startWorker(), list);
      expect(model.run.format).toBe('html');
      expect(sources.baseline).toBeNull();
      expect(sources.notes).toEqual([expect.stringMatching(/^out\/(?:z\/)?results\.json is the same run as out(?:\/html)?, so it was left out\.$/)]);
    }
  });

  it('a damaged report among good ones is left out and named', async () => {
    const { sources } = await opened(startWorker(), [inputFile('x/good.json', fixture('reports/healthy.json')), inputFile('x/bad.json', '{"suites":[{}],"stats":')]);
    expect(sources.current).toBe('x/good.json');
    expect(sources.notes).toEqual([expect.stringMatching(/^x\/bad\.json was left out: The report is not valid JSON/)]);
  });
});

describe('files of attachments', () => {
  const path = '/home/runner/work/shop/test-results/cart-adds-chromium/test-failed-1.png';

  it('a JSON report finds them by folder and name, wherever it ran', async () => {
    const ask = startWorker();
    const { report: id } = await opened(ask, [
      inputFile('artifact/results.json', report({ titles: ['a!'], startTime: day(1), attachment: path })),
      inputFile('artifact/test-results/cart-adds-chromium/test-failed-1.png', 'right'),
      inputFile('artifact/test-results/cart-removes-chromium/test-failed-1.png', 'wrong'),
    ]);
    const { file } = expectType(await ask({ type: 'attachment', report: id, test: 0, path }), 'attachment');
    expect(await file?.text()).toBe('right');
  });

  it('are null when they were not opened, not certain, or not of this test', async () => {
    const ask = startWorker();
    const { report: id } = await opened(ask, [
      inputFile('results.json', report({ titles: ['a!'], startTime: day(1), attachment: path })),
      inputFile('test-failed-1.png', 'only the name agrees'),
    ]);
    for (const asked of [path, 'results.json', '../results.json']) {
      expect(expectType(await ask({ type: 'attachment', report: id, test: 0, path: asked }), 'attachment').file).toBeNull();
    }
  });

  it('never carry a type that a browser would run', async () => {
    const ask = startWorker();
    const text = report({ titles: ['a!'], startTime: day(1), attachment: 'data/page.html' }).replaceAll('image/png', 'text/html');
    const { report: id } = await opened(ask, [inputFile('r/report.json', text), inputFile('r/data/page.html', `<script>1</script>${' '.repeat(200_001)}`)]);
    const { file } = expectType(await ask({ type: 'attachment', report: id, test: 0, path: 'data/page.html' }), 'attachment');
    expect(file?.type).toBe('application/octet-stream');
  });

  it('small text is part of the details', async () => {
    const ask = startWorker();
    const text = report({ titles: ['a!'], startTime: day(1), attachment: 'data/context.md' }).replaceAll('image/png', 'text/markdown');
    const { report: id } = await opened(ask, [inputFile('r/report.json', text), inputFile('r/data/context.md', '# Page')]);
    const { details } = expectType(await ask({ type: 'details', report: id, test: 0 }), 'details');
    expect(details.attempts[0]?.attachments[0]).toMatchObject({ kind: 'text', text: '# Page', path: null });
  });

  it('questions about a report that is not open any more are refused', async () => {
    const ask = startWorker();
    const first = await opened(ask, [inputFile('a.json', fixture('reports/healthy.json'))]);
    await opened(ask, [inputFile('b.json', fixture('reports/flaky.json'))]);
    expect((await problemOf(ask({ type: 'details', report: first.report, test: 0 }))).message).toBe('This report is not open any more.');
    expect((await problemOf(ask({ type: 'details', report: first.report + 1, test: 9999 }))).message).toBe('This report is not open any more.');
  });
});

describe('baseline', () => {
  const pair = [
    ['reports', 'compare-baseline.json', 'compare-pr.json'],
    ['reports-html', 'compare-baseline.json', 'compare-pr.html'],
  ] as const;

  it.each(pair)('%s: %s against %s gives the Markdown of core, and removing it takes that back', async (folder, baseline, current) => {
    const ask = startWorker();
    const [reportText, baselineText] = [fixture(`${folder}/${current}`), fixture(`${folder}/${baseline}`)];
    const alone = await opened(ask, [inputFile(current, reportText)]);
    const compared = expectType(await ask({ type: 'baseline', input: files(inputFile(baseline, baselineText)), policyText: null }), 'report');
    const analysis = analyzeReports({ reportText, baselineText });
    expect(compared.report).toBe(alone.report);
    expect(compared.sources.baseline).toBe(baseline);
    expect(compared.model.verdict).toBe('WARN');
    expect(compared.model.markdown).toBe(analysis.markdown);
    expect(compared.model.changes?.rows.some((row) => row.kind === 'slower')).toBe(true);
    const removed = expectType(await ask({ type: 'baseline', input: null, policyText: null }), 'report');
    expect(removed.model).toEqual(alone.model);
  });

  it('names the baseline in its errors, guards its size, and keeps the comparison on screen', async () => {
    const ask = startWorker();
    await opened(ask, [inputFile('pr.json', fixture('reports/compare-pr.json'))]);
    const setBaseline = (file: InputFile, policyText: string | null = null) => ask({ type: 'baseline', input: files(file), policyText });
    expect(await problemOf(setBaseline(inputFile('bad.json', '{')))).toMatchObject({ kind: 'syntax', path: '$', message: expect.stringContaining('The baseline report is not valid JSON') as string });
    const small = JSON.stringify({ version: 1, limits: { maxReportBytes: 100 } });
    expect(await problemOf(setBaseline(unreadableFile('big.json', 101), small))).toEqual({ kind: 'size', path: '$', message: 'The baseline report file is 101 bytes, above limits.maxReportBytes (100 bytes).', entry: null });
    expect(expectType(await ask({ type: 'judge', policyText: null }), 'report').sources).toMatchObject({ current: 'pr.json', baseline: null });
  });

  it('needs an open report', async () => {
    expect((await problemOf(startWorker()({ type: 'baseline', input: null, policyText: null }))).message).toBe('Open a report first.');
  });
});

describe('history', () => {
  it('takes earlier reports and a history file of the CLI, and leaves later runs out', async () => {
    const ask = startWorker();
    const { sources } = await opened(ask, showcaseFolder());
    expect(sources.baseline).toBeNull();
    const add = (...list: InputFile[]) => ask({ type: 'history', input: files(...list), policyText: null });
    const withFile = expectType(await add(inputFile('history.json', fixture('showcase/history.json'))), 'report');
    expect(withFile.model.history?.runs).toHaveLength(9);
    expect(withFile.sources.notes).toEqual([]);
    const withReport = expectType(await add(inputFile('old.html', fixture('showcase/baseline.html'))), 'report');
    // The same run as the first one of the file, now with the name of the report.
    expect(withReport.model.history?.runs.map((run) => run.label)).toEqual(['old.html', ...Array.from({ length: 7 }, (_, index) => `nightly ${String(index + 2)}`), 'playwright-report']);
  });

  it('says so when a file holds nothing earlier, and when a history is opened as a report', async () => {
    const ask = startWorker();
    await opened(ask, [inputFile('old.html', fixture('showcase/baseline.html'))]);
    expect((await problemOf(ask({ type: 'history', input: files(...showcaseFolder()), policyText: null }))).message).toBe(
      'These runs are not older than the open one. Open the newest report, then add the earlier ones here.',
    );
    expect((await problemOf(open(ask, [inputFile('history.json', fixture('showcase/history.json'))]))).message).toBe('This is a history file. Open a report first, then add the file in the History view.');
    expect((await problemOf(open(ask, [inputFile('history.json', '{"version":1,"tests":[1]}')]))).path).toBe('$.tests[0]');
  });

  it('judges earlier reports with the policy that applies now', async () => {
    const ask = startWorker();
    await opened(ask, [inputFile('1.json', report({ titles: ['a!'], startTime: day(1) })), inputFile('2.json', report({ titles: ['a'], startTime: day(2) }))]);
    const lenient = JSON.stringify({ version: 1, failOn: { failedTests: 5 } });
    expect(expectType(await ask({ type: 'judge', policyText: lenient }), 'report').model.history?.runs.map((run) => run.verdict)).toEqual(['PASS', 'PASS']);
    expect(expectType(await ask({ type: 'judge', policyText: null }), 'report').model.history?.runs.map((run) => run.verdict)).toEqual(['FAIL', 'PASS']);
  });
});

describe('policy', () => {
  const relaxed = JSON.stringify({ version: 1, failOn: { failedTests: 1, skippedWithoutReason: 1 }, warnOn: { flakyTests: 1, retriedShare: 0.5 } });

  it('judges exactly like core with the same policy file, also a report that is open already', async () => {
    const ask = startWorker();
    const text = fixture('reports/flaky.json');
    const direct = await opened(ask, [inputFile('flaky.json', text)], relaxed);
    expect(direct.model.verdict).toBe('PASS');
    expect(direct.model.markdown).toBe(analyzeReports({ reportText: text, policyText: relaxed }).markdown);
    await opened(ask, [inputFile('flaky.json', text)]);
    const again = expectType(await ask({ type: 'judge', policyText: relaxed }), 'report');
    expect({ ...again.model, title: '' }).toEqual({ ...direct.model, title: '' });
  });

  it('applies its size limit to a file before reading it', async () => {
    const policyText = JSON.stringify({ version: 1, limits: { maxReportBytes: 100 } });
    expect(await problemOf(open(startWorker(), [unreadableFile('big.json', 101)], policyText))).toEqual({
      kind: 'size',
      path: '$',
      message: 'The report file is 101 bytes, above limits.maxReportBytes (100 bytes).',
      entry: null,
    });
  });

  it('sends the built-in default and a valid version 1 file for it', async () => {
    const response = expectType(await startWorker()({ type: 'policy', input: { kind: 'default' } }), 'policy');
    expect(response.policy).toEqual(DEFAULT_POLICY);
    expect(response.fileText).toBe(policyFileText(DEFAULT_POLICY));
    expect(JSON.parse(response.fileText)).toEqual({ $schema: POLICY_SCHEMA.$id, ...DEFAULT_POLICY });
    expect(parsePolicy(response.fileText)).toEqual(DEFAULT_POLICY);
  });

  it('completes a partial policy with the defaults, from text and from a file', async () => {
    const ask = startWorker();
    const text = '{"version":1,"failOn":{"failedTests":3}}';
    const expected = { ...DEFAULT_POLICY, failOn: { ...DEFAULT_POLICY.failOn, failedTests: 3 } };
    expect(expectType(await ask({ type: 'policy', input: { kind: 'text', text } }), 'policy').policy).toEqual(expected);
    expect(expectType(await ask({ type: 'policy', input: { kind: 'file', file: new File([text], 'team.json') } }), 'policy').policy).toEqual(expected);
  });

  it('rejects unknown keys, empty values, and bad JSON with their paths', async () => {
    const ask = startWorker();
    const pathOf = async (text: string): Promise<string | null> => (await problemOf(ask({ type: 'policy', input: { kind: 'text', text } }))).path;
    expect(await pathOf('{"version":1,"nope":1}')).toBe('$.nope');
    expect(await pathOf('{"version":1,"warnOn":{"retriedShare":null}}')).toBe('$.warnOn.retriedShare');
    expect(await pathOf('{')).toBe('$');
    const bad = await problemOf(ask({ type: 'judge', policyText: '{"version":1,"warnOn":{"retriedShare":1.5}}' }));
    expect(bad.message).toBe('Invalid policy at $.warnOn.retriedShare: expected a number from 0 to 1, found 1.5.');
  });

  it('guards the size of a policy file before reading it, like the CLI', async () => {
    const { file } = unreadableFile('policy.json', MAX_POLICY_BYTES + 1);
    const error = await problemOf(startWorker()({ type: 'policy', input: { kind: 'file', file } }));
    expect(error).toMatchObject({ kind: 'size', path: '$' });
    expect(MAX_POLICY_BYTES).toBe(MAX_POLICY_CHARS * 3);
  });
});

describe('errors', () => {
  it('carry the JSON path, and the entry for an HTML report', async () => {
    const ask = startWorker();
    expect(await problemOf(open(ask, [inputFile('a.json', '{"suites": 1, "stats": {"duration": 1, "expected": 0, "skipped": 0, "unexpected": 0, "flaky": 0}}')]))).toMatchObject({ kind: 'shape', path: '$.suites', entry: null });
    expect(await problemOf(open(ask, [inputFile('notes.json', '{"stats": ')]))).toMatchObject({ kind: 'syntax', path: '$' });
    expect(await problemOf(open(ask, [inputFile('index.html', '<html>playwrightReportBase64</html>')]))).toMatchObject({ kind: 'container' });
  });

  it('turn an unexpected failure into an answer', async () => {
    const file = new File(['{}'], 'gone.json');
    file.text = () => Promise.reject(new TypeError('The file is gone'));
    expect(await problemOf(open(startWorker(), [{ path: 'gone.json', file }]))).toEqual({ kind: 'internal', message: 'Unexpected error: The file is gone', path: null, entry: null });
  });

  it('leave the open report as it was', async () => {
    const ask = startWorker();
    const first = await opened(ask, [inputFile('a.json', fixture('reports/healthy.json'))]);
    await problemOf(open(ask, [inputFile('b.json', '{')]));
    expect(expectType(await ask({ type: 'judge', policyText: null }), 'report').model).toEqual(first.model);
  });

  it('requests are answered from the state after those before them', async () => {
    const ask = startWorker();
    const [, judged] = await Promise.all([open(ask, [inputFile('a.json', fixture('reports/slow.json'))]), ask({ type: 'judge', policyText: null })]);
    expect(expectType(judged, 'report').sources.current).toBe('a.json');
  });

  it('answers can cross the Worker boundary', async () => {
    const ask = startWorker();
    const response = await open(ask, showcaseFolder());
    expect(structuredClone(response)).toEqual(response);
  });
});
