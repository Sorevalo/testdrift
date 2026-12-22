// Builders for small synthetic Playwright JSON reports. Only the fields that
// core reads are filled in; everything else is left out on purpose, which also
// shows that core does not depend on it.
import { readPlaywrightReport, type PlaywrightRun } from '../src/index.js';

export interface AnnotationInput {
  readonly type: string;
  readonly description?: string;
}

export interface ResultInput {
  readonly status?: string;
  readonly duration?: number;
  readonly retry?: number;
  readonly workerIndex?: number;
  readonly parallelIndex?: number;
  readonly annotations?: readonly AnnotationInput[];
  readonly error?: { readonly message?: string };
}

export interface SpecInput {
  readonly id?: string;
  readonly title?: string;
  readonly file?: string;
  readonly project?: string;
  /** Raw Playwright test status (expected, unexpected, flaky, skipped); null leaves it out. */
  readonly status?: string | null;
  readonly annotations?: readonly AnnotationInput[];
  readonly results?: readonly ResultInput[];
  readonly tags?: readonly string[];
}

export type JsonRecord = Record<string, unknown>;

let counter = 0;

export function result(input: ResultInput = {}): JsonRecord {
  const output: JsonRecord = {
    workerIndex: input.workerIndex ?? 0,
    parallelIndex: input.parallelIndex ?? 0,
    status: input.status ?? 'passed',
    duration: input.duration ?? 100,
    retry: input.retry ?? 0,
    annotations: input.annotations ?? [],
  };
  if (input.error) output.error = input.error;
  return output;
}

/** Attempts with the given durations: every attempt fails except the last, which gets `lastStatus`. */
export function attempts(durations: readonly number[], lastStatus = 'passed'): ResultInput[] {
  return durations.map((duration, index) => ({
    duration,
    retry: index,
    status: index === durations.length - 1 ? lastStatus : 'failed',
    workerIndex: index,
    parallelIndex: 0,
  }));
}

export function spec(input: SpecInput = {}): JsonRecord {
  counter += 1;
  const test: JsonRecord = {
    annotations: input.annotations ?? [],
    projectName: input.project ?? 'chromium',
    results: (input.results ?? [{}]).map(result),
  };
  const status = input.status === undefined ? 'expected' : input.status;
  if (status !== null) test.status = status;
  return {
    // As in a real report, one id always has one title.
    title: input.title ?? input.id ?? `test ${String(counter)}`,
    tags: input.tags ?? [],
    id: input.id ?? `id-${String(counter)}`,
    file: input.file ?? 'a.spec.ts',
    tests: [test],
  };
}

/** A report with one root suite per distinct file, specs in the given order. */
export function report(specs: readonly JsonRecord[], extra: JsonRecord = {}): JsonRecord {
  const byFile = new Map<string, JsonRecord[]>();
  for (const entry of specs) {
    const file = String(entry.file);
    const list = byFile.get(file) ?? [];
    list.push(entry);
    byFile.set(file, list);
  }
  return {
    config: { shard: null },
    suites: [...byFile].map(([file, list]) => ({ title: file, file, specs: list })),
    errors: [],
    stats: { startTime: '2026-01-01T00:00:00.000Z', duration: 1000, expected: 0, skipped: 0, unexpected: 0, flaky: 0 },
    ...extra,
  };
}

export function run(specs: readonly JsonRecord[]): PlaywrightRun {
  return readPlaywrightReport(report(specs));
}

/** Passing tests with the given latencies, all in one file. */
export function passing(latencies: readonly number[], file = 'a.spec.ts'): JsonRecord[] {
  return latencies.map((duration) => spec({ file, results: [{ duration }] }));
}

/** Calls `action` and returns what it threw; fails the test when it returns. */
export function thrown(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

/** Seeded PRNG (mulberry32): deterministic "random" input for robustness tests. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
