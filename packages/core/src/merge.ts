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

/**
 * Sorts reports into runs, oldest first. Reports without a common test that
 * started close together are parts of one run; everything else is a run of its
 * own, to be compared and not joined.
 */
export function groupReports(runs: readonly PlaywrightRun[]): PlaywrightRun[][] {
  const groups: Group[] = [];
  // Reports without a start time keep their order and stay on their own.
  const ordered = [...runs].sort((a, b) => (a.info.startMs === null || b.info.startMs === null ? 0 : compareNumbers(a.info.startMs, b.info.startMs)));
  for (const run of ordered) {
    const keys = keysOf(run);
    // An empty report shares no test with any other, but says nothing about where it belongs either.
    const group = keys.size === 0 && run.shard === null ? undefined : groups.find((candidate) => belongs(candidate, run, keys));
    if (group === undefined) {
      groups.push({ runs: [run], keys });
      continue;
    }
    group.runs.push(run);
    for (const key of keys) group.keys.add(key);
  }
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
      missingShards: missingShards(runs),
    },
  };
}
