// The policy editor's fields and their conversions. Pure functions: the page
// turns input values into policy JSON, and the Worker validates that JSON with
// core (the same validation as a policy file), so every error has a JSON path.
import type { Policy } from '@sorevalo/testdrift-core';

export interface PolicyField {
  /** id of the input element. */
  readonly inputId: string;
  /** Keys from the policy root to the value, as in a policy file. */
  readonly path: readonly string[];
  /** `number` is shown as stored; `percent` is a 0..1 share shown as a percentage; `boolean` is a checkbox. */
  readonly kind: 'number' | 'percent' | 'boolean';
  readonly read: (policy: Policy) => number | boolean;
}

/** Every value of a version 1 policy, in the order of the policy file. */
export const POLICY_FIELDS: readonly PolicyField[] = [
  { inputId: 'pol-failed', path: ['failOn', 'failedTests'], kind: 'number', read: (p) => p.failOn.failedTests },
  { inputId: 'pol-empty', path: ['failOn', 'emptyRun'], kind: 'boolean', read: (p) => p.failOn.emptyRun },
  { inputId: 'pol-skip', path: ['failOn', 'skippedWithoutReason'], kind: 'number', read: (p) => p.failOn.skippedWithoutReason },
  { inputId: 'pol-flaky', path: ['warnOn', 'flakyTests'], kind: 'number', read: (p) => p.warnOn.flakyTests },
  { inputId: 'pol-retried', path: ['warnOn', 'retriedShare'], kind: 'percent', read: (p) => p.warnOn.retriedShare },
  { inputId: 'pol-p95', path: ['warnOn', 'p95DurationMs'], kind: 'number', read: (p) => p.warnOn.p95DurationMs },
  { inputId: 'pol-new-failures', path: ['compare', 'failOn', 'newFailures'], kind: 'number', read: (p) => p.compare.failOn.newFailures },
  { inputId: 'pol-new-flaky', path: ['compare', 'warnOn', 'newFlaky'], kind: 'number', read: (p) => p.compare.warnOn.newFlaky },
  {
    inputId: 'pol-p95-growth-pct',
    path: ['compare', 'warnOn', 'p95RegressionPct'],
    kind: 'number',
    read: (p) => p.compare.warnOn.p95RegressionPct,
  },
  {
    inputId: 'pol-p95-growth-ms',
    path: ['compare', 'warnOn', 'p95RegressionMinMs'],
    kind: 'number',
    read: (p) => p.compare.warnOn.p95RegressionMinMs,
  },
  { inputId: 'pol-min-sample', path: ['limits', 'minSampleForPercentiles'], kind: 'number', read: (p) => p.limits.minSampleForPercentiles },
  { inputId: 'pol-max-bytes', path: ['limits', 'maxReportBytes'], kind: 'number', read: (p) => p.limits.maxReportBytes },
];

/** A field's value; null when a number input is empty or not a number. */
export type FieldValue = number | boolean | null;
/** Field values by input id. */
export type PolicyValues = ReadonlyMap<string, FieldValue>;

export function valuesFromPolicy(policy: Policy): Map<string, FieldValue> {
  return new Map(POLICY_FIELDS.map((field) => [field.inputId, field.read(policy)]));
}

function childSection(section: Record<string, unknown>, key: string): Record<string, unknown> {
  const existing = section[key];
  if (typeof existing === 'object' && existing !== null) return existing as Record<string, unknown>;
  const created: Record<string, unknown> = {};
  section[key] = created;
  return created;
}

/**
 * Policy JSON for the given values. A missing or empty value becomes `null`,
 * which core rejects with the field's JSON path.
 */
export function policyJson(values: PolicyValues): string {
  const root: Record<string, unknown> = { version: 1 };
  for (const field of POLICY_FIELDS) {
    const keys = field.path.slice(0, -1);
    const last = field.path[field.path.length - 1];
    if (last === undefined) continue;
    const section = keys.reduce(childSection, root);
    section[last] = values.get(field.inputId) ?? null;
  }
  return JSON.stringify(root);
}

/** The text a number input shows; a share is shown as a percentage without float noise (0.07 → "7"). */
export function inputText(field: PolicyField, value: FieldValue): string {
  if (typeof value !== 'number') return '';
  return field.kind === 'percent' ? String(Number((value * 100).toPrecision(12))) : String(value);
}

/** The value of a number input's text; null when it is empty or not a finite number. */
export function parseInput(field: PolicyField, text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return null;
  return field.kind === 'percent' ? value / 100 : value;
}

/** The field a core policy error points at (`$.warnOn.retriedShare`), if any. */
export function fieldForPath(path: string): PolicyField | undefined {
  return POLICY_FIELDS.find((field) => `$.${field.path.join('.')}` === path);
}
