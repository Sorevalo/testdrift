import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, compareRuns, computeMetrics, evaluatePolicy, parsePolicy, type Policy } from '../src/index.js';
import { attempts, passing, run, spec, type JsonRecord } from './helpers.js';

function evaluate(specs: readonly JsonRecord[], policy: Policy = DEFAULT_POLICY, baselineSpecs?: readonly JsonRecord[]) {
  const current = run(specs);
  const options = { minSampleForPercentiles: policy.limits.minSampleForPercentiles };
  const comparison = baselineSpecs === undefined ? undefined : compareRuns(run(baselineSpecs), current, options);
  return evaluatePolicy({ run: current, metrics: computeMetrics(current, options), policy, comparison });
}

const failed = { status: 'unexpected', results: [{ status: 'failed' }] } as const;
const skippedWithoutReason = { status: 'skipped', results: [{ status: 'skipped' }] } as const;

describe('evaluatePolicy', () => {
  it('passes a clean run', () => {
    expect(evaluate(passing([10, 20, 30]))).toEqual({ verdict: 'PASS', rules: [] });
  });

  it('triggers numeric thresholds only above the threshold', () => {
    const policy = parsePolicy('{"version": 1, "failOn": {"failedTests": 1}}');
    expect(evaluate([spec(failed), spec()], policy).verdict).toBe('PASS');
    const result = evaluate([spec(failed), spec(failed)], policy);
    expect(result.verdict).toBe('FAIL');
    expect(result.rules[0]).toMatchObject({ id: 'failOn.failedTests', level: 'FAIL', observed: 2, threshold: 1 });
  });

  it('orders FAIL rules before WARN rules, then by rule id', () => {
    const result = evaluate([spec(failed), spec(skippedWithoutReason), spec({ status: 'flaky', results: attempts([10, 20]) }), spec()]);
    expect(result.verdict).toBe('FAIL');
    expect(result.rules.map((rule) => rule.id)).toEqual(['failOn.failedTests', 'failOn.skippedWithoutReason', 'warnOn.flakyTests', 'warnOn.retriedShare']);
  });

  it('warns without failing', () => {
    const result = evaluate([spec({ status: 'flaky', results: attempts([10, 20]) }), ...passing(Array.from({ length: 30 }, () => 10))]);
    expect(result.verdict).toBe('WARN');
    expect(result.rules.map((rule) => [rule.id, rule.observed])).toEqual([['warnOn.flakyTests', 1]]);
  });

  it('fails empty runs with a message per kind, unless disabled', () => {
    const none = evaluate([]);
    expect(none.verdict).toBe('FAIL');
    expect(none.rules[0]?.message).toContain('contains no tests');
    const allSkipped = evaluate([spec({ ...skippedWithoutReason, annotations: [{ type: 'skip', description: 'ABC-1' }] })]);
    expect(allSkipped.rules.map((rule) => rule.id)).toEqual(['failOn.emptyRun']);
    expect(allSkipped.rules[0]?.message).toBe('The only test was skipped; no test executed.');
    expect(evaluate([], parsePolicy('{"version": 1, "failOn": {"emptyRun": false}}')).verdict).toBe('PASS');
  });

  it('lists at most 20 offending tests plus a count of the rest', () => {
    const result = evaluate(Array.from({ length: 23 }, (_, index) => spec({ ...failed, title: `t${String(index).padStart(2, '0')}` })));
    const rule = result.rules[0];
    expect(rule?.tests).toHaveLength(20);
    expect(rule?.moreTests).toBe(3);
    expect(rule?.tests[0]?.label).toBe('a.spec.ts › t00 [chromium]');
  });

  it('warns on P95 only when the percentile is known', () => {
    const slow = Array.from({ length: 19 }, () => 31_000);
    expect(evaluate(passing(slow)).verdict).toBe('PASS');
    const result = evaluate(passing([...slow, 10]));
    expect(result.rules.map((rule) => [rule.id, rule.observed])).toEqual([['warnOn.p95DurationMs', 31_000]]);
    expect(result.rules[0]?.tests).toHaveLength(19);
  });

  it('applies compare rules only with a baseline', () => {
    const current = [spec({ id: 'a', ...failed })];
    expect(evaluate(current, DEFAULT_POLICY).rules.map((rule) => rule.id)).toEqual(['failOn.failedTests']);
    expect(evaluate(current, DEFAULT_POLICY, [spec({ id: 'a' })]).rules.map((rule) => rule.id)).toEqual([
      'compare.failOn.newFailures',
      'failOn.failedTests',
    ]);
    expect(evaluate(current, DEFAULT_POLICY, [spec({ id: 'a', ...failed })]).rules.map((rule) => rule.id)).toEqual(['failOn.failedTests']);
  });

  describe('P95 regression', () => {
    const base = Array.from({ length: 20 }, () => 5000);
    const at = (p95: number): JsonRecord[] => passing(Array.from({ length: 20 }, () => p95));
    const regression = (p95: number) => evaluate(at(p95), DEFAULT_POLICY, passing(base)).rules.map((rule) => rule.id);

    it('needs the delta to exceed both the percentage and the milliseconds', () => {
      expect(regression(6000)).toEqual([]); // +1000 ms and +20%: neither is exceeded
      expect(regression(6001)).toEqual(['compare.warnOn.p95Regression']);
      const small = passing(Array.from({ length: 20 }, () => 100));
      // +1100% but only +1100 ms → triggers; +900% (+900 ms) → no.
      expect(evaluate(passing(Array.from({ length: 20 }, () => 1200)), DEFAULT_POLICY, small).rules.map((rule) => rule.id)).toEqual(['compare.warnOn.p95Regression']);
      expect(evaluate(passing(Array.from({ length: 20 }, () => 1000)), DEFAULT_POLICY, small).rules).toEqual([]);
      // +1500 ms but only +5% → no.
      expect(evaluate(at(31_500), parsePolicy('{"version": 1, "warnOn": {"p95DurationMs": 99999}}'), at(30_000)).rules).toEqual([]);
    });

    it('does not trigger when either P95 is n/a', () => {
      expect(evaluate(passing([90_000]), DEFAULT_POLICY, passing(base)).rules.map((rule) => rule.id)).toEqual([]);
    });
  });
});
