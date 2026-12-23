// Drift over time: a small file that remembers the outcome of every test in
// the last runs, without a server. One report can only show retries within
// one run; the history shows which tests keep flipping and since when a test
// has been failing.
import { ParseError } from './errors.js';
import type { Verdict } from './evaluate.js';
import { describeJsonType, getOwn, isJsonObject, parseJsonText, pathIndex, pathKey, type JsonObject } from './json.js';
import { matchKeys } from './identity.js';
import { isExecuted, isFlakyInRun, latencyMs } from './metrics.js';
import { compareStrings } from './order.js';
import type { PlaywrightRun, TestCase } from './report.js';

/** Outcome of a test in one run: passed, failed, flaky (passed on a retry), or skipped. */
export type HistoryOutcome = 'P' | 'F' | 'K' | 'S';

export interface HistoryEntry {
  readonly outcome: HistoryOutcome;
  /** Latency of the last attempt; 0 for a skipped test. */
  readonly latencyMs: number;
}

export interface HistoryRun {
  readonly startMs: number | null;
  /** Branch, commit, or file name; shown next to the run. Null for a run that is known by its time only. */
  readonly label: string | null;
  readonly verdict: Verdict;
  readonly wallMs: number;
  /** Outcomes by match key (identity.ts), which is the same for a test in every report format. */
  readonly tests: ReadonlyMap<string, HistoryEntry>;
}

export interface History {
  /** Oldest first. */
  readonly runs: readonly HistoryRun[];
}

export const EMPTY_HISTORY: History = { runs: [] };
export const DEFAULT_HISTORY_RUNS = 50;
export const MAX_HISTORY_RUNS = 500;
/** Upper bound for the text of a history file, in UTF-16 code units. */
export const MAX_HISTORY_CHARS = 100_000_000;
const ABSENT = '-';
/** The name that 0.4.0 and 0.4.1 saved with every run without commit data. It says nothing about an older run. */
const FORMER_PLACEHOLDER = 'this run';

/** The status a person sees: a test that passed on a retry counts as flaky. */
export function outcomeOf(test: TestCase): HistoryOutcome {
  if (test.status === 'failed') return 'F';
  if (isFlakyInRun(test)) return 'K';
  return test.status === 'skipped' ? 'S' : 'P';
}

/** Puts a run in its place by time and drops the oldest runs above the limit. */
function insertRun(history: History, added: HistoryRun, maxRuns: number): History {
  const { startMs } = added;
  const others = history.runs.filter((entry) => startMs === null || entry.startMs !== startMs);
  // Runs without a start time keep the order in which they were added.
  const at = startMs === null ? -1 : others.findIndex((entry) => entry.startMs !== null && entry.startMs > startMs);
  const runs = at === -1 ? [...others, added] : [...others.slice(0, at), added, ...others.slice(at)];
  return { runs: runs.slice(-Math.min(Math.max(1, maxRuns), MAX_HISTORY_RUNS)) };
}

/** Adds a run; one with the same start time is replaced, so reporting a run twice counts it once. */
export function addToHistory(
  history: History,
  run: PlaywrightRun,
  facts: { readonly verdict: Verdict; readonly label: string | null },
  maxRuns = DEFAULT_HISTORY_RUNS,
): History {
  const tests = new Map<string, HistoryEntry>();
  for (const [test, key] of matchKeys(run.tests)) tests.set(key, { outcome: outcomeOf(test), latencyMs: isExecuted(test) ? Math.round(latencyMs(test)) : 0 });
  return insertRun(history, { startMs: run.info.startMs, label: facts.label, verdict: facts.verdict, wallMs: Math.round(run.stats.durationMs), tests }, maxRuns);
}

/** Joins two histories by time; a run that both hold is taken from the second. */
export function mergeHistories(first: History, second: History, maxRuns = DEFAULT_HISTORY_RUNS): History {
  return second.runs.reduce((history, run) => insertRun(history, run, maxRuns), first);
}

/** Every test of the history, sorted. */
function keysOf(history: History): string[] {
  return [...new Set(history.runs.flatMap((run) => [...run.tests.keys()]))].sort(compareStrings);
}

/** What a test did over the runs of a history. */
export type TrendKind =
  /** Fails now, passed the last time it ran. */
  | 'new-failure'
  /** Has failed in every run since at least the one before. */
  | 'broken'
  /** Passed on a retry, or went back and forth between passing and failing. */
  | 'flaky'
  /** Passes now, failed the last time it ran. */
  | 'fixed'
  | 'stable';

export interface TestTrend {
  /** Names the test: `cart.spec.ts › cart › adds an item [chromium]`. */
  readonly key: string;
  readonly kind: TrendKind;
  /** One character per run, oldest first: P, F, K, S, or `-` when the test was not in the run. */
  readonly outcomes: string;
  readonly executed: number;
  readonly failed: number;
  readonly flaky: number;
  /** Changes between passing and failing from one executed run to the next. */
  readonly flips: number;
  /** Share of executed runs that were flaky or flipped, 0 to 1. */
  readonly flakeRate: number;
  /** Index of the run that started the current streak of failures; null when the test does not fail now. */
  readonly failingSince: number | null;
}

function trendOf(key: string, runs: readonly HistoryRun[]): TestTrend {
  const outcomes = runs.map((run) => run.tests.get(key)?.outcome ?? ABSENT);
  const executed = outcomes.flatMap((outcome, index) => (outcome === ABSENT || outcome === 'S' ? [] : [{ failed: outcome === 'F', flaky: outcome === 'K', index }]));
  const failed = executed.filter((entry) => entry.failed).length;
  const flaky = executed.filter((entry) => entry.flaky).length;
  let flips = 0;
  executed.forEach((entry, position) => {
    const before = executed[position - 1];
    if (before !== undefined && before.failed !== entry.failed) flips++;
  });
  const last = executed.at(-1);
  // Only a test that ran in the latest run says something about now.
  const failsNow = last?.failed === true && last.index === runs.length - 1;
  const streakStart = failsNow ? executed.findLastIndex((entry) => !entry.failed) + 1 : -1;
  const streak = failsNow ? executed.length - streakStart : 0;
  let kind: TrendKind = 'stable';
  if (failsNow && (streak >= 2 || executed.length === 1)) kind = flips >= 3 ? 'flaky' : streak >= 2 ? 'broken' : 'new-failure';
  else if (flaky > 0 || flips >= 2) kind = 'flaky';
  else if (failsNow) kind = 'new-failure';
  else if (flips === 1 && executed.at(-2)?.failed === true) kind = 'fixed';
  return {
    key,
    kind,
    outcomes: outcomes.join(''),
    executed: executed.length,
    failed,
    flaky,
    flips,
    // A single break or fix is one flip; it is a change, not flakiness.
    flakeRate: executed.length === 0 ? 0 : Math.min(1, (flaky + Math.max(0, flips - 1)) / executed.length),
    failingSince: failsNow ? (executed[streakStart]?.index ?? null) : null,
  };
}

const KIND_ORDER: Readonly<Record<TrendKind, number>> = { 'new-failure': 0, broken: 1, flaky: 2, fixed: 3, stable: 4 };

/** Every test's trend: what needs attention first, then by flake rate, then by name. */
export function analyzeHistory(history: History): TestTrend[] {
  return keysOf(history)
    .map((key) => trendOf(key, history.runs))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.flakeRate - a.flakeRate || b.failed - a.failed || compareStrings(a.key, b.key));
}

/**
 * Serializes a history. Tests are listed once; each run holds one outcome
 * character per test and the latencies of the tests that executed.
 */
export function renderHistory(history: History): string {
  const tests = keysOf(history);
  const runs = history.runs.map((run) => {
    const entries = tests.map((key) => run.tests.get(key));
    return {
      start: run.startMs,
      label: run.label,
      verdict: run.verdict,
      wallMs: run.wallMs,
      outcomes: entries.map((entry) => entry?.outcome ?? ABSENT).join(''),
      ms: entries.flatMap((entry) => (entry === undefined || entry.outcome === 'S' ? [] : [entry.latencyMs])),
    };
  });
  return `${JSON.stringify({ version: 1, tests, runs })}\n`;
}

function historyError(path: string, detail: string): ParseError {
  return new ParseError(`Invalid history at ${path}: ${detail}.`, { kind: 'shape', path });
}

function listAt(object: JsonObject, key: string): readonly unknown[] {
  const value = getOwn(object, key);
  if (!Array.isArray(value)) throw historyError(pathKey('$', key), `expected an array, found ${describeJsonType(value)}`);
  return value;
}

function isOutcome(value: string): value is HistoryOutcome {
  return value === 'P' || value === 'F' || value === 'K' || value === 'S';
}

function readRun(value: unknown, path: string, keys: readonly string[]): HistoryRun {
  if (!isJsonObject(value)) throw historyError(path, `expected an object, found ${describeJsonType(value)}`);
  const start = getOwn(value, 'start');
  const label = getOwn(value, 'label');
  const verdict = getOwn(value, 'verdict');
  const wallMs = getOwn(value, 'wallMs');
  const outcomes = getOwn(value, 'outcomes');
  const latencies = getOwn(value, 'ms');
  if (verdict !== 'PASS' && verdict !== 'WARN' && verdict !== 'FAIL') throw historyError(pathKey(path, 'verdict'), 'expected PASS, WARN, or FAIL');
  if (typeof outcomes !== 'string' || outcomes.length !== keys.length) throw historyError(pathKey(path, 'outcomes'), `expected ${String(keys.length)} characters, one per test`);
  if (!Array.isArray(latencies)) throw historyError(pathKey(path, 'ms'), `expected an array, found ${describeJsonType(latencies)}`);
  const tests = new Map<string, HistoryEntry>();
  let next = 0;
  keys.forEach((key, index) => {
    const outcome = outcomes.charAt(index);
    if (outcome === ABSENT) return;
    if (!isOutcome(outcome)) throw historyError(pathKey(path, 'outcomes'), `unknown outcome ${JSON.stringify(outcome)}`);
    const latency: unknown = outcome === 'S' ? 0 : latencies[next++];
    if (typeof latency !== 'number' || !Number.isFinite(latency) || latency < 0) throw historyError(pathKey(path, 'ms'), 'expected one number of at least 0 per executed test');
    tests.set(key, { outcome, latencyMs: latency });
  });
  return {
    startMs: typeof start === 'number' && Number.isFinite(start) ? start : null,
    label: typeof label === 'string' && label !== FORMER_PLACEHOLDER ? label.slice(0, 200) : null,
    verdict,
    wallMs: typeof wallMs === 'number' && Number.isFinite(wallMs) && wallMs >= 0 ? wallMs : 0,
    tests,
  };
}

/** Parses a history file written by {@link renderHistory}. Every problem is a {@link ParseError} with its JSON path. */
export function parseHistory(text: string): History {
  if (text.length > MAX_HISTORY_CHARS) throw new ParseError(`The history is larger than ${String(MAX_HISTORY_CHARS)} characters.`, { kind: 'size', path: '$' });
  const value = parseJsonText(text, 'history');
  if (!isJsonObject(value)) throw historyError('$', `expected an object, found ${describeJsonType(value)}`);
  if (getOwn(value, 'version') !== 1) throw historyError('$.version', 'expected 1');
  const keys = new Set<string>();
  listAt(value, 'tests').forEach((entry, index) => {
    if (typeof entry !== 'string') throw historyError(pathIndex('$.tests', index), `expected a string, found ${describeJsonType(entry)}`);
    if (keys.has(entry)) throw historyError(pathIndex('$.tests', index), 'duplicate test');
    keys.add(entry);
  });
  const names = [...keys];
  return { runs: listAt(value, 'runs').map((run, index) => readRun(run, pathIndex('$.runs', index), names)) };
}
