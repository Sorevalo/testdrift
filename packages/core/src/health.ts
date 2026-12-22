// Where the time of a run went: which test ran when and in which slot, what
// retries cost, and how long tests slept in fixed waits. Informational: no
// verdict depends on it. Works for HTML reports too, which record start times
// but no parallel slots.
import type { TestStep } from './details.js';
import { ciTimeMs, compareTests } from './metrics.js';
import { compareNumbers, compareStrings } from './order.js';
import type { Attempt, PlaywrightRun, TestCase } from './report.js';

/** One attempt on the timeline. */
export interface TimelineBar {
  readonly test: TestCase;
  readonly attempt: number;
  readonly lane: number;
  /** From the start of the first attempt of the run. */
  readonly offsetMs: number;
  readonly durationMs: number;
}

export interface Timeline {
  /** Attempts that ran at the same time need different lanes. */
  readonly lanes: number;
  readonly spanMs: number;
  /** Busy share of all lanes over the whole span, 0 to 1. */
  readonly utilization: number;
  /** How long only one lane was still busy at the end. */
  readonly tailMs: number;
  readonly bars: readonly TimelineBar[];
}

/** A test that slept in fixed waits such as `page.waitForTimeout()`. */
export interface FixedWait {
  readonly test: TestCase;
  readonly durationMs: number;
  readonly calls: number;
}

export interface FileTime {
  readonly file: string;
  /** Every attempt of every test in the file. */
  readonly durationMs: number;
  readonly tests: number;
}

export interface RunHealth {
  readonly timeline: Timeline | null;
  /** Time spent on attempts that were run again. */
  readonly retryMs: number;
  /** Fixed waits, longest first; null when the report does not record Playwright's own steps. */
  readonly fixedWaits: readonly FixedWait[] | null;
  /** Files by total time, slowest first. */
  readonly files: readonly FileTime[];
}

interface Span {
  readonly test: TestCase;
  readonly attempt: number;
  readonly source: Attempt;
  readonly startMs: number;
  readonly endMs: number;
}

/** Clocks and rounding let neighbours on one worker overlap by a few milliseconds. */
const OVERLAP_TOLERANCE_MS = 25;

function compareSpans(a: Span, b: Span): number {
  return a.startMs - b.startMs || a.endMs - b.endMs || compareTests(a.test, b.test) || a.attempt - b.attempt;
}

/** Groups spans by a slot number; null when one is missing or two spans of a slot overlap (merged shards reuse numbers). */
function bySlot(spans: readonly Span[], slotOf: (attempt: Attempt) => number | null): Map<number, Span[]> | null {
  const slots = new Map<number, Span[]>();
  for (const span of spans) {
    const slot = slotOf(span.source);
    if (slot === null || slot < 0) return null;
    const list = slots.get(slot);
    const previous = list?.at(-1);
    if (previous !== undefined && span.startMs < previous.endMs - OVERLAP_TOLERANCE_MS) return null;
    if (list === undefined) slots.set(slot, [span]);
    else list.push(span);
  }
  return slots;
}

/** Puts groups of spans into as few lanes as their times allow, in order of their start. */
function packLanes(groups: readonly (readonly Span[])[]): Map<Span, number> {
  const laneEnds: number[] = [];
  const lanes = new Map<Span, number>();
  for (const group of groups) {
    const start = group[0]?.startMs ?? 0;
    const end = group.reduce((latest, span) => Math.max(latest, span.endMs), start);
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start + OVERLAP_TOLERANCE_MS);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = end;
    for (const span of group) lanes.set(span, lane);
  }
  return lanes;
}

function assignLanes(spans: readonly Span[]): Map<Span, number> {
  const slots = bySlot(spans, (attempt) => attempt.parallelIndex);
  if (slots !== null) {
    const order = [...slots.keys()].sort(compareNumbers);
    return new Map(order.flatMap((slot, lane) => (slots.get(slot) ?? []).map((span): [Span, number] => [span, lane])));
  }
  // Without slots, a worker's attempts stay together; a replacement worker takes over a free lane.
  const workers = bySlot(spans, (attempt) => attempt.workerIndex);
  if (workers === null) return packLanes(spans.map((span) => [span]));
  const groups = [...workers].sort(([a, first], [b, second]) => (first[0]?.startMs ?? 0) - (second[0]?.startMs ?? 0) || a - b);
  return packLanes(groups.map(([, group]) => group));
}

export function buildTimeline(run: PlaywrightRun): Timeline | null {
  const spans: Span[] = [];
  for (const test of run.tests) {
    test.attempts.forEach((source, attempt) => {
      if (source.startMs === null || source.status === 'skipped') return;
      spans.push({ test, attempt, source, startMs: source.startMs, endMs: source.startMs + source.durationMs });
    });
  }
  if (spans.length === 0) return null;
  spans.sort(compareSpans);
  const startMs = spans[0]?.startMs ?? 0;
  const laneOf = assignLanes(spans);
  const laneEnds: number[] = [];
  let busyMs = 0;
  for (const span of spans) {
    const lane = laneOf.get(span) ?? 0;
    laneEnds[lane] = Math.max(laneEnds[lane] ?? 0, span.endMs - startMs);
    busyMs += span.endMs - span.startMs;
  }
  const ends = [...laneEnds].sort((a, b) => b - a);
  const spanMs = ends[0] ?? 0;
  // Reports without usable start times (every attempt at one instant) have no timeline to show.
  if (spanMs <= 0 || (spans.length > 1 && spans.every((span) => span.startMs === startMs))) return null;
  return {
    lanes: laneEnds.length,
    spanMs,
    utilization: Math.min(1, busyMs / (laneEnds.length * spanMs)),
    tailMs: ends.length > 1 ? spanMs - (ends[1] ?? 0) : 0,
    bars: spans.map((span) => ({
      test: span.test,
      attempt: span.attempt,
      lane: laneOf.get(span) ?? 0,
      offsetMs: span.startMs - startMs,
      durationMs: span.source.durationMs,
    })),
  };
}

/** `Wait for timeout` in current reports; the API name in older ones. */
const FIXED_WAIT_TITLE = /^(?:Wait for timeout|(?:page|frame)\.waitForTimeout\b)/;
/** Steps that only a full step list has: Playwright's JSON reporter keeps `test.step()` alone. */
const HOOK_TITLE = /^(?:Before|After) Hooks$/;

function sumFixedWaits(steps: readonly TestStep[]): { durationMs: number; calls: number } {
  const total = { durationMs: 0, calls: 0 };
  const pending = [...steps];
  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    if (FIXED_WAIT_TITLE.test(step.title)) {
      total.durationMs += step.durationMs;
      total.calls += step.count;
    } else {
      pending.push(...step.steps);
    }
  }
  return total;
}

function fixedWaits(run: PlaywrightRun): FixedWait[] | null {
  const known = run.tests.some((test) => test.attempts.some((attempt) => attempt.details?.steps.some((step) => HOOK_TITLE.test(step.title)) ?? false));
  if (!known) return null;
  const waits: FixedWait[] = [];
  for (const test of run.tests) {
    const total = sumFixedWaits(test.attempts.flatMap((attempt) => attempt.details?.steps ?? []));
    if (total.calls > 0) waits.push({ test, ...total });
  }
  return waits.sort((a, b) => b.durationMs - a.durationMs || compareTests(a.test, b.test));
}

function fileTimes(run: PlaywrightRun): FileTime[] {
  const files = new Map<string, { durationMs: number; tests: number }>();
  for (const test of run.tests) {
    const entry = files.get(test.file) ?? { durationMs: 0, tests: 0 };
    entry.durationMs += ciTimeMs(test);
    entry.tests += 1;
    files.set(test.file, entry);
  }
  return [...files].map(([file, entry]) => ({ file, ...entry })).sort((a, b) => b.durationMs - a.durationMs || compareStrings(a.file, b.file));
}

export function measureHealth(run: PlaywrightRun): RunHealth {
  const retryMs = run.tests.reduce((sum, test) => sum + test.attempts.slice(0, -1).reduce((time, attempt) => time + attempt.durationMs, 0), 0);
  return { timeline: buildTimeline(run), retryMs, fixedWaits: fixedWaits(run), files: fileTimes(run) };
}
