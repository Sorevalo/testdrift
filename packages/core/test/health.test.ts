// The timeline, retry time, fixed waits, and time per file. Informational
// figures: no verdict uses them.
import { describe, expect, it } from 'vitest';
import { measureHealth, readPlaywrightReport, type PlaywrightRun, type RunHealth } from '../src/index.js';
import { report, spec, type JsonRecord } from './helpers.js';

const START = 1767225600000;

interface Bar {
  readonly title: string;
  readonly at: number;
  readonly ms: number;
  readonly slot?: number;
  readonly worker?: number;
  readonly status?: string;
  readonly file?: string;
}

/** A run with one attempt per bar, started `at` milliseconds after the run. */
function timed(bars: readonly Bar[], format: 'json' | 'html' = 'json'): PlaywrightRun {
  const specs = bars.map((bar) => {
    const entry = spec({ title: bar.title, file: bar.file ?? 'a.spec.ts', results: [{ status: bar.status ?? 'passed', duration: bar.ms, parallelIndex: bar.slot ?? 0, workerIndex: bar.worker ?? 0 }] });
    const [test] = entry.tests as JsonRecord[];
    const [first] = test?.results as JsonRecord[];
    if (first !== undefined) first.startTime = `2026-01-01T00:00:${String(Math.floor(bar.at / 1000)).padStart(2, '0')}.${String(bar.at % 1000).padStart(3, '0')}Z`;
    return entry;
  });
  const parsed = readPlaywrightReport(report(specs));
  if (format === 'json') return parsed;
  // An HTML report records no parallel slot.
  return { ...parsed, format, tests: parsed.tests.map((test) => ({ ...test, attempts: test.attempts.map((attempt) => ({ ...attempt, parallelIndex: null })) })) };
}

function lanes(health: RunHealth): Record<string, number> {
  return Object.fromEntries((health.timeline?.bars ?? []).map((bar) => [bar.test.title, bar.lane]));
}

describe('timeline', () => {
  const bars: Bar[] = [
    { title: 'a', at: 0, ms: 1000, slot: 0, worker: 0 },
    { title: 'b', at: 0, ms: 400, slot: 1, worker: 1, status: 'failed' },
    // Worker 1 failed a test, so Playwright replaced it with worker 2 in the same slot.
    { title: 'c', at: 450, ms: 550, slot: 1, worker: 2 },
    { title: 'd', at: 1000, ms: 3000, slot: 0, worker: 0 },
  ];

  it('uses the parallel slots of a JSON report', () => {
    const health = measureHealth(timed(bars));
    expect(lanes(health)).toEqual({ a: 0, b: 1, c: 1, d: 0 });
    expect(health.timeline).toMatchObject({ lanes: 2, spanMs: 4000, tailMs: 3000 });
    expect(health.timeline?.utilization).toBeCloseTo(4950 / 8000, 6);
    expect(health.timeline?.bars.map((bar) => bar.offsetMs)).toEqual([0, 0, 450, 1000]);
  });

  it('finds the same lanes in an HTML report from start times and workers', () => {
    expect(lanes(measureHealth(timed(bars, 'html')))).toEqual({ a: 0, b: 1, c: 1, d: 0 });
  });

  it('packs attempts one by one when merged shards reuse worker numbers', () => {
    const merged = [
      { title: 'a', at: 0, ms: 1000, slot: 0, worker: 0 },
      { title: 'b', at: 100, ms: 1000, slot: 0, worker: 0 },
      { title: 'c', at: 1200, ms: 100, slot: 0, worker: 0 },
    ];
    for (const format of ['json', 'html'] as const) expect(lanes(measureHealth(timed(merged, format)))).toEqual({ a: 0, b: 1, c: 0 });
  });

  it('leaves out skipped attempts and has no timeline without usable start times', () => {
    expect(lanes(measureHealth(timed([...bars, { title: 'skipped', at: 0, ms: 0, status: 'skipped' }])))).not.toHaveProperty('skipped');
    expect(measureHealth(readPlaywrightReport(report([spec(), spec()]))).timeline).toBeNull();
    expect(measureHealth(timed([{ title: 'a', at: 0, ms: 10 }, { title: 'b', at: 0, ms: 10, slot: 1 }])).timeline).toBeNull();
    expect(START).toBeGreaterThan(0);
  });
});

describe('time that could be saved', () => {
  it('counts attempts that were run again', () => {
    const health = measureHealth(
      readPlaywrightReport(
        report([
          spec({ file: 'b.spec.ts', status: 'flaky', results: [{ status: 'failed', duration: 700 }, { duration: 100, retry: 1 }] }),
          spec({ file: 'a.spec.ts', results: [{ duration: 800 }] }),
          spec({ file: 'c.spec.ts', results: [{ duration: 900 }] }),
        ]),
      ),
    );
    expect(health.retryMs).toBe(700);
    expect(health.files).toEqual([
      { file: 'c.spec.ts', durationMs: 900, tests: 1 },
      { file: 'a.spec.ts', durationMs: 800, tests: 1 },
      { file: 'b.spec.ts', durationMs: 800, tests: 1 },
    ]);
  });

  function withSteps(steps: readonly JsonRecord[]): RunHealth {
    const entry = spec({ title: 'waits' });
    const [test] = entry.tests as JsonRecord[];
    const [first] = test?.results as JsonRecord[];
    if (first !== undefined) first.steps = steps;
    return measureHealth(readPlaywrightReport(report([entry, spec({ title: 'does not' })]), 'report', true));
  }

  it('adds up fixed waits at any depth, by the current and the older step title', () => {
    const health = withSteps([
      { title: 'Before Hooks', duration: 5 },
      { title: 'Wait for timeout', duration: 500, count: 2 },
      { title: 'pay', duration: 900, steps: [{ title: 'page.waitForTimeout(300)', duration: 300 }, { title: 'Wait for selector', duration: 600 }] },
    ]);
    expect(health.fixedWaits?.map((wait) => [wait.test.title, wait.durationMs, wait.calls])).toEqual([['waits', 800, 3]]);
  });

  it('is unknown when the report holds test.step() entries only', () => {
    expect(withSteps([{ title: 'pay', duration: 5 }]).fixedWaits).toBeNull();
    expect(withSteps([{ title: 'Before Hooks', duration: 5 }]).fixedWaits).toEqual([]);
  });
});
