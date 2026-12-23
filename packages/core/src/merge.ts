// One run from several reports: the shards of a run, or suites that ran side
// by side. Playwright joins shards only when every machine wrote a blob
// report; here any JSON or HTML reports will do, as long as no test is in two
// of them.
import { matchKeys } from './identity.js';
import { compareNumbers } from './order.js';
import type { PlaywrightRun, RunInfo, TestCase } from './report.js';

/** Reports that start further apart than this belong to different runs. */
const MAX_START_GAP_MS = 6 * 3_600_000;

function keysOf(run: PlaywrightRun): Set<string> {
  return new Set(matchKeys(run.tests).values());
}

interface Group {
  readonly runs: PlaywrightRun[];
  readonly keys: Set<string>;
}

function belongs(group: Group, run: PlaywrightRun, keys: ReadonlySet<string>): boolean {
  const [first] = group.runs;
  if (first === undefined) return false;
  const [split, otherSplit] = [first.shard?.total, run.shard?.total];
  const numbered = split !== undefined && otherSplit !== undefined;
  // Two numbered shards must come from the same split.
  if (numbered && split !== otherSplit) return false;
  const [start, other] = [first.info.startMs, run.info.startMs];
  if (start === null || other === null ? !numbered : Math.abs(other - start) > MAX_START_GAP_MS) return false;
  for (const key of keys) if (group.keys.has(key)) return false;
  return true;
}

/** Puts an entry in its place by start time; without one it goes last. */
function insertByStart<T>(list: T[], added: T, startOf: (entry: T) => number | null): void {
  const start = startOf(added);
  const later = start === null ? -1 : list.findIndex((entry) => (startOf(entry) ?? -Infinity) > start);
  list.splice(later === -1 ? list.length : later, 0, added);
}

/**
 * The run whose shard an empty report is: the only one around it, or the only
 * one of its format when every shard wrote two. When Playwright recorded an
 * error in it ("No tests found"), it is no shard, but a run in which nothing
 * ran, and no other report may hide that.
 */
function runOfEmpty(groups: readonly Group[], run: PlaywrightRun): Group | undefined {
  if (run.info.errors > 0) return undefined;
  const around = groups.filter((group) => belongs(group, run, new Set()));
  const [only, another] = around;
  if (another === undefined) return only;
  const [alike, second] = around.filter((group) => group.runs[0]?.format === run.format);
  return second === undefined ? alike : undefined;
}

/**
 * Sorts reports into runs, oldest first. Reports without a common test that
 * started close together are parts of one run; everything else is a run of its
 * own, to be compared and not joined.
 */
export function groupReports(runs: readonly PlaywrightRun[]): PlaywrightRun[][] {
  const groups: Group[] = [];
  // A shard can end up without any test. Its JSON report has a number; an HTML
  // report has none, so it waits until the other reports are sorted.
  const empty: PlaywrightRun[] = [];
  // Reports without a start time keep their order and stay on their own.
  const ordered = [...runs].sort((a, b) => (a.info.startMs === null || b.info.startMs === null ? 0 : compareNumbers(a.info.startMs, b.info.startMs)));
  for (const run of ordered) {
    const keys = keysOf(run);
    if (keys.size === 0 && run.shard === null) {
      empty.push(run);
      continue;
    }
    const group = groups.find((candidate) => belongs(candidate, run, keys));
    if (group === undefined) {
      groups.push({ runs: [run], keys });
      continue;
    }
    group.runs.push(run);
    for (const key of keys) group.keys.add(key);
  }
  const apart: Group[] = [];
  for (const run of empty) {
    const group = runOfEmpty(groups, run) ?? apart.find((candidate) => belongs(candidate, run, new Set()));
    if (group === undefined) apart.push({ runs: [run], keys: new Set() });
    else insertByStart(group.runs, run, (entry) => entry.info.startMs);
  }
  for (const group of apart) insertByStart(groups, group, (entry) => entry.runs[0]?.info.startMs ?? null);
  return groups.map((group) => group.runs);
}

function firstKnown<T>(runs: readonly PlaywrightRun[], read: (info: RunInfo) => T | null): T | null {
  for (const run of runs) {
    const value = read(run.info);
    if (value !== null) return value;
  }
  return null;
}

function sum(runs: readonly PlaywrightRun[], read: (run: PlaywrightRun) => number): number {
  return runs.reduce((total, run) => total + read(run), 0);
}

/** Numbers of the shards that none of the reports covers. */
function missingShards(runs: readonly PlaywrightRun[]): number[] {
  const total = runs.find((run) => run.shard !== null)?.shard?.total ?? 0;
  const present = new Set(runs.map((run) => run.shard?.current));
  // A split into thousands of shards is a damaged report, not a list to show.
  return total > 1000 ? [] : Array.from({ length: total }, (_, index) => index + 1).filter((shard) => !present.has(shard));
}

/**
 * Joins the reports of one run. Workers of different reports stay apart, the
 * duration goes from the first start to the last end, and counts are added.
 */
export function mergeRuns(runs: readonly PlaywrightRun[]): PlaywrightRun {
  const [first] = runs;
  if (first === undefined) throw new RangeError('mergeRuns needs at least one run.');
  if (runs.length === 1) return first;

  const ids = new Set<string>();
  const tests: TestCase[] = [];
  let workerOffset = 0;
  for (const run of runs) {
    const offset = workerOffset;
    for (const test of run.tests) {
      let id = test.id;
      for (let copy = 2; ids.has(id); copy++) id = `${test.id}#${String(copy)}`;
      ids.add(id);
      tests.push({
        ...test,
        id,
        attempts: test.attempts.map((attempt) => {
          if (attempt.workerIndex < 0) return attempt;
          workerOffset = Math.max(workerOffset, offset + attempt.workerIndex + 1);
          return {
            ...attempt,
            workerIndex: attempt.workerIndex + offset,
            parallelIndex: attempt.parallelIndex === null || attempt.parallelIndex < 0 ? attempt.parallelIndex : attempt.parallelIndex + offset,
          };
        }),
      });
    }
  }

  const starts = runs.map((run) => run.info.startMs);
  const startMs = starts.every((start) => start !== null) ? Math.min(...starts) : null;
  const durationMs = Math.max(...runs.map((run) => (startMs === null || run.info.startMs === null ? 0 : run.info.startMs - startMs) + run.stats.durationMs));
  const earliest = runs.find((run) => run.info.startMs === startMs) ?? first;
  const workers = runs.every((run) => run.info.workers !== null) ? sum(runs, (run) => run.info.workers ?? 0) : null;
  return {
    tests,
    stats: {
      startTime: earliest.stats.startTime,
      durationMs,
      expected: sum(runs, (run) => run.stats.expected),
      skipped: sum(runs, (run) => run.stats.skipped),
      unexpected: sum(runs, (run) => run.stats.unexpected),
      flaky: sum(runs, (run) => run.stats.flaky),
    },
    shard: null,
    // Parallel slots are complete only when every report records them.
    format: runs.some((run) => run.format === 'html') ? 'html' : 'json',
    info: {
      playwrightVersion: firstKnown(runs, (info) => info.playwrightVersion),
      rootDir: firstKnown(runs, (info) => info.rootDir),
      startMs,
      workers,
      branch: firstKnown(runs, (info) => info.branch),
      commit: firstKnown(runs, (info) => info.commit),
      commitSubject: firstKnown(runs, (info) => info.commitSubject),
      pullRequestTitle: firstKnown(runs, (info) => info.pullRequestTitle),
      pullRequestUrl: firstKnown(runs, (info) => info.pullRequestUrl),
      buildUrl: firstKnown(runs, (info) => info.buildUrl),
      reports: sum(runs, (run) => run.info.reports),
      errors: sum(runs, (run) => run.info.errors),
      missingShards: missingShards(runs),
    },
  };
}
