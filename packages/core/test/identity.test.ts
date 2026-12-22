// Pairing the tests of two runs. Playwright's JSON reporter writes the id a
// test has in the first project of the run; its HTML reporter writes the id of
// each project. Seen with Playwright 1.65.1 on a run with two projects.
import { describe, expect, it } from 'vitest';
import { analyzeReports, buildReportModel, matchKeys, readPlaywrightReport } from '../src/index.js';
import { report, spec, type JsonRecord } from './helpers.js';
import { htmlFromJsonReport } from './html-helpers.js';

/** One spec that runs in several projects, as the JSON reporter writes it: one id, one entry per project. */
function specInProjects(title: string, id: string, projects: Readonly<Record<string, string>>): JsonRecord {
  const entry = spec({ id, title });
  const [test] = entry.tests as JsonRecord[];
  entry.tests = Object.entries(projects).map(([projectName, status]) => ({ ...test, projectName, status, results: [{ ...((test?.results as JsonRecord[])[0] ?? {}), status: status === 'unexpected' ? 'failed' : 'passed' }] }));
  return entry;
}

const both = { chromium: 'expected', firefox: 'unexpected' };
const json = report([specInProjects('pays', 'file-chromium1', both), specInProjects('ships', 'file-chromium2', both)]);
/** The same run in HTML: every project has its own id. */
const html = htmlFromJsonReport({
  ...json,
  suites: (json.suites as JsonRecord[]).map((suite) => ({
    ...suite,
    specs: (suite.specs as JsonRecord[]).flatMap((entry) => (entry.tests as JsonRecord[]).map((test) => ({ ...entry, id: `${String(entry.id)}-${String(test.projectName)}`, tests: [test] }))),
  })),
});

describe('pairing two runs', () => {
  it('finds the same tests in the JSON and the HTML report of one run with several projects', () => {
    for (const [reportText, baselineText] of [[JSON.stringify(json), html], [html, JSON.stringify(json)]] as const) {
      const analysis = analyzeReports({ reportText, baselineText });
      expect(analysis.comparison).toMatchObject({ inBoth: 4, added: [], removed: [], newFailures: [], newFlaky: [] });
      expect(buildReportModel(analysis).changes?.rows.map((row) => row.kind)).toEqual(['still-failing', 'still-failing']);
    }
  });

  it('pairs a run of one project with a baseline of all projects', () => {
    // With --project=firefox, the first project of the run is firefox, so the JSON id differs.
    const onlyFirefox = report([specInProjects('pays', 'file-firefox1', { firefox: 'unexpected' }), specInProjects('ships', 'file-firefox2', { firefox: 'expected' })]);
    const { comparison } = analyzeReports({ reportText: JSON.stringify(onlyFirefox), baselineText: JSON.stringify(json) });
    expect(comparison?.inBoth).toBe(2);
    expect(comparison?.newFailures).toEqual([]);
    expect(comparison?.removed.map((test) => test.label)).toEqual(['a.spec.ts › pays [chromium]', 'a.spec.ts › ships [chromium]']);
  });

  it('ignores empty describe titles, which only JSON reports keep', () => {
    const nested = { ...json, suites: (json.suites as JsonRecord[]).map((suite) => ({ ...suite, specs: [], suites: [{ title: '', specs: suite.specs }] })) };
    expect(analyzeReports({ reportText: JSON.stringify(nested), baselineText: html }).comparison).toMatchObject({ inBoth: 4, added: [], removed: [] });
  });

  it('numbers repeated tests, whatever their order', () => {
    const repeated = [specInProjects('pays', 'r1', { chromium: 'expected' }), specInProjects('pays', 'r2', { chromium: 'expected' }), specInProjects('pays', 'r3', { chromium: 'expected' })];
    const keys = (specs: readonly JsonRecord[]): string[] => [...matchKeys(readPlaywrightReport(report(specs)).tests).values()];
    expect(keys(repeated)).toEqual(['a.spec.ts › pays [chromium]', 'a.spec.ts › pays [chromium] #2', 'a.spec.ts › pays [chromium] #3']);
    expect(keys([...repeated].reverse())).toEqual(keys(repeated));
  });
});
