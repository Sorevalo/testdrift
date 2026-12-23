// The report model that the generated report and the web app share.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_HISTORY,
  addToHistory,
  analyzeReports,
  buildReportModel,
  buildTestDetails,
  findRootDir,
  type Analysis,
  type ReportModel,
} from '../src/index.js';
import { report, result, spec, type JsonRecord } from './helpers.js';

function fixture(name: string): string {
  return readFileSync(new URL(`../../../fixtures/${name}`, import.meta.url), 'utf8');
}

function analyze(name: string, baseline?: string): Analysis {
  return analyzeReports({ reportText: fixture(name), baselineText: baseline === undefined ? undefined : fixture(baseline), details: true });
}

function analyzeSpecs(specs: readonly JsonRecord[], baseline?: readonly JsonRecord[]): Analysis {
  return analyzeReports({ reportText: JSON.stringify(report(specs)), baselineText: baseline === undefined ? undefined : JSON.stringify(report(baseline)), details: true });
}

describe('buildReportModel', () => {
  const analysis = analyze('reports/flaky.json');
  const model = buildReportModel(analysis, { title: 'Demo' });

  it('is plain JSON-safe data with the verdict and Markdown of the CLI', () => {
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
    expect(model).toMatchObject({ modelVersion: 1, title: 'Demo', verdict: 'FAIL', markdown: analysis.markdown });
    expect(model.rules.map((rule) => rule.id)).toEqual(analysis.evaluation.rules.map((rule) => rule.id));
  });

  it('has counts that add up to the total', () => {
    const { total, passed, failed, flaky, skipped } = model.counts;
    expect(model.counts).toMatchObject({ total: 25, executed: 23, passed: 21, failed: 1, flaky: 1, skipped: 2, skippedWithoutReason: 1, retried: 2 });
    expect(passed + failed + flaky + skipped).toBe(total);
    expect(model.tests).toHaveLength(total);
  });

  it('links tests and problems both ways', () => {
    model.problems.forEach((problem, index) => {
      for (const test of [...problem.failed, ...problem.flaky]) expect(model.tests[test]?.problem).toBe(index);
    });
    const linked = model.tests.filter((test) => test.problem !== null);
    expect(linked.map((test) => test.status).sort()).toEqual(['failed', 'flaky']);
    expect(linked.every((test) => test.note !== null)).toBe(true);
  });

  it('explains skipped and slow tests in one line', () => {
    const notes = model.tests.filter((test) => test.status === 'skipped').map((test) => [test.note, test.skippedWithoutReason]);
    expect(notes).toEqual([
      ['DEMO-42: CSV export of the order history is not built yet', false],
      ['Skipped without a reason', true],
    ]);
    const slow = buildReportModel(analyze('reports/slow.json'));
    expect(slow.tests.filter((test) => test.slowOutlier).map((test) => test.note)).toEqual([
      expect.stringMatching(/^32\.\d s, while the median of this file is \d+ ms$/),
      expect.stringMatching(/^32\.\d s, while the median of this file is \d+ ms$/),
    ]);
    expect(slow.health.slowest.slice(0, 2).map((index) => slow.tests[index]?.slowOutlier)).toEqual([true, true]);
  });

  it('has a timeline whose bars point at real attempts', () => {
    const { timeline } = model;
    expect(timeline?.lanes).toBe(4);
    for (const [test, attempt, lane, offset, duration] of timeline?.bars ?? []) {
      expect(model.tests[test]?.attempts).toBeGreaterThan(attempt);
      expect(lane).toBeLessThan(4);
      expect(offset + duration).toBeLessThanOrEqual(Math.ceil(timeline?.spanMs ?? 0) + 1);
    }
  });

  it('is the same for the JSON and the HTML report of one run, except what HTML does not record', () => {
    const neutral = (value: ReportModel): unknown => ({
      ...value,
      run: { ...value.run, format: null, startMs: null, startText: null, workers: null, playwrightVersion: null },
      health: { ...value.health, workerRestarts: null },
      timeline: null,
      markdown: value.markdown.replace(/^\| Worker restarts .*$/m, ''),
    });
    for (const name of ['healthy', 'flaky', 'all-skipped', 'empty', 'merged']) {
      const [json, html] = [buildReportModel(analyze(`reports-html/${name}.json`)), buildReportModel(analyze(`reports-html/${name}.html`))];
      expect(neutral(html)).toEqual(neutral(json));
    }
  });

  it('holds an empty run', () => {
    expect(buildReportModel(analyze('reports/empty.json'))).toMatchObject({ verdict: 'FAIL', tests: [], problems: [], timeline: null, changes: null, history: null });
  });
});

describe('changes', () => {
  const at = (id: string, status: string, duration = 100): JsonRecord =>
    spec({ id, title: id, status, results: status === 'flaky' ? [{ status: 'failed' }, { retry: 1, duration }] : [{ status: status === 'unexpected' ? 'failed' : status === 'skipped' ? 'skipped' : 'passed', duration }] });
  const before = [at('broke', 'expected'), at('still', 'unexpected'), at('fixed', 'unexpected'), at('calmed', 'flaky'), at('shaky', 'expected'), at('slow', 'expected'), at('fast', 'expected', 5000), at('same', 'expected'), at('gone', 'expected'), at('muted', 'expected')];
  const after = [at('broke', 'unexpected'), at('still', 'unexpected'), at('fixed', 'expected'), at('calmed', 'expected'), at('shaky', 'flaky'), at('slow', 'expected', 2000), at('fast', 'expected'), at('same', 'expected', 900), at('new', 'expected'), at('newbad', 'unexpected'), at('muted', 'skipped')];
  const model = buildReportModel(analyzeSpecs(after, before));

  it('names what happened to each test, worst first', () => {
    expect(model.changes?.rows.map((row) => [row.title, row.kind])).toEqual([
      ['broke', 'new-failure'],
      ['newbad', 'new-failure'],
      ['still', 'still-failing'],
      ['shaky', 'new-flaky'],
      ['slow', 'slower'],
      ['gone', 'removed'],
      ['new', 'added'],
      ['muted', 'status'],
      ['calmed', 'fixed'],
      ['fixed', 'fixed'],
      ['fast', 'faster'],
    ]);
    const changeOf = Object.fromEntries(model.tests.map((test) => [test.title, test.change]));
    expect(changeOf).toMatchObject({ broke: 'new-failure', still: 'still-failing', same: null, muted: null, slow: 'slower' });
    expect(model.changes?.rows.find((row) => row.title === 'gone')).toMatchObject({ test: null, before: 'passed', after: null });
  });

  it('counts the new failures of a problem', () => {
    expect(model.problems.map((problem) => problem.newFailures).reduce<number>((sum, value) => sum + (value ?? 0), 0)).toBe(2);
    expect(buildReportModel(analyzeSpecs(after)).problems.every((problem) => problem.newFailures === null)).toBe(true);
  });
});

describe('history in the model', () => {
  it('lists unstable tests with their place in this run and counts the rest', () => {
    const runs = ['healthy', 'flaky'].map((name) => analyze(`reports/${name}.json`));
    let history = EMPTY_HISTORY;
    for (const [index, entry] of runs.entries()) {
      const run = { ...entry.current.run, info: { ...entry.current.run.info, startMs: 1000 * (index + 1) } };
      history = addToHistory(history, run, { verdict: entry.evaluation.verdict, label: `main@${String(index)}` });
    }
    const [, last] = runs;
    if (last === undefined) throw new Error('no run');
    const model = buildReportModel(last, { history });
    expect(model.history?.runs.map((run) => [run.label, run.verdict, run.failed, run.flaky])).toEqual([['main@0', 'PASS', 0, 0], ['main@1', 'FAIL', 1, 1]]);
    expect(model.history?.trends.map((trend) => [trend.kind, trend.outcomes])).toEqual([['new-failure', 'PF'], ['flaky', 'PK']]);
    for (const trend of model.history?.trends ?? []) expect(model.tests[trend.test ?? -1]?.id).toBeDefined();
    expect(model.history?.stableTests).toBe(23);
    expect(buildReportModel(last, { history: { ...history, runs: history.runs.slice(1) } }).history).toBeNull();
  });
});

describe('runs without a name in the history', () => {
  it('only the open one is "this run"; the others have their date', () => {
    const analysis = analyzeSpecs([spec({ id: 'a' })]);
    const { run } = analysis.current;
    const daysLater = (days: number): typeof run => ({ ...run, info: { ...run.info, startMs: (run.info.startMs ?? 0) + days * 86_400_000 } });
    const history = [daysLater(-1), run].reduce((all, entry) => addToHistory(all, entry, { verdict: 'PASS', label: null }), EMPTY_HISTORY);
    expect(buildReportModel(analysis, { history }).history?.runs.map((entry) => [entry.label, entry.startText])).toEqual([
      [null, '2025-12-31 00:00 UTC'],
      ['this run', '2026-01-01 00:00 UTC'],
    ]);
    // A later run in the file is not this one.
    expect(buildReportModel(analysis, { history: addToHistory(history, daysLater(1), { verdict: 'PASS', label: null }) }).history?.runs.map((entry) => entry.label)).toEqual([null, 'this run', null]);
  });
});

describe('buildTestDetails', () => {
  const message = 'Error: boom\n\n  1 | a\n> 2 | b\n    | ^\n    at pay (/home/someone/My Shop/tests/support/pay.ts:2:5)\n    at /home/someone/My Shop/tests/a.spec.ts:9:3';
  const failing: JsonRecord = {
    ...result({ status: 'failed', duration: 80, workerIndex: 3, error: { message: 'Error: boom' } }),
    startTime: '2026-01-01T00:00:00.000Z',
    errors: [{ message }],
    steps: [{ title: 'open /home/someone/My Shop/tests/a.spec.ts', startTime: '2026-01-01T00:00:00.020Z', duration: 10, error: 'x', location: { file: '/home/someone/My Shop/tests/a.spec.ts', line: 9, column: 1 } }],
    attachments: [
      { name: 'trace', contentType: 'application/zip', path: '/home/someone/My Shop/test-results/x/trace.zip' },
      { name: 'screenshot', contentType: 'image/png', path: 'data/1.png' },
      { name: 'video', contentType: 'video/webm', path: 'data/1.webm' },
      { name: 'log', contentType: 'text/plain', body: Buffer.from('at /home/someone/My Shop/package.json').toString('base64') },
      { name: 'blob', contentType: 'application/octet-stream', path: 'data/1.bin' },
    ],
    stdout: [{ text: 'cwd /home/someone/My Shop/tests/x' }],
  };
  const entry = spec({ id: 'x', title: 'pays', file: 'a.spec.ts', status: 'unexpected' });
  (entry.tests as JsonRecord[])[0] = { ...(entry.tests as JsonRecord[])[0], results: [failing] };
  const withRoot = analyzeReports({ reportText: JSON.stringify({ ...report([entry]), config: { rootDir: '/home/someone/My Shop/tests' } }), details: true });
  const withoutRoot = analyzeSpecs([entry]);

  it.each([
    ['recorded in the report', withRoot],
    ['read off a stack line', withoutRoot],
  ])('cuts the root directory out of every text (%s)', (_name, analysis) => {
    const { run } = analysis.current;
    const rootDir = findRootDir(run);
    expect(rootDir).toBe('/home/someone/My Shop/tests');
    const [test] = run.tests;
    if (test === undefined) throw new Error('no test');
    const details = buildTestDetails(test, rootDir);
    const visible = JSON.stringify({ ...details, attempts: details.attempts.map((attempt) => ({ ...attempt, attachments: attempt.attachments.map((attachment) => ({ ...attachment, path: null })) })) });
    expect(visible).not.toContain('/home/someone');
    expect(details.attempts[0]?.errors[0]).toMatchObject({ headline: 'boom', location: 'support/pay.ts:2', stack: ['at pay (support/pay.ts:2:5)', 'at a.spec.ts:9:3'] });
    expect(details.attempts[0]?.steps[0]).toMatchObject({ title: 'open a.spec.ts', offsetMs: 20, failed: true, location: 'a.spec.ts:9' });
    expect(details.attempts[0]?.attachments.map((attachment) => attachment.kind)).toEqual(['trace', 'image', 'video', 'text', 'file']);
    expect(details.attempts[0]?.attachments[3]?.text).toBe('at package.json');
    expect(details.attempts[0]).toMatchObject({ worker: 3, stdout: 'cwd x' });
    expect(JSON.parse(JSON.stringify(details))).toEqual(details);
  });

  it('has no root directory when nothing names one', () => {
    expect(findRootDir(analyzeSpecs([spec()]).current.run)).toBeNull();
  });
});
