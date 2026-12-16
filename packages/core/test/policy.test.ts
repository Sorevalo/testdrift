import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, POLICY_SCHEMA, ParseError, parsePolicy, validatePolicy } from '../src/index.js';
import { thrown } from './helpers.js';

function policyError(text: string): ParseError {
  const error = thrown(() => parsePolicy(text));
  if (!(error instanceof ParseError)) throw new Error('expected a ParseError');
  return error;
}

describe('DEFAULT_POLICY', () => {
  it('matches the built-in default of AGENTS.md §7.3', () => {
    expect(DEFAULT_POLICY).toEqual({
      version: 1,
      failOn: { failedTests: 0, emptyRun: true, skippedWithoutReason: 0 },
      warnOn: { flakyTests: 0, retriedShare: 0.05, p95DurationMs: 30000 },
      compare: {
        failOn: { newFailures: 0 },
        warnOn: { newFlaky: 0, p95RegressionPct: 20, p95RegressionMinMs: 1000 },
      },
      limits: { minSampleForPercentiles: 20, maxReportBytes: 100000000 },
    });
  });

  it('is deeply frozen', () => {
    expect(Object.isFrozen(DEFAULT_POLICY)).toBe(true);
    expect(Object.isFrozen(DEFAULT_POLICY.compare.warnOn)).toBe(true);
    expect(Object.isFrozen(DEFAULT_POLICY.limits)).toBe(true);
  });
});

describe('parsePolicy', () => {
  it('accepts the documented example policy', () => {
    const text = JSON.stringify({ $schema: './testdrift.policy.schema.json', ...DEFAULT_POLICY });
    expect(parsePolicy(text)).toEqual(DEFAULT_POLICY);
  });

  it('fills omitted sections and values from the defaults', () => {
    const policy = parsePolicy('{"version": 1, "warnOn": {"flakyTests": 3}, "compare": {"warnOn": {"p95RegressionPct": 50}}}');
    expect(policy.warnOn).toEqual({ flakyTests: 3, retriedShare: 0.05, p95DurationMs: 30000 });
    expect(policy.compare).toEqual({ failOn: { newFailures: 0 }, warnOn: { newFlaky: 0, p95RegressionPct: 50, p95RegressionMinMs: 1000 } });
    expect(policy.failOn).toEqual(DEFAULT_POLICY.failOn);
    expect(policy.limits).toEqual(DEFAULT_POLICY.limits);
    expect(parsePolicy('{"version": 1}')).toEqual(DEFAULT_POLICY);
  });

  it('accepts the boundaries of each value', () => {
    const policy = parsePolicy('{"version": 1, "warnOn": {"retriedShare": 1}, "failOn": {"emptyRun": false}, "limits": {"minSampleForPercentiles": 1}}');
    expect(policy.warnOn.retriedShare).toBe(1);
    expect(policy.failOn.emptyRun).toBe(false);
    expect(policy.limits.minSampleForPercentiles).toBe(1);
    expect(parsePolicy('{"version": 1, "warnOn": {"retriedShare": 0}}').warnOn.retriedShare).toBe(0);
  });

  it.each([
    ['[]', '$', 'expected an object, found an array'],
    ['{}', '$.version', 'missing required key (expected 1)'],
    ['{"version": 2}', '$.version', 'unsupported version 2 (expected 1)'],
    ['{"version": "1"}', '$.version', 'unsupported version "1" (expected 1)'],
    ['{"version": 1, "$schema": 5}', '$.$schema', 'expected a string, found a number'],
    ['{"version": 1, "failon": {}}', '$.failon', 'unknown key'],
    ['{"version": 1, "warnOn": {"flaky": 1}}', '$.warnOn.flaky', 'unknown key'],
    ['{"version": 1, "compare": {"warnOn": {"p95RegressionPct": -1}}}', '$.compare.warnOn.p95RegressionPct', 'expected a non-negative number, found -1'],
    ['{"version": 1, "warnOn": {"retriedShare": 1.5}}', '$.warnOn.retriedShare', 'expected a number from 0 to 1, found 1.5'],
    ['{"version": 1, "failOn": {"failedTests": 0.5}}', '$.failOn.failedTests', 'expected a whole number, found 0.5'],
    ['{"version": 1, "failOn": {"failedTests": "0"}}', '$.failOn.failedTests', 'expected a number, found a string'],
    ['{"version": 1, "failOn": {"emptyRun": 1}}', '$.failOn.emptyRun', 'expected a boolean, found a number'],
    ['{"version": 1, "failOn": null}', '$.failOn', 'expected an object, found null'],
    ['{"version": 1, "limits": {"minSampleForPercentiles": 0}}', '$.limits.minSampleForPercentiles', 'expected a whole number of at least 1, found 0'],
    ['{"version": 1, "limits": {"a b": 1}}', '$.limits["a b"]', 'unknown key'],
    ['{"version": 1, "__proto__": {"failOn": {"failedTests": 99}}}', '$.__proto__', 'unknown key'],
    ['{"version": 1, "failOn": {"__proto__": {}}}', '$.failOn.__proto__', 'unknown key'],
    ['{"version": 1, "constructor": {}}', '$.constructor', 'unknown key'],
  ])('rejects %s at %s', (text, path, detail) => {
    const error = policyError(text);
    expect(error.kind).toBe('policy');
    expect(error.path).toBe(path);
    expect(error.message).toBe(`Invalid policy at ${path}: ${detail}.`);
  });

  it('reports JSON syntax errors with their position', () => {
    const error = policyError('{"version": 1,}');
    expect(error.kind).toBe('syntax');
    expect(error.message).toContain('The policy is not valid JSON');
    expect(error.position).toBe(14);
  });

  it('does not pollute Object.prototype', () => {
    expect(() => validatePolicy(JSON.parse('{"version": 1, "__proto__": {"polluted": true}}'))).toThrow(ParseError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects oversized policy text', () => {
    expect(policyError(' '.repeat(1_000_001)).kind).toBe('size');
  });
});

describe('testdrift.policy.schema.json', () => {
  // The root copy serves `"$schema": "./testdrift.policy.schema.json"` in this
  // repository; the CLI package ships the second copy.
  it.each(['../../../testdrift.policy.schema.json', '../../cli/testdrift.policy.schema.json'])(
    '%s is POLICY_SCHEMA, serialized (regenerate with scripts/gen-policy-schema.mjs)',
    (file) => {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toBe(`${JSON.stringify(POLICY_SCHEMA, null, 2)}\n`);
    },
  );

  it('is identified by its raw.githubusercontent.com URL', () => {
    expect(POLICY_SCHEMA.$id).toBe('https://raw.githubusercontent.com/Sorevalo/testdrift/main/testdrift.policy.schema.json');
  });

  it('lists every policy value with its default', () => {
    const properties = POLICY_SCHEMA.properties as Record<string, { properties: Record<string, { default?: unknown; properties?: unknown }> }>;
    expect(properties.failOn?.properties.failedTests?.default).toBe(0);
    expect(properties.warnOn?.properties.retriedShare).toMatchObject({ minimum: 0, maximum: 1, default: 0.05 });
    expect(properties.limits?.properties.maxReportBytes?.default).toBe(100000000);
    expect(Object.keys(properties)).toEqual(['$schema', 'version', 'failOn', 'warnOn', 'compare', 'limits']);
  });
});
