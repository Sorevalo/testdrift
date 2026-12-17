// Filters for the diagnostics table. Pure functions over the Worker's rows.
import type { TestRow } from './protocol.js';

export const DIAGNOSTICS_FILTERS = ['all', 'failed', 'flaky', 'skip-unreasoned', 'slow'] as const;
export type DiagnosticsFilter = (typeof DIAGNOSTICS_FILTERS)[number];

/** Rows shown at most; the verdict and the PR Markdown always cover every test. */
export const MAX_TABLE_ROWS = 500;

export function isDiagnosticsFilter(value: unknown): value is DiagnosticsFilter {
  return typeof value === 'string' && (DIAGNOSTICS_FILTERS as readonly string[]).includes(value);
}

/** UTF-16 code-unit order, the same tie-breaker core uses. */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The rows a filter selects. `slow` lists executed tests by latency, slowest
 * first, ties by identity; every other filter keeps the canonical order.
 */
export function filterRows(rows: readonly TestRow[], filter: DiagnosticsFilter): TestRow[] {
  switch (filter) {
    case 'all':
      return [...rows];
    case 'failed':
      return rows.filter((row) => row.status === 'failed');
    case 'flaky':
      return rows.filter((row) => row.flakyInRun);
    case 'skip-unreasoned':
      return rows.filter((row) => row.skippedWithoutReason);
    case 'slow':
      return rows
        .filter((row) => row.latencyMs !== null)
        .sort((a, b) => (b.latencyMs ?? 0) - (a.latencyMs ?? 0) || compareIds(a.id, b.id));
  }
}
