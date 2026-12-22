// Finding the report when none is named: the places Playwright's reporters
// write to by default, or that its documentation uses in examples.
import { stat } from 'node:fs/promises';
import path from 'node:path';

const CANDIDATES = [
  'playwright-report',
  'playwright-report/report.json',
  'playwright-report/results.json',
  'test-results/results.json',
  'test-results/report.json',
  'results.json',
  'report.json',
  'test-results.json',
] as const;

export const SEARCHED_PLACES = 'playwright-report/, test-results/, results.json, report.json, and test-results.json';

/** The first default report below `cwd`, as a relative path; undefined when there is none. */
export async function findReport(cwd: string): Promise<string | undefined> {
  for (const candidate of CANDIDATES) {
    const target = path.join(cwd, ...candidate.split('/'), ...(candidate.endsWith('.json') ? [] : ['index.html']));
    const found = await stat(target).then(
      (entry) => entry.isFile(),
      () => false,
    );
    if (found) return path.join(...candidate.split('/'));
  }
  return undefined;
}
