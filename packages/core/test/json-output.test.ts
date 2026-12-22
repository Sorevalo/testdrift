import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, JSON_FORMAT_VERSION, analyzeReports, renderJson, toJsonReport } from '../src/index.js';
import { report, spec } from './helpers.js';
import { htmlFromJsonReport } from './html-helpers.js';

function fixture(name: string): string {
  return readFileSync(new URL(`../../../fixtures/reports/${name}.json`, import.meta.url), 'utf8');
}

describe('renderJson', () => {
  it('serializes the verdict, rules, metrics, comparison, and effective policy', () => {
    const analysis = analyzeReports({ reportText: fixture('compare-pr'), baselineText: fixture('compare-baseline') });
    const parsed = JSON.parse(renderJson(analysis)) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(['formatVersion', 'verdict', 'rules', 'problems', 'metrics', 'baselineMetrics', 'comparison', 'policy']);
    expect(parsed).toMatchObject({ formatVersion: JSON_FORMAT_VERSION, verdict: 'WARN', policy: DEFAULT_POLICY });
    expect(parsed).toEqual(JSON.parse(JSON.stringify(toJsonReport(analysis))));
    expect((parsed.rules as { id: string }[]).map((rule) => rule.id)).toEqual(['compare.warnOn.p95Regression']);
    expect(parsed.baselineMetrics).toMatchObject({ total: 25, p95Ms: 287 });
  });

  it('names the cause of every failed and flaky test', () => {
    const parsed = JSON.parse(renderJson(analyzeReports({ reportText: fixture('flaky') }))) as { problems: unknown };
    expect(parsed.problems).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f]{8}$/) as string,
        kind: 'assertion',
        title: 'toBeVisible failed',
        failed: [{ id: expect.any(String) as string, label: 'checkout.spec.ts › checkout › confirms the order after a valid submission [chromium]' }],
        flaky: [],
      },
      {
        id: expect.stringMatching(/^[0-9a-f]{8}$/) as string,
        kind: 'assertion',
        title: 'toHaveText failed',
        failed: [],
        flaky: [{ id: expect.any(String) as string, label: 'cart.spec.ts › cart › applies a discount code to the total [chromium]' }],
      },
    ]);
  });

  it('uses null for the baseline fields without a baseline', () => {
    const parsed = JSON.parse(renderJson(analyzeReports({ reportText: fixture('healthy') }))) as Record<string, unknown>;
    expect(parsed).toMatchObject({ verdict: 'PASS', rules: [], baselineMetrics: null, comparison: null });
  });

  it('fills omitted policy values from the defaults', () => {
    const analysis = analyzeReports({ reportText: fixture('healthy'), policyText: '{"version":1,"warnOn":{"flakyTests":3}}' });
    const parsed = JSON.parse(renderJson(analysis)) as { policy: typeof DEFAULT_POLICY };
    expect(parsed.policy.warnOn).toEqual({ ...DEFAULT_POLICY.warnOn, flakyTests: 3 });
  });

  it('is byte-identical across runs and ends with one newline', () => {
    const first = renderJson(analyzeReports({ reportText: fixture('flaky') }));
    expect(renderJson(analyzeReports({ reportText: fixture('flaky') }))).toBe(first);
    expect(first.endsWith('}\n')).toBe(true);
  });

  it('writes null worker metrics for an HTML report, still as format version 1', () => {
    const json = report([spec({ results: [{ workerIndex: 3, parallelIndex: 1 }] })]);
    const fromHtml = renderJson(analyzeReports({ reportText: htmlFromJsonReport(json) }));
    const parsed = JSON.parse(fromHtml) as { formatVersion: number; metrics: Record<string, unknown> };
    expect(parsed.formatVersion).toBe(1);
    expect(parsed.metrics).toMatchObject({ workerLoad: null, workerRestarts: null });
    expect(fromHtml).toContain('"workerLoad": null,');
    expect(fromHtml).toContain('"workerRestarts": null,');
    const fromJson = JSON.parse(renderJson(analyzeReports({ reportText: JSON.stringify(json) }))) as { metrics: Record<string, unknown> };
    expect(fromJson.metrics).toMatchObject({ workerLoad: [{ parallelIndex: 1, latencyMs: 100, tests: 1 }], workerRestarts: 1 });
  });

  it('keeps untrusted titles intact as JSON strings', () => {
    const title = 'a "quoted"\n::error::x </script> \u2028 @owner \u0000';
    const text = JSON.stringify(report([spec({ title, status: 'unexpected', results: [{ status: 'failed' }] })]));
    const parsed = JSON.parse(renderJson(analyzeReports({ reportText: text }))) as { rules: { tests: { label: string }[] }[] };
    expect(parsed.rules[0]?.tests[0]?.label).toBe(`a.spec.ts › ${title} [chromium]`);
  });
});
