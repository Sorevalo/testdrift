// Words for the values in a report model. Durations use core's formatter, so
// the report, the CLI, and the PR summary write them the same way.
import { formatDuration, type ChangeKind, type FailureKind, type TestStatus, type TrendKind } from '@sorevalo/testdrift-core';

export function duration(ms: number | null): string {
  return ms === null ? '–' : formatDuration(ms);
}

export function percent(share: number): string {
  return `${String(Math.round(share * 100))}%`;
}

/** Date and time in the reader's own zone and language. */
export function localTime(epochMs: number): string {
  return new Date(epochMs).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export const STATUS_WORD: Readonly<Record<TestStatus, string>> = { passed: 'Passed', failed: 'Failed', flaky: 'Flaky', skipped: 'Skipped' };
/** The order in which a reader needs them. */
export const STATUS_ORDER: readonly TestStatus[] = ['failed', 'flaky', 'skipped', 'passed'];

export const KIND_WORD: Readonly<Record<FailureKind, string>> = {
  assertion: 'Assertion',
  'missing-element': 'Element not found',
  'blocked-element': 'Element not ready',
  'ambiguous-locator': 'Ambiguous locator',
  timeout: 'Timeout',
  snapshot: 'Snapshot',
  network: 'Network',
  crash: 'Browser closed',
  code: 'Error in test code',
  other: 'Error',
};

export const CHANGE_WORD: Readonly<Record<ChangeKind, string>> = {
  'new-failure': 'New failure',
  'still-failing': 'Still failing',
  'new-flaky': 'New flaky',
  fixed: 'Fixed',
  slower: 'Slower',
  faster: 'Faster',
  status: 'Status changed',
  added: 'Added',
  removed: 'Removed',
};

export const TREND_WORD: Readonly<Record<TrendKind, string>> = {
  'new-failure': 'New failure',
  broken: 'Failing',
  flaky: 'Unstable',
  fixed: 'Fixed',
  stable: 'Failed before',
};
