// Joining the reports of one run: which reports belong together, and what the
// joined run says.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_POLICY,
  EMPTY_HISTORY,
  addToHistory,
  analyzeRuns,
  buildReportModel,
  computeMetrics,
  groupReports,
  mergeHistories,
  mergeRuns,
  parseReport,
  readPlaywrightReport,
  type PlaywrightRun,
} from '../src/index.js';
import { attempts, passing, report, spec, type JsonRecord } from './helpers.js';

const fixture = (name: string): string => readFileSync(new URL(`../../../fixtures/${name}`, import.meta.url), 'utf8');
const MINUTE = 60_000;

/** Minutes after 08:00 on 5 January 2026, as an ISO time; at most a few days. */
function isoAt(minute: number): string {
  const total = 8 * 60 + minute;
  const two = (value: number): string => String(value).padStart(2, '0');
  return `2026-01-${two(5 + Math.floor(total / 1440))}T${two(Math.floor(total / 60) % 24)}:${two(total % 60)}:00.000Z`;
}

function runAt(minute: number, specs: readonly JsonRecord[], options: { shard?: [number, number]; durationMs?: number; workers?: number; errors?: readonly string[] } = {}): PlaywrightRun {
  const { shard, durationMs = 1000, workers = 2, errors = [] } = options;
  return readPlaywrightReport(
    report(specs, {
      errors: errors.map((message) => ({ message })),
      config: { shard: shard === undefined ? null : { current: shard[0], total: shard[1] }, workers, version: '1.65.1' },
      stats: { startTime: isoAt(minute), duration: durationMs, expected: specs.length, skipped: 0, unexpected: 0, flaky: 0 },
    }),
  );
}

const names = (groups: readonly (readonly PlaywrightRun[])[]): string[][] => groups.map((group) => group.map((run) => run.tests.map((test) => test.title).join('+')));

describe('which reports are one run', () => {
  const a = spec({ id: 'a' });
  const b = spec({ id: 'b' });
  const c = spec({ id: 'c' });

  it('shards of one split, in any order', () => {
    const shards = [runAt(2, [c], { shard: [3, 3] }), runAt(0, [a], { shard: [1, 3] }), runAt(1, [b], { shard: [2, 3] })];
    expect(names(groupReports(shards))).toEqual([['a', 'b', 'c']]);
  });

  it('two runs of the same shards stay two runs, oldest first', () => {
    const day = 24 * 60;
    const runs = [runAt(day, [a], { shard: [1, 2] }), runAt(0, [a], { shard: [1, 2] }), runAt(day + 1, [b], { shard: [2, 2] }), runAt(1, [b], { shard: [2, 2] })];
    expect(names(groupReports(runs))).toEqual([['a', 'b'], ['a', 'b']]);
    // A re-run a few minutes later is a second run as well.
    expect(names(groupReports([runAt(0, [a, b]), runAt(5, [a, b])]))).toEqual([['a+b'], ['a+b']]);
  });

  it('suites without a common test that ran side by side', () => {
    expect(names(groupReports([runAt(0, [a, b]), runAt(20, [c])]))).toEqual([['a+b', 'c']]);
    // The same titles in another project are other tests.
    expect(groupReports([runAt(0, [spec({ id: 'a', project: 'chromium' })]), runAt(1, [spec({ id: 'a', project: 'webkit' })])])).toHaveLength(1);
  });

  it('nothing that started hours apart, comes from another split, or has no start time', () => {
    expect(groupReports([runAt(0, [a]), runAt(7 * 60, [b])])).toHaveLength(2);
    expect(groupReports([runAt(0, [a], { shard: [1, 2] }), runAt(0, [b], { shard: [2, 3] })])).toHaveLength(2);
    const timeless = (entry: JsonRecord, shard: unknown = null): PlaywrightRun => readPlaywrightReport(report([entry], { config: { shard }, stats: { duration: 1, expected: 1, skipped: 0, unexpected: 0, flaky: 0 } }));
    expect(groupReports([timeless(a), timeless(b)])).toHaveLength(2);
    // Numbered shards need no time to be recognized.
    expect(groupReports([timeless(a, { current: 1, total: 2 }), timeless(b, { current: 2, total: 2 })])).toHaveLength(1);
  });

  // An HTML report does not say which shard it is, so these have no number.
  describe('an empty report', () => {
    const noTestsFound = ['Error: No tests found'];

    it('is the shard that got no tests, wherever it comes in the run', () => {
      expect(names(groupReports([runAt(2, [b]), runAt(1, []), runAt(0, [a])]))).toEqual([['a', '', 'b']]);
      expect(names(groupReports([runAt(0, []), runAt(1, [a])]))).toEqual([['', 'a']]);
      expect(names(groupReports([runAt(0, [a]), runAt(1, []), runAt(2, [])]))).toEqual([['a', '', '']]);
      expect(groupReports([runAt(0, [a], { shard: [1, 2] }), runAt(1, [], { shard: [2, 2] })])).toHaveLength(1);
    });

    it('stays on its own when Playwright found nothing to run, so that no other report hides it', () => {
      expect(names(groupReports([runAt(0, [a]), runAt(1, [], { errors: noTestsFound })]))).toEqual([['a'], ['']]);
      expect(names(groupReports([runAt(2, [b]), runAt(1, [a]), runAt(0, [], { errors: noTestsFound })]))).toEqual([[''], ['a', 'b']]);
    });

    it('stays on its own when it started hours apart, or when several runs are around it', () => {
      expect(groupReports([runAt(0, [a]), runAt(7 * 60, [])])).toHaveLength(2);
      expect(names(groupReports([runAt(0, [a]), runAt(31, []), runAt(30, [a])]))).toEqual([['a'], ['a'], ['']]);
    });

    it('belongs to the run of its own format when every shard wrote two', () => {
      const html = (run: PlaywrightRun): PlaywrightRun => ({ ...run, format: 'html' });
      const [one, two] = [runAt(0, [a], { shard: [1, 2] }), runAt(1, [], { shard: [2, 2] })];
      const groups = groupReports([one, two, html({ ...one, shard: null }), html({ ...two, shard: null })]);
      expect(groups.map((group) => group.map((run) => run.format))).toEqual([['json', 'json'], ['html', 'html']]);
    });

    it('joins the other empty ones when nothing ran anywhere', () => {
      expect(groupReports([runAt(0, []), runAt(1, []), runAt(2, [])])).toHaveLength(1);
      expect(groupReports([runAt(0, [], { errors: noTestsFound }), runAt(1, [], { errors: noTestsFound })])).toHaveLength(1);
      expect(names(groupReports([runAt(0, [a]), runAt(1, [], { errors: noTestsFound }), runAt(2, [], { errors: noTestsFound })]))).toEqual([['a'], ['', '']]);
    });
  });
});

describe('a joined run', () => {
  const first = runAt(0, [spec({ id: 'a', results: [{ duration: 400, workerIndex: 0, parallelIndex: 0 }] }), spec({ id: 'b', status: 'flaky', results: attempts([100, 200]) })], { shard: [1, 3], durationMs: 5000 });
  const third = runAt(1, [spec({ id: 'c', status: 'unexpected', results: [{ status: 'failed', duration: 300, workerIndex: 0, parallelIndex: 0 }] })], { shard: [3, 3], durationMs: 2000, workers: 4 });
  const joined = mergeRuns([first, third]);

  it('has every test, the added counts, and the time from the first start to the last end', () => {
    expect(joined.tests.map((test) => test.title)).toEqual(['a', 'b', 'c']);
    expect(joined.stats).toMatchObject({ startTime: isoAt(0), durationMs: MINUTE + 2000, expected: 3 });
    expect(joined.info).toMatchObject({ startMs: first.info.startMs, workers: 6, playwrightVersion: '1.65.1', reports: 2 });
    expect(joined.shard).toBeNull();
  });

  it('names the shards nobody reported', () => {
    expect(joined.info.missingShards).toEqual([2]);
    const model = buildReportModel(analyzeRuns(joined, null, DEFAULT_POLICY));
    expect(model.run).toMatchObject({ reports: 2, missingShards: [2], shard: null });
    expect(model.verdict).toBe('FAIL');
  });

  it('keeps the workers of different machines apart', () => {
    const last = joined.tests.map((test) => test.attempts.at(-1));
    // Shard 1 used workers 0 and 1, so shard 3 starts at 2.
    expect(last.map((attempt) => attempt?.workerIndex)).toEqual([0, 1, 2]);
    expect(last.map((attempt) => attempt?.parallelIndex)).toEqual([0, 0, 2]);
    const metrics = computeMetrics(joined, { minSampleForPercentiles: 1 });
    expect(metrics.workerLoad?.map((slot) => slot.parallelIndex)).toEqual([0, 2]);
    // Only the retry in shard 1 ran in a replacement worker.
    expect(metrics.workerRestarts).toBe(1);
  });

  it('keeps identities unique when two reports use the same one for different tests', () => {
    const one = runAt(0, [spec({ id: 'x', title: 'one' })]);
    const two = runAt(0, [spec({ id: 'x', title: 'two' })]);
    expect(mergeRuns([one, two]).tests.map((test) => test.id)).toEqual(['x|chromium', 'x|chromium#2']);
  });

  it('is the run itself for a single report, and an error for none', () => {
    expect(mergeRuns([first])).toBe(first);
    expect(() => mergeRuns([])).toThrow(RangeError);
  });

  it('has worker metrics only when every report records slots', () => {
    const html = parseReport(fixture('reports-html/healthy.html'));
    const mixed = mergeRuns([html, first]);
    expect(mixed.format).toBe('html');
    expect(computeMetrics(mixed, { minSampleForPercentiles: 1 }).workerLoad).toBeNull();
  });

  it('gives the numbers of the whole run when its tests are split over two reports', () => {
    const whole = parseReport(fixture('reports/healthy.json'));
    const at = Math.floor(whole.tests.length / 2);
    const half = (tests: PlaywrightRun['tests']): PlaywrightRun => ({ ...whole, tests });
    const again = mergeRuns([half(whole.tests.slice(0, at)), half(whole.tests.slice(at))]);
    const options = { minSampleForPercentiles: 1 };
    // Only the worker slots differ: two reports never share one.
    expect({ ...computeMetrics(again, options), workerLoad: null }).toEqual({ ...computeMetrics(whole, options), workerLoad: null });
  });
});

describe('joining histories', () => {
  it('orders runs by time, keeps the newer entry of a run both hold, and respects the limit', () => {
    const add = (minutes: readonly number[], label: string) => minutes.reduce((history, minute) => addToHistory(history, runAt(minute, passing([10])), { verdict: 'PASS', label: `${label}${String(minute)}` }), EMPTY_HISTORY);
    const joined = mergeHistories(add([1, 3], 'old '), add([0, 3, 2], 'new '));
    expect(joined.runs.map((run) => run.label)).toEqual(['new 0', 'old 1', 'new 2', 'new 3']);
    expect(mergeHistories(add([1, 3], ''), add([0, 2], ''), 2).runs.map((run) => run.label)).toEqual(['2', '3']);
    expect(mergeHistories(add([1], ''), EMPTY_HISTORY).runs).toHaveLength(1);
  });
});
