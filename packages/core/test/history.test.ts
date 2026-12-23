// The history file and what it says about each test.
import { describe, expect, it } from 'vitest';
import {
  EMPTY_HISTORY,
  ParseError,
  addToHistory,
  analyzeHistory,
  parseHistory,
  renderHistory,
  type History,
  type PlaywrightRun,
  type TestTrend,
} from '../src/index.js';
import { run, spec, thrown } from './helpers.js';

const STATUS = {
  P: { status: 'expected', results: [{}] },
  F: { status: 'unexpected', results: [{ status: 'failed' }] },
  K: { status: 'flaky', results: [{ status: 'failed' }, { retry: 1, duration: 40 }] },
  S: { status: 'skipped', results: [{ status: 'skipped', duration: 0 }] },
} as const;

/** One run from an outcome per test id; `-` leaves the test out. */
function oneRun(outcomes: Readonly<Record<string, string>>, startMs: number | null): PlaywrightRun {
  const tests = Object.entries(outcomes).filter(([, outcome]) => outcome !== '-');
  const parsed = run(tests.map(([id, outcome]) => spec({ id, title: id, ...STATUS[outcome as keyof typeof STATUS] })));
  return { ...parsed, info: { ...parsed.info, startMs } };
}

/** A history from outcome strings per test, oldest run first. */
function historyOf(tests: Readonly<Record<string, string>>, maxRuns?: number): History {
  const length = Math.max(...Object.values(tests).map((outcomes) => outcomes.length));
  let history = EMPTY_HISTORY;
  for (let index = 0; index < length; index++) {
    const outcomes = Object.fromEntries(Object.entries(tests).map(([id, text]) => [id, text[index] ?? '-']));
    history = addToHistory(history, oneRun(outcomes, 1000 * (index + 1)), { verdict: 'PASS', label: `run ${String(index + 1)}` }, maxRuns);
  }
  return history;
}

function trend(outcomes: string): TestTrend {
  const found = analyzeHistory(historyOf({ probe: outcomes })).find((entry) => entry.key === 'a.spec.ts › probe [chromium]');
  if (found === undefined) throw new Error('no trend');
  return found;
}

describe('trends', () => {
  it.each([
    ['PPPP', 'stable', 0, null],
    ['PPPF', 'new-failure', 0, 3],
    ['F', 'new-failure', 0, 0],
    ['PPFF', 'broken', 0, 2],
    ['FFFF', 'broken', 0, 0],
    ['PPKP', 'flaky', 0.25, null],
    ['PFPP', 'flaky', 0.25, null],
    ['PFPF', 'flaky', 0.5, 3],
    ['PFPFF', 'flaky', 0.4, 3],
    ['PFFP', 'flaky', 0.25, null],
    ['FFFP', 'fixed', 0, null],
    ['FFPP', 'stable', 0, null],
    ['PSSP', 'stable', 0, null],
    ['PSF', 'new-failure', 0, 2],
    // The test is gone from the latest run, so it does not fail now.
    ['PF-', 'stable', 0, null],
  ])('%s is %s', (outcomes, kind, flakeRate, failingSince) => {
    // A second test keeps the run count when the probe is absent.
    const found = analyzeHistory(historyOf({ probe: outcomes, other: 'P'.repeat(outcomes.length) })).find((entry) => entry.key === 'a.spec.ts › probe [chromium]');
    expect(found).toMatchObject({ outcomes, kind, failingSince });
    expect(found?.flakeRate).toBeCloseTo(flakeRate, 6);
  });

  it('lists what needs attention first', () => {
    const trends = analyzeHistory(historyOf({ stable: 'PPP', fixed: 'FFP', flaky: 'PFP', broken: 'PFF', fresh: 'PPF' }));
    expect(trends.map((entry) => entry.key)).toEqual(['fresh', 'broken', 'flaky', 'fixed', 'stable'].map((title) => `a.spec.ts › ${title} [chromium]`));
    expect(trend('PPKPPF')).toMatchObject({ executed: 6, failed: 1, flaky: 1, flips: 1 });
  });
});

describe('addToHistory', () => {
  it('replaces a run with the same start time and keeps runs in time order', () => {
    let history = historyOf({ a: 'PP' });
    history = addToHistory(history, oneRun({ a: 'F' }, 2000), { verdict: 'FAIL', label: 'again' });
    expect(history.runs.map((entry) => [entry.startMs, entry.label])).toEqual([[1000, 'run 1'], [2000, 'again']]);
    history = addToHistory(history, oneRun({ a: 'P' }, 1500), { verdict: 'PASS', label: 'late' });
    history = addToHistory(history, oneRun({ a: 'P' }, null), { verdict: 'PASS', label: 'unknown time' });
    expect(history.runs.map((entry) => entry.label)).toEqual(['run 1', 'late', 'again', 'unknown time']);
  });

  it('drops the oldest runs above the limit, and tests that no kept run has', () => {
    const history = historyOf({ old: 'P--', kept: 'PPP' }, 2);
    expect(history.runs.map((entry) => entry.label)).toEqual(['run 2', 'run 3']);
    expect(analyzeHistory(history).map((entry) => entry.key)).toEqual(['a.spec.ts › kept [chromium]']);
  });
});

describe('the history file', () => {
  const history = historyOf({ a: 'PFK', b: 'S-P', __proto__x: 'PPP' });

  it('round-trips and is small: outcomes are one character per test', () => {
    const text = renderHistory(history);
    expect(parseHistory(text)).toEqual(history);
    expect(renderHistory(parseHistory(text))).toBe(text);
    const value = JSON.parse(text) as { runs: { outcomes: string; ms: number[] }[] };
    expect(value.runs.map((entry) => entry.outcomes)).toEqual(['PPS', 'PF-', 'PKP']);
    expect(value.runs.map((entry) => entry.ms.length)).toEqual([2, 2, 3]);
  });

  it.each([
    ['[]', '$', 'expected an object'],
    ['{"version":2}', '$.version', 'expected 1'],
    ['{"version":1}', '$.tests', 'expected an array'],
    ['{"version":1,"tests":[["a"]],"runs":[]}', '$.tests[0]', 'expected a string'],
    ['{"version":1,"tests":["a","a"],"runs":[]}', '$.tests[1]', 'duplicate test'],
    ['{"version":1,"tests":["a"],"runs":[{"verdict":"PASS","outcomes":"PP","ms":[1,1]}]}', '$.runs[0].outcomes', 'expected 1 characters'],
    ['{"version":1,"tests":["a"],"runs":[{"verdict":"PASS","outcomes":"X","ms":[1]}]}', '$.runs[0].outcomes', 'unknown outcome'],
    ['{"version":1,"tests":["a"],"runs":[{"verdict":"PASS","outcomes":"P","ms":[]}]}', '$.runs[0].ms', 'expected one number'],
    ['{"version":1,"tests":[],"runs":[{"verdict":"MAYBE","outcomes":"","ms":[]}]}', '$.runs[0].verdict', 'expected PASS, WARN, or FAIL'],
  ])('rejects %s at %s', (text, path, detail) => {
    const error = thrown(() => parseHistory(text));
    expect(error).toBeInstanceOf(ParseError);
    expect(error).toMatchObject({ kind: 'shape', path });
    expect((error as ParseError).message).toContain(detail);
  });

  it('gives no name to a run that an earlier version saved as "this run"', () => {
    const saved = renderHistory({ runs: historyOf({ a: 'PF' }).runs.map((run, index) => ({ ...run, label: index === 0 ? 'this run' : 'main@1a2b3c4' })) });
    expect(parseHistory(saved).runs.map((run) => run.label)).toEqual([null, 'main@1a2b3c4']);
  });

  it('reports broken JSON as a syntax error', () => {
    expect(thrown(() => parseHistory('{"version": 1,'))).toMatchObject({ kind: 'syntax' });
  });
});
