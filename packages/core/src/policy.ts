import { ParseError } from './errors.js';
import { describeJsonType, getOwn, isJsonObject, parseJsonText, pathKey, type JsonObject } from './json.js';

/** A validated, complete TestDrift policy (version 1). */
export interface Policy {
  readonly version: 1;
  readonly failOn: {
    readonly failedTests: number;
    readonly emptyRun: boolean;
    readonly skippedWithoutReason: number;
  };
  readonly warnOn: {
    readonly flakyTests: number;
    readonly retriedShare: number;
    readonly p95DurationMs: number;
  };
  readonly compare: {
    readonly failOn: { readonly newFailures: number };
    readonly warnOn: {
      readonly newFlaky: number;
      readonly p95RegressionPct: number;
      readonly p95RegressionMinMs: number;
    };
  };
  readonly limits: {
    readonly minSampleForPercentiles: number;
    readonly maxReportBytes: number;
  };
}

/** The built-in policy, used when no policy file is given and for every value a policy file omits. */
export const DEFAULT_POLICY: Policy = Object.freeze({
  version: 1,
  failOn: Object.freeze({ failedTests: 0, emptyRun: true, skippedWithoutReason: 0 }),
  warnOn: Object.freeze({ flakyTests: 0, retriedShare: 0.05, p95DurationMs: 30000 }),
  compare: Object.freeze({
    failOn: Object.freeze({ newFailures: 0 }),
    warnOn: Object.freeze({ newFlaky: 0, p95RegressionPct: 20, p95RegressionMinMs: 1000 }),
  }),
  limits: Object.freeze({ minSampleForPercentiles: 20, maxReportBytes: 100000000 }),
});

/** Upper bound for policy text (UTF-16 code units), far above any real policy. */
export const MAX_POLICY_CHARS = 1_000_000;

type FieldKind = 'count' | 'milliseconds' | 'percent' | 'share' | 'boolean' | 'positiveInteger';

interface SectionSpec {
  readonly [key: string]: FieldKind | SectionSpec;
}

const POLICY_SPEC = {
  failOn: { failedTests: 'count', emptyRun: 'boolean', skippedWithoutReason: 'count' },
  warnOn: { flakyTests: 'count', retriedShare: 'share', p95DurationMs: 'milliseconds' },
  compare: {
    failOn: { newFailures: 'count' },
    warnOn: { newFlaky: 'count', p95RegressionPct: 'percent', p95RegressionMinMs: 'milliseconds' },
  },
  limits: { minSampleForPercentiles: 'positiveInteger', maxReportBytes: 'positiveInteger' },
} as const satisfies SectionSpec;

const FIELD_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'failOn.failedTests': 'FAIL when more tests than this failed.',
  'failOn.emptyRun': 'FAIL when no test executed (zero tests, or all skipped).',
  'failOn.skippedWithoutReason': 'FAIL when more tests than this were skipped without a reason.',
  'warnOn.flakyTests': 'WARN when more tests than this were flaky in this run.',
  'warnOn.retriedShare': 'WARN when the share of executed tests that were retried is above this (0 to 1).',
  'warnOn.p95DurationMs': 'WARN when the P95 latency (last attempt, nearest rank) is above this many milliseconds.',
  'compare.failOn.newFailures': 'FAIL when more tests than this fail now but did not fail in the baseline.',
  'compare.warnOn.newFlaky': 'WARN when more tests than this are flaky now but were not flaky in the baseline.',
  'compare.warnOn.p95RegressionPct': 'WARN when the P95 latency grew by more than this percentage (together with p95RegressionMinMs).',
  'compare.warnOn.p95RegressionMinMs': 'WARN when the P95 latency grew by more than this many milliseconds (together with p95RegressionPct).',
  'limits.minSampleForPercentiles': 'Minimum number of executed tests for P50 and P95; below it they are n/a.',
  'limits.maxReportBytes': 'Largest report accepted, in bytes.',
};

function fieldSchema(kind: FieldKind, defaultValue: unknown, description: string | undefined): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  if (description !== undefined) base.description = description;
  switch (kind) {
    case 'boolean':
      return { ...base, type: 'boolean', default: defaultValue };
    case 'count':
      return { ...base, type: 'integer', minimum: 0, default: defaultValue };
    case 'positiveInteger':
      return { ...base, type: 'integer', minimum: 1, default: defaultValue };
    case 'share':
      return { ...base, type: 'number', minimum: 0, maximum: 1, default: defaultValue };
    case 'milliseconds':
    case 'percent':
      return { ...base, type: 'number', minimum: 0, default: defaultValue };
  }
}

function sectionSchema(spec: SectionSpec, defaults: JsonObject, trail: string): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(spec)) {
    const name = trail === '' ? key : `${trail}.${key}`;
    const defaultValue = getOwn(defaults, key);
    properties[key] =
      typeof child === 'string'
        ? fieldSchema(child, defaultValue, FIELD_DESCRIPTIONS[name])
        : sectionSchema(child, isJsonObject(defaultValue) ? defaultValue : {}, name);
  }
  return { type: 'object', additionalProperties: false, properties };
}

/**
 * JSON Schema (draft 2020-12) of a version 1 policy file. The repository's
 * `testdrift.policy.schema.json` is this object, serialized; a test keeps them equal.
 */
export const POLICY_SCHEMA: Readonly<Record<string, unknown>> = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://raw.githubusercontent.com/Sorevalo/testdrift/main/testdrift.policy.schema.json',
  title: 'TestDrift policy',
  description: 'Thresholds that turn a Playwright JSON report into a PASS / WARN / FAIL verdict. Omitted values use the built-in defaults. Numeric thresholds trigger when the observed value is greater than the threshold.',
  type: 'object',
  additionalProperties: false,
  required: ['version'],
  properties: {
    $schema: { type: 'string' },
    version: { const: 1 },
    ...(sectionSchema(POLICY_SPEC, DEFAULT_POLICY as unknown as JsonObject, '').properties as Record<string, unknown>),
  },
});

function policyError(path: string, detail: string): ParseError {
  return new ParseError(`Invalid policy at ${path}: ${detail}.`, { kind: 'policy', path });
}

function validateField(kind: FieldKind, value: unknown, path: string): number | boolean {
  if (kind === 'boolean') {
    if (typeof value !== 'boolean') throw policyError(path, `expected a boolean, found ${describeJsonType(value)}`);
    return value;
  }
  if (typeof value !== 'number') throw policyError(path, `expected a number, found ${describeJsonType(value)}`);
  if (value < 0) throw policyError(path, `expected a non-negative number, found ${String(value)}`);
  if ((kind === 'count' || kind === 'positiveInteger') && !Number.isInteger(value)) {
    throw policyError(path, `expected a whole number, found ${String(value)}`);
  }
  if (kind === 'positiveInteger' && value < 1) throw policyError(path, `expected a whole number of at least 1, found ${String(value)}`);
  if (kind === 'share' && value > 1) throw policyError(path, `expected a number from 0 to 1, found ${String(value)}`);
  return value;
}

function validateSection(spec: SectionSpec, value: unknown, defaults: JsonObject, path: string): Record<string, unknown> {
  if (!isJsonObject(value)) throw policyError(path, `expected an object, found ${describeJsonType(value)}`);
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(spec, key)) throw policyError(pathKey(path, key), 'unknown key');
  }
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(spec)) {
    const childPath = pathKey(path, key);
    const defaultValue = getOwn(defaults, key);
    const provided = Object.hasOwn(value, key);
    if (typeof child === 'string') {
      result[key] = provided ? validateField(child, getOwn(value, key), childPath) : defaultValue;
    } else {
      const childDefaults = isJsonObject(defaultValue) ? defaultValue : {};
      result[key] = provided ? validateSection(child, getOwn(value, key), childDefaults, childPath) : validateSection(child, {}, childDefaults, childPath);
    }
  }
  return result;
}

/**
 * Validates a parsed policy and fills every omitted value from
 * {@link DEFAULT_POLICY}. `$schema` is the only extra key allowed; any other
 * unknown key, a wrong type, a negative number, or a `retriedShare` outside 0..1
 * is a {@link ParseError} with the JSON path.
 */
export function validatePolicy(value: unknown): Policy {
  if (!isJsonObject(value)) throw policyError('$', `expected an object, found ${describeJsonType(value)}`);
  for (const key of Object.keys(value)) {
    if (key !== '$schema' && key !== 'version' && !Object.hasOwn(POLICY_SPEC, key)) {
      throw policyError(pathKey('$', key), 'unknown key');
    }
  }
  const schema = getOwn(value, '$schema');
  if (schema !== undefined && typeof schema !== 'string') {
    throw policyError('$.$schema', `expected a string, found ${describeJsonType(schema)}`);
  }
  if (!Object.hasOwn(value, 'version')) throw policyError('$.version', 'missing required key (expected 1)');
  const version = getOwn(value, 'version');
  if (version !== 1) throw policyError('$.version', `unsupported version ${JSON.stringify(version)} (expected 1)`);

  const sections = { ...value };
  delete sections.$schema;
  delete sections.version;
  const validated = validateSection(POLICY_SPEC, sections, DEFAULT_POLICY as unknown as JsonObject, '$');
  return { version: 1, ...validated } as unknown as Policy;
}

/** Parses and validates policy JSON text. */
export function parsePolicy(text: string): Policy {
  if (text.length > MAX_POLICY_CHARS) {
    throw new ParseError(`The policy is larger than ${String(MAX_POLICY_CHARS)} characters.`, { kind: 'size', path: '$' });
  }
  return validatePolicy(parseJsonText(text, 'policy'));
}
