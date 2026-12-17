// The Worker side of the web app: request handling, the size guard, errors,
// and the view built from core. Runs in Node; the same modules run in the
// browser Worker.
import { readFileSync } from 'node:fs';
import { DEFAULT_POLICY, analyzeReports } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { SAMPLE_NAMES, type ReportFile, type SampleName, type WorkerResponse } from '../src/protocol.js';
import { handleRequest } from '../src/worker/handle.js';
import { SAMPLE_TEXTS } from '../src/worker/samples.js';
import { buildView } from '../src/worker/view.js';

const context = { samples: SAMPLE_TEXTS };

function fixtureText(name: string): string {
  return readFileSync(new URL(`../../../fixtures/reports/${name}.json`, import.meta.url), 'utf8');
}

function coreGoldenMarkdown(name: string): string {
  return readFileSync(new URL(`../../../packages/core/test/golden/${name}.md`, import.meta.url), 'utf8');
}

function fileOf(text: string, name = 'report.json', size = new TextEncoder().encode(text).byteLength): ReportFile {
  return { name, size, text: () => Promise.resolve(text) };
}

function analysis(response: WorkerResponse): Extract<WorkerResponse, { type: 'analysis' }> {
  if (response.type !== 'analysis') throw new Error(`expected an analysis, got ${JSON.stringify(response)}`);
  return response;
}

function failure(response: WorkerResponse): Extract<WorkerResponse, { type: 'error' }> {
  if (response.type !== 'error') throw new Error('expected an error response');
  return response;
}

describe('bundled samples', () => {
  const expected: Record<SampleName, 'PASS' | 'WARN' | 'FAIL'> = { healthy: 'PASS', flaky: 'FAIL', slow: 'WARN', empty: 'FAIL' };

  it('are the committed fixtures, byte for byte', () => {
    for (const name of SAMPLE_NAMES) expect(SAMPLE_TEXTS[name]).toBe(fixtureText(name));
  });

  it.each(SAMPLE_NAMES)('%s gets its documented verdict under the default policy', async (sample) => {
    const response = analysis(await handleRequest({ type: 'analyze-sample', requestId: 7, sample }, context));
    expect(response.requestId).toBe(7);
    expect(response.source).toEqual({ kind: 'sample', name: sample });
    expect(response.view.verdict).toBe(expected[sample]);
  });

  it.each(SAMPLE_NAMES)('%s renders the same PR Markdown as core and the CLI', async (sample) => {
    const response = analysis(await handleRequest({ type: 'analyze-sample', requestId: 1, sample }, context));
    expect(response.view.markdown).toBe(coreGoldenMarkdown(sample));
  });

  it('a picked file gives the same view as the bundled sample', async () => {
    const fromSample = analysis(await handleRequest({ type: 'analyze-sample', requestId: 1, sample: 'flaky' }, context));
    const fromFile = analysis(await handleRequest({ type: 'analyze-file', requestId: 2, file: fileOf(fixtureText('flaky'), 'flaky.json') }, context));
    expect(fromFile.view).toEqual(fromSample.view);
    expect(fromFile.source).toEqual({ kind: 'file', name: 'flaky.json' });
  });
});

describe('inline errors', () => {
  it('rejects an oversized file from its size, before reading it', async () => {
    let read = false;
    const file: ReportFile = {
      name: 'huge.json',
      size: DEFAULT_POLICY.limits.maxReportBytes + 1,
      text: () => {
        read = true;
        return Promise.resolve('{}');
      },
    };
    const response = failure(await handleRequest({ type: 'analyze-file', requestId: 3, file }, context));
    expect(read).toBe(false);
    expect(response.requestId).toBe(3);
    expect(response.error).toEqual({
      kind: 'size',
      path: '$',
      message: `The report file is ${String(DEFAULT_POLICY.limits.maxReportBytes + 1)} bytes, above limits.maxReportBytes (${String(DEFAULT_POLICY.limits.maxReportBytes)} bytes).`,
    });
  });

  it('accepts a file exactly at the limit', async () => {
    const text = fixtureText('healthy');
    const file = fileOf(text, 'at-limit.json', DEFAULT_POLICY.limits.maxReportBytes);
    expect(analysis(await handleRequest({ type: 'analyze-file', requestId: 1, file }, context)).view.verdict).toBe('PASS');
  });

  it('shows a JSON syntax error with core message and path', async () => {
    const response = failure(await handleRequest({ type: 'analyze-file', requestId: 1, file: fileOf('{"suites": [') }, context));
    expect(response.error.kind).toBe('syntax');
    expect(response.error.path).toBe('$');
    expect(response.error.message).toMatch(/line 1/);
  });

  it('shows a shape error with the exact JSON path', async () => {
    const report = JSON.parse(fixtureText('healthy')) as { stats: { duration: unknown } };
    report.stats.duration = 'long';
    const response = failure(await handleRequest({ type: 'analyze-file', requestId: 1, file: fileOf(JSON.stringify(report)) }, context));
    expect(response.error).toEqual({
      kind: 'shape',
      path: '$.stats.duration',
      message: 'Invalid report at $.stats.duration: expected a finite number, found a string.',
    });
  });

  it('turns an unexpected failure into an internal error instead of throwing', async () => {
    const file: ReportFile = { name: 'broken.json', size: 10, text: () => Promise.reject(new Error('read failed')) };
    const response = failure(await handleRequest({ type: 'analyze-file', requestId: 1, file }, context));
    expect(response.error).toEqual({ kind: 'internal', path: '$', message: 'Unexpected error while analyzing the report: read failed' });
  });
});

describe('view', () => {
  it('lists every test in canonical order with core-formatted numbers', () => {
    const view = buildView(analyzeReports({ reportText: fixtureText('flaky') }));
    expect(view.tests).toHaveLength(view.metrics.total);
    const keys = view.tests.map((row) => `${row.file}\u0000${row.title}`);
    expect(keys).toEqual([...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(view.metrics.p50Text).toBe('196 ms');
    expect(view.metrics.p95Text).toBe('388 ms');
    expect(view.metrics.percentilesAvailable).toBe(true);
    expect(view.metrics.retriedShareText).toBe('8.7%');
  });

  it('explains failed, flaky, and unreasoned skipped tests', () => {
    const view = buildView(analyzeReports({ reportText: fixtureText('flaky') }));
    const failed = view.tests.filter((row) => row.status === 'failed');
    const flaky = view.tests.filter((row) => row.flakyInRun);
    const unreasoned = view.tests.filter((row) => row.skippedWithoutReason);
    expect(failed).toHaveLength(view.metrics.failed);
    expect(flaky).toHaveLength(view.metrics.flaky);
    expect(unreasoned).toHaveLength(view.metrics.skippedWithoutReason);
    for (const row of failed) expect(row.detail).not.toBe('OK');
    for (const row of flaky) expect(row.detail).toMatch(/^Passed on retry/);
    for (const row of unreasoned) {
      expect(row.detail).toBe('Skipped without a reason');
      expect(row.latencyMs).toBeNull();
      expect(row.latencyText).toBe('—');
    }
  });

  it('marks slow outliers and keeps the rule offenders as labels', () => {
    const view = buildView(analyzeReports({ reportText: fixtureText('slow') }));
    expect(view.tests.filter((row) => row.detail.startsWith('Slow outlier'))).toHaveLength(2);
    expect(view.rules.map((rule) => rule.id)).toEqual(['warnOn.p95DurationMs']);
    expect(view.metrics.p95Text).toBe('32.1 s');
    expect(view.workers.length).toBeGreaterThan(0);
  });

  it('has no worker timing and no percentiles for an empty run', () => {
    const view = buildView(analyzeReports({ reportText: fixtureText('empty') }));
    expect(view.workers).toEqual([]);
    expect(view.metrics.p95Text).toBe('n/a');
    expect(view.metrics.percentilesAvailable).toBe(false);
    expect(view.rules.map((rule) => rule.id)).toEqual(['failOn.emptyRun']);
  });

  it('is structured-cloneable, so it can cross the Worker boundary', () => {
    const view = buildView(analyzeReports({ reportText: fixtureText('flaky') }));
    expect(structuredClone(view)).toEqual(view);
  });
});
