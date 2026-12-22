// A real model for the tests: the showcase run with its baseline and history.
import { readFileSync } from 'node:fs';
import { addToHistory, analyzeReports, buildReportModel, buildTestDetails, findRootDir, parseHistory, type AttemptView, type ReportModel, type TestDetails } from '@sorevalo/testdrift-core';

const showcase = (name: string): string => readFileSync(new URL(`../../../fixtures/showcase/${name}`, import.meta.url), 'utf8');

const analysis = analyzeReports({ reportText: showcase('index.html'), baselineText: showcase('baseline.html'), details: true });
const history = addToHistory(parseHistory(showcase('history.json')), analysis.current.run, { verdict: analysis.evaluation.verdict, label: 'nightly 9' });

export const MODEL: ReportModel = buildReportModel(analysis, { title: 'Demo shop', history });

const rootDir = findRootDir(analysis.current.run);
const byId = new Map(analysis.current.run.tests.map((test) => [test.id, test]));

/** Index of the test with this title in this project. */
export function indexOf(title: string, project = 'chromium'): number {
  const index = MODEL.tests.findIndex((test) => test.title.endsWith(title) && test.project === project);
  if (index === -1) throw new Error(`No test "${title}" in ${project}`);
  return index;
}

export function detailsOf(index: number): TestDetails {
  const test = byId.get(MODEL.tests[index]?.id ?? '');
  if (test === undefined) throw new Error(`No test at ${String(index)}`);
  return buildTestDetails(test, rootDir);
}

export function attempt(overrides: Partial<AttemptView> = {}): AttemptView {
  return { status: 'passed', durationMs: 100, startMs: null, worker: 0, errors: [], steps: [], attachments: [], stdout: '', stderr: '', ...overrides };
}
