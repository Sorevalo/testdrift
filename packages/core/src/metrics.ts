import { compareNumbers, compareStrings } from './order.js';
import type { PlaywrightRun, TestCase } from './report.js';

/** A test as it appears in verdicts and summaries. */
export interface TestRef {
  /** Identity: `<spec.id>|<projectName>`. */
  readonly id: string;
  /** Human-readable identity: `file › describe › title [project]`. */
  readonly label: string;
}

export interface FileLatency {
  readonly file: string;
  readonly executed: number;
  /** Median latency of the file's executed tests; null when none executed. */
  readonly medianMs: number | null;
}

export interface SlowOutlier {
  readonly test: TestRef;
  readonly latencyMs: number;
  readonly fileMedianMs: number;
}

export interface WorkerLoad {
  readonly parallelIndex: number;
  /** Sum of the latency of the tests whose last attempt ran in this slot. */
  readonly latencyMs: number;
  readonly tests: number;
}

/** Why a run counts as empty: no tests at all, or every test skipped. */
export type EmptyRunKind = 'no-tests' | 'all-skipped';

/** Single-run metrics, exactly as defined in docs/METRICS.md (AGENTS.md §7.2). */
export interface RunMetrics {
  readonly total: number;
  readonly executed: number;
  readonly passed: number;
  readonly failed: number;
  /** Tests flaky in this run (see {@link isFlakyInRun}). */
  readonly flaky: number;
  readonly skipped: number;
  readonly skippedWithoutReason: number;
  readonly retried: number;
  /** retried / executed, 0 when nothing executed. */
  readonly retriedShare: number;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
  readonly minSampleForPercentiles: number;
  /** Sum of every attempt of every test. */
  readonly ciTimeMs: number;
  readonly wallTimeMs: number;
  readonly emptyRun: EmptyRunKind | null;
  /** Latency per parallel slot; null for HTML reports, which do not record parallel slots. */
  readonly workerLoad: readonly WorkerLoad[] | null;
  /** Attempts on a replacement worker; null for HTML reports, which do not record parallel slots. */
  readonly workerRestarts: number | null;
  readonly files: readonly FileLatency[];
  readonly slowOutliers: readonly SlowOutlier[];
}

export interface MetricsOptions {
  readonly minSampleForPercentiles: number;
}

/** A slow outlier is slower than this multiple of its file's median... */
export const SLOW_OUTLIER_FACTOR = 3;
/** ...and slower than this many milliseconds. */
export const SLOW_OUTLIER_MIN_MS = 2000;
/** Slow outliers are computed only for files with at least this many executed tests. */
export const SLOW_OUTLIER_MIN_FILE_TESTS = 3;

/** Human-readable identity of a test. Without `projects` in the configuration, Playwright's only project has an empty name. */
export function testLabel(test: TestCase): string {
  const place = [test.file, ...test.titlePath].join(' › ');
  return test.projectName === '' ? place : `${place} [${test.projectName}]`;
}

export function toTestRef(test: TestCase): TestRef {
  return { id: test.id, label: testLabel(test) };
}

/** Canonical test order: file, title path, project, then identity, all by UTF-16 code units. */
export function compareTests(a: TestCase, b: TestCase): number {
  return (
    compareStrings(a.file, b.file) ||
    compareStrings(a.titlePath.join('\u0000'), b.titlePath.join('\u0000')) ||
    compareStrings(a.projectName, b.projectName) ||
    compareStrings(a.id, b.id)
  );
}

/** Executed: every status except skipped. */
export function isExecuted(test: TestCase): boolean {
  return test.status !== 'skipped';
}

/** Latency: duration of the last attempt (0 without attempts). */
export function latencyMs(test: TestCase): number {
  return test.attempts[test.attempts.length - 1]?.durationMs ?? 0;
}

/** CI time of one test: the sum of all its attempts. */
export function ciTimeMs(test: TestCase): number {
  return test.attempts.reduce((sum, attempt) => sum + attempt.durationMs, 0);
}

/** Retried: more than one attempt. */
export function isRetried(test: TestCase): boolean {
  return test.attempts.length > 1;
}

/** Flaky in this run: status flaky, or more than one attempt with the last one passed. */
export function isFlakyInRun(test: TestCase): boolean {
  return test.status === 'flaky' || (test.attempts.length > 1 && test.attempts[test.attempts.length - 1]?.status === 'passed');
}

/**
 * Skipped without reason: skipped, and no `skip` / `fixme` annotation on the
 * test or its attempts has a non-empty trimmed description.
 */
export function isSkippedWithoutReason(test: TestCase): boolean {
  if (test.status !== 'skipped') return false;
  const annotations = [...test.annotations, ...test.attempts.flatMap((attempt) => attempt.annotations)];
  return !annotations.some(
    (annotation) => (annotation.type === 'skip' || annotation.type === 'fixme') && (annotation.description ?? '').trim() !== '',
  );
}

/**
 * Nearest-rank percentile of an ascending list: the value at index
 * `ceil(p / 100 × n) − 1`. Null for an empty list.
 */
export function nearestRankPercentile(ascending: readonly number[], percentile: number): number | null {
  if (ascending.length === 0) return null;
  // p × n is an integer for integer p, so the division is exact whenever the true value is an integer.
  const rank = Math.ceil((percentile * ascending.length) / 100);
  return ascending[Math.min(Math.max(rank, 1), ascending.length) - 1] ?? null;
}

/** Median of an ascending list: the middle value, or the floor of the mean of the two middle values. */
export function median(ascending: readonly number[]): number | null {
  const count = ascending.length;
  if (count === 0) return null;
  const middle = Math.floor(count / 2);
  const upper = ascending[middle] ?? 0;
  if (count % 2 === 1) return upper;
  const lower = ascending[middle - 1] ?? 0;
  return Math.floor((lower + upper) / 2);
}

/** P50 and P95 over executed latencies, or null below the minimum sample. */
export function latencyPercentiles(run: PlaywrightRun, minSample: number): { p50Ms: number | null; p95Ms: number | null } {
  const latencies = run.tests.filter(isExecuted).map(latencyMs).sort(compareNumbers);
  if (latencies.length < minSample) return { p50Ms: null, p95Ms: null };
  return { p50Ms: nearestRankPercentile(latencies, 50), p95Ms: nearestRankPercentile(latencies, 95) };
}

/** Normalizes path separators before grouping by file. */
function normalizePath(file: string): string {
  return file.replaceAll('\\', '/');
}

function fileLatencies(executed: readonly TestCase[]): { files: FileLatency[]; slowOutliers: SlowOutlier[] } {
  const byFile = new Map<string, TestCase[]>();
  for (const test of executed) {
    const file = normalizePath(test.file);
    const list = byFile.get(file);
    if (list) list.push(test);
    else byFile.set(file, [test]);
  }
  const files: FileLatency[] = [];
  const slowOutliers: SlowOutlier[] = [];
  for (const [file, tests] of byFile) {
    const fileMedian = median(tests.map(latencyMs).sort(compareNumbers));
    files.push({ file, executed: tests.length, medianMs: fileMedian });
    if (fileMedian === null || tests.length < SLOW_OUTLIER_MIN_FILE_TESTS) continue;
    for (const test of tests) {
      const latency = latencyMs(test);
      if (latency > SLOW_OUTLIER_FACTOR * fileMedian && latency > SLOW_OUTLIER_MIN_MS) {
        slowOutliers.push({ test: toTestRef(test), latencyMs: latency, fileMedianMs: fileMedian });
      }
    }
  }
  files.sort((a, b) => compareStrings(a.file, b.file));
  slowOutliers.sort((a, b) => b.latencyMs - a.latencyMs || compareStrings(a.test.label, b.test.label) || compareStrings(a.test.id, b.test.id));
  return { files, slowOutliers };
}

function workerLoad(executed: readonly TestCase[]): WorkerLoad[] {
  const slots = new Map<number, { latencyMs: number; tests: number }>();
  for (const test of executed) {
    const last = test.attempts[test.attempts.length - 1];
    if (last === undefined || last.parallelIndex === null || last.parallelIndex < 0) continue;
    const slot = slots.get(last.parallelIndex) ?? { latencyMs: 0, tests: 0 };
    slot.latencyMs += last.durationMs;
    slot.tests += 1;
    slots.set(last.parallelIndex, slot);
  }
  return [...slots]
    .map(([parallelIndex, slot]) => ({ parallelIndex, latencyMs: slot.latencyMs, tests: slot.tests }))
    .sort((a, b) => a.parallelIndex - b.parallelIndex);
}

/**
 * Worker restarts: attempts whose worker index is above their parallel slot.
 * Attempts without a slot never count, so `null` is never compared as 0.
 */
function workerRestarts(tests: readonly TestCase[]): number {
  let restarts = 0;
  for (const test of tests) {
    for (const attempt of test.attempts) {
      if (attempt.parallelIndex !== null && attempt.workerIndex > attempt.parallelIndex) restarts++;
    }
  }
  return restarts;
}

/**
 * Computes every single-run metric of docs/METRICS.md. Worker load and
 * worker restarts are null if and only if the run was read from an HTML
 * report (decided by `run.format`, not by the attempts).
 */
export function computeMetrics(run: PlaywrightRun, options: MetricsOptions): RunMetrics {
  const fromHtml = run.format === 'html';
  const executed = run.tests.filter(isExecuted);
  const retried = executed.filter(isRetried).length;
  const { p50Ms, p95Ms } = latencyPercentiles(run, options.minSampleForPercentiles);
  const { files, slowOutliers } = fileLatencies(executed);
  let emptyRun: EmptyRunKind | null = null;
  if (executed.length === 0) emptyRun = run.tests.length === 0 ? 'no-tests' : 'all-skipped';
  return {
    total: run.tests.length,
    executed: executed.length,
    passed: run.tests.filter((test) => test.status === 'passed').length,
    failed: run.tests.filter((test) => test.status === 'failed').length,
    flaky: run.tests.filter(isFlakyInRun).length,
    skipped: run.tests.filter((test) => test.status === 'skipped').length,
    skippedWithoutReason: run.tests.filter(isSkippedWithoutReason).length,
    retried,
    retriedShare: executed.length === 0 ? 0 : retried / executed.length,
    p50Ms,
    p95Ms,
    minSampleForPercentiles: options.minSampleForPercentiles,
    ciTimeMs: run.tests.reduce((sum, test) => sum + ciTimeMs(test), 0),
    wallTimeMs: run.stats.durationMs,
    emptyRun,
    workerLoad: fromHtml ? null : workerLoad(executed),
    workerRestarts: fromHtml ? null : workerRestarts(run.tests),
    files,
    slowOutliers,
  };
}
