// The Worker side of the web app: request handling, the size guards, errors,
// and the views built from core. Runs in Node; the same modules run in the
// browser Worker.
import { readFileSync } from 'node:fs';
import { DEFAULT_POLICY, MAX_POLICY_CHARS, POLICY_SCHEMA, analyzeReports, parsePolicy } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { SAMPLE_NAMES, type InputFile, type SampleName, type WorkerRequest, type WorkerResponse } from '../src/protocol.js';
import { buildCompareView } from '../src/worker/compare-view.js';
import { MAX_POLICY_BYTES, handleRequest, policyFileText } from '../src/worker/handle.js';
import { SAMPLE_TEXTS } from '../src/worker/samples.js';
import { buildView } from '../src/worker/view.js';

const context = { samples: SAMPLE_TEXTS };

function fixtureText(name: string): string {
  return readFileSync(new URL(`../../../fixtures/reports/${name}.json`, import.meta.url), 'utf8');
}

function coreGoldenMarkdown(name: string): string {
  return readFileSync(new URL(`../../../packages/core/test/golden/${name}.md`, import.meta.url), 'utf8');
}

function htmlPairText(name: string): string {
  return readFileSync(new URL(`../../../fixtures/reports-html/${name}`, import.meta.url), 'utf8');
}

function fileOf(text: string, name = 'report.json', size = new TextEncoder().encode(text).byteLength): InputFile {
  return { name, size, text: () => Promise.resolve(text) };
}

/** A file whose size is above a limit; reading it fails the test. */
function unreadableFile(name: string, size: number): InputFile {
  return {
    name,
    size,
    text: () => {
      throw new Error(`${name} must not be read`);
    },
  };
}

function handle(request: WorkerRequest): Promise<WorkerResponse> {
  return handleRequest(request, context);
}

function expectType<T extends WorkerResponse['type']>(response: WorkerResponse, type: T): Extract<WorkerResponse, { type: T }> {
  if (response.type !== type) throw new Error(`expected a ${type} response, got ${JSON.stringify(response)}`);
  return response as Extract<WorkerResponse, { type: T }>;
}

function analyzeSample(sample: SampleName, policyText: string | null = null): Promise<WorkerResponse> {
  return handle({ type: 'analyze', requestId: 1, report: { kind: 'sample', sample }, policyText });
}

function analyzeFile(file: InputFile, policyText: string | null = null): Promise<WorkerResponse> {
  return handle({ type: 'analyze', requestId: 1, report: { kind: 'file', file }, policyText });
}

describe('bundled samples', () => {
  const expected: Record<SampleName, 'PASS' | 'WARN' | 'FAIL'> = {
    healthy: 'PASS',
    flaky: 'FAIL',
    slow: 'WARN',
    empty: 'FAIL',
    'compare-baseline': 'PASS',
    'compare-pr': 'PASS',
  };

  it('are the committed fixtures, byte for byte', () => {
    for (const name of SAMPLE_NAMES) expect(SAMPLE_TEXTS[name]).toBe(fixtureText(name));
  });

  it.each(SAMPLE_NAMES)('%s gets its documented verdict under the default policy', async (sample) => {
    const response = expectType(await handle({ type: 'analyze', requestId: 7, report: { kind: 'sample', sample }, policyText: null }), 'analysis');
    expect(response.requestId).toBe(7);
    expect(response.source).toEqual({ kind: 'sample', name: sample });
    expect(response.view.verdict).toBe(expected[sample]);
  });

  it.each(SAMPLE_NAMES)('%s renders the same PR Markdown as core and the CLI', async (sample) => {
    expect(expectType(await analyzeSample(sample), 'analysis').view.markdown).toBe(coreGoldenMarkdown(sample));
  });

  it('a picked file gives the same view as the bundled sample', async () => {
    const fromSample = expectType(await analyzeSample('flaky'), 'analysis');
    const fromFile = expectType(await analyzeFile(fileOf(fixtureText('flaky'), 'flaky.json')), 'analysis');
    expect(fromFile.view).toEqual(fromSample.view);
    expect(fromFile.source).toEqual({ kind: 'file', name: 'flaky.json' });
  });
});

describe('policy in analyses', () => {
  const relaxed = JSON.stringify({
    version: 1,
    failOn: { failedTests: 1, skippedWithoutReason: 1 },
    warnOn: { flakyTests: 1, retriedShare: 0.5 },
  });

  it('judges with the editor policy exactly like core with the same policy file', async () => {
    const response = expectType(await analyzeSample('flaky', relaxed), 'analysis');
    expect(response.view.verdict).toBe('PASS');
    expect(response.view).toEqual(buildView(analyzeReports({ reportText: fixtureText('flaky'), policyText: relaxed })));
  });

  it('a JSON text of the default policy gives the same view as no policy', async () => {
    const withText = expectType(await analyzeSample('slow', JSON.stringify(DEFAULT_POLICY)), 'analysis');
    expect(withText.view).toEqual(expectType(await analyzeSample('slow'), 'analysis').view);
  });

  it('applies the policy size limit to a file before reading it', async () => {
    const policyText = JSON.stringify({ version: 1, limits: { maxReportBytes: 100 } });
    const response = expectType(await analyzeFile(unreadableFile('big.json', 101), policyText), 'error');
    expect(response.error).toEqual({ kind: 'size', path: '$', message: 'The report file is 101 bytes, above limits.maxReportBytes (100 bytes).', entry: null });
  });

  it('rejects an invalid policy with its JSON path', async () => {
    const response = expectType(await analyzeSample('healthy', '{"version":1,"warnOn":{"retriedShare":1.5}}'), 'error');
    expect(response.error).toEqual({
      kind: 'policy',
      path: '$.warnOn.retriedShare',
      message: 'Invalid policy at $.warnOn.retriedShare: expected a number from 0 to 1, found 1.5.',
      entry: null,
    });
  });
});

describe('inline errors', () => {
  it('rejects an oversized file from its size, before reading it', async () => {
    const size = DEFAULT_POLICY.limits.maxReportBytes + 1;
    const response = expectType(await handle({ type: 'analyze', requestId: 3, report: { kind: 'file', file: unreadableFile('huge.json', size) }, policyText: null }), 'error');
    expect(response.requestId).toBe(3);
    expect(response.error).toEqual({
      kind: 'size',
      path: '$',
      message: `The report file is ${String(size)} bytes, above limits.maxReportBytes (${String(DEFAULT_POLICY.limits.maxReportBytes)} bytes).`,
      entry: null,
    });
  });

  it('accepts a file exactly at the limit', async () => {
    const file = fileOf(fixtureText('healthy'), 'at-limit.json', DEFAULT_POLICY.limits.maxReportBytes);
    expect(expectType(await analyzeFile(file), 'analysis').view.verdict).toBe('PASS');
  });

  it('shows a JSON syntax error with core message and path', async () => {
    const response = expectType(await analyzeFile(fileOf('{"suites": [')), 'error');
    expect(response.error.kind).toBe('syntax');
    expect(response.error.path).toBe('$');
    expect(response.error.message).toMatch(/line 1/);
  });

  it('shows a shape error with the exact JSON path', async () => {
    const report = JSON.parse(fixtureText('healthy')) as { stats: { duration: unknown } };
    report.stats.duration = 'long';
    const response = expectType(await analyzeFile(fileOf(JSON.stringify(report))), 'error');
    expect(response.error).toEqual({
      kind: 'shape',
      path: '$.stats.duration',
      message: 'Invalid report at $.stats.duration: expected a finite number, found a string.',
      entry: null,
    });
  });

  it('turns an unexpected failure into an internal error instead of throwing', async () => {
    const file: InputFile = { name: 'broken.json', size: 10, text: () => Promise.reject(new Error('read failed')) };
    const response = expectType(await analyzeFile(file), 'error');
    expect(response.error).toEqual({ kind: 'internal', path: '$', message: 'Unexpected error: read failed', entry: null });
  });
});

describe('compare', () => {
  const samplePair = { baseline: { kind: 'sample', sample: 'compare-baseline' }, current: { kind: 'sample', sample: 'compare-pr' } } as const;

  it('the sample pair gets WARN for the P95 regression, with the same Markdown as core and the CLI', async () => {
    const response = expectType(await handle({ type: 'compare', requestId: 4, ...samplePair, policyText: null }), 'comparison');
    expect(response.requestId).toBe(4);
    expect(response.baseline).toEqual({ kind: 'sample', name: 'compare-baseline' });
    expect(response.current).toEqual({ kind: 'sample', name: 'compare-pr' });
    expect(response.view.verdict).toBe('WARN');
    expect(response.view.rules.map((rule) => rule.id)).toEqual(['compare.warnOn.p95Regression']);
    expect(response.view.markdown).toBe(coreGoldenMarkdown('compare-pair'));
  });

  it('summarizes the comparison with core numbers and formatting', async () => {
    const { view } = expectType(await handle({ type: 'compare', requestId: 1, ...samplePair, policyText: null }), 'comparison');
    expect(view.summary).toEqual({
      inBoth: 25,
      added: 0,
      removed: 0,
      newFailures: 0,
      newFlaky: 0,
      p95BaselineText: '287 ms',
      p95CurrentText: '2.6 s',
      p95DeltaText: '+2.3 s',
      p95DeltaPctText: '+804.5%',
      minSampleForPercentiles: 20,
    });
    expect(view.latencyThresholdText).toBe('1.0 s');
    expect(view.changes.map((row) => [row.kind, row.title, row.baselineText, row.currentText, row.deltaText])).toEqual([
      ['slower', 'account › lists the recent orders', 'PASSED · 160 ms', 'PASSED · 2.7 s', '+2.5 s'],
      ['slower', 'catalog › finds products by name', 'PASSED · 100 ms', 'PASSED · 2.6 s', '+2.5 s'],
    ]);
  });

  it('chosen files give the same view as the sample pair', async () => {
    const fromSamples = expectType(await handle({ type: 'compare', requestId: 1, ...samplePair, policyText: null }), 'comparison');
    const fromFiles = expectType(
      await handle({
        type: 'compare',
        requestId: 2,
        baseline: { kind: 'file', file: fileOf(fixtureText('compare-baseline'), 'main.json') },
        current: { kind: 'file', file: fileOf(fixtureText('compare-pr'), 'pr.json') },
        policyText: null,
      }),
      'comparison',
    );
    expect(fromFiles.view).toEqual(fromSamples.view);
    expect([fromFiles.baseline.name, fromFiles.current.name]).toEqual(['main.json', 'pr.json']);
  });

  it('applies the compare section of the policy', async () => {
    const policyText = JSON.stringify({ version: 1, compare: { warnOn: { p95RegressionPct: 1000 } } });
    const response = expectType(await handle({ type: 'compare', requestId: 1, ...samplePair, policyText }), 'comparison');
    expect(response.view.verdict).toBe('PASS');
    expect(response.view.markdown).toBe(
      analyzeReports({ reportText: fixtureText('compare-pr'), baselineText: fixtureText('compare-baseline'), policyText }).markdown,
    );
  });

  it('lists status changes, new failures, and removed tests', () => {
    const regressed = buildCompareView(analyzeReports({ reportText: fixtureText('flaky'), baselineText: fixtureText('healthy') }));
    expect(regressed.verdict).toBe('FAIL');
    expect(regressed.summary.newFailures).toBe(1);
    expect(regressed.summary.newFlaky).toBe(1);
    expect(regressed.summary.p95DeltaText).toBe('-115 ms');
    expect(regressed.summary.p95DeltaPctText).toBe('-22.9%');
    expect(regressed.changes.map((row) => [row.change, row.tone])).toEqual([
      ['passed → flaky', 'WARN'],
      ['passed → failed', 'FAIL'],
      ['passed → skipped', 'MUTED'],
    ]);
    expect(regressed.changes.find((row) => row.change === 'passed → skipped')?.deltaText).toBe('—');

    const fixed = buildCompareView(analyzeReports({ reportText: fixtureText('healthy'), baselineText: fixtureText('flaky') }));
    expect(fixed.changes.map((row) => [row.change, row.tone])).toEqual([
      ['flaky → passed', 'PASS'],
      ['failed → passed', 'PASS'],
      ['skipped → passed', 'PASS'],
    ]);

    const emptied = buildCompareView(analyzeReports({ reportText: fixtureText('empty'), baselineText: fixtureText('healthy') }));
    expect(emptied.summary.removed).toBe(25);
    expect(emptied.summary.p95DeltaText).toBe('n/a');
    expect(emptied.summary.p95DeltaPctText).toBeNull();
    expect(emptied.changes.every((row) => row.kind === 'removed' && row.currentText === '—')).toBe(true);
    expect(emptied.changes).toHaveLength(25);
  });

  it('names the baseline in its errors and guards its size', async () => {
    const broken = await handle({
      type: 'compare',
      requestId: 1,
      baseline: { kind: 'file', file: fileOf('{"suites": []}') },
      current: { kind: 'sample', sample: 'compare-pr' },
      policyText: null,
    });
    expect(expectType(broken, 'error').error.message).toMatch(/^Invalid baseline report at \$/);
    const huge = await handle({
      type: 'compare',
      requestId: 1,
      baseline: { kind: 'file', file: unreadableFile('main.json', DEFAULT_POLICY.limits.maxReportBytes + 1) },
      current: { kind: 'sample', sample: 'compare-pr' },
      policyText: null,
    });
    expect(expectType(huge, 'error').error.message).toMatch(/^The baseline report file is \d+ bytes, above limits\.maxReportBytes/);
  });

  it('views are structured-cloneable, so they can cross the Worker boundary', async () => {
    const { view } = expectType(await handle({ type: 'compare', requestId: 1, ...samplePair, policyText: null }), 'comparison');
    expect(structuredClone(view)).toEqual(view);
  });
});

describe('policy requests', () => {
  function policyRequest(input: Extract<WorkerRequest, { type: 'policy' }>['input']): Promise<WorkerResponse> {
    return handle({ type: 'policy', requestId: 5, input });
  }

  it('sends the built-in default and a valid version 1 file for it', async () => {
    const response = expectType(await policyRequest({ kind: 'default' }), 'policy');
    expect(response.requestId).toBe(5);
    expect(response.policy).toEqual(DEFAULT_POLICY);
    expect(response.fileText.endsWith('}\n')).toBe(true);
    const file = JSON.parse(response.fileText) as Record<string, unknown>;
    expect(Object.keys(file)).toEqual(['$schema', 'version', 'failOn', 'warnOn', 'compare', 'limits']);
    expect(file.$schema).toBe(POLICY_SCHEMA.$id);
    expect(parsePolicy(response.fileText)).toEqual(DEFAULT_POLICY);
  });

  it('completes a partial policy with the defaults', async () => {
    const response = expectType(await policyRequest({ kind: 'text', text: '{"version":1,"warnOn":{"flakyTests":3}}' }), 'policy');
    expect(response.policy).toEqual({ ...DEFAULT_POLICY, warnOn: { ...DEFAULT_POLICY.warnOn, flakyTests: 3 } });
    expect(parsePolicy(response.fileText)).toEqual(response.policy);
    expect(response.fileText).toBe(policyFileText(response.policy));
  });

  it('rejects an empty editor field with its JSON path', async () => {
    const text = JSON.stringify({ version: 1, failOn: { failedTests: null } });
    expect(expectType(await policyRequest({ kind: 'text', text }), 'error').error).toEqual({
      kind: 'policy',
      path: '$.failOn.failedTests',
      message: 'Invalid policy at $.failOn.failedTests: expected a number, found null.',
      entry: null,
    });
  });

  it('imports a policy file, and rejects unknown keys and bad JSON with their paths', async () => {
    const imported = expectType(await policyRequest({ kind: 'file', file: fileOf('{"version":1,"limits":{"minSampleForPercentiles":5}}', 'team.json') }), 'policy');
    expect(imported.policy.limits.minSampleForPercentiles).toBe(5);
    const unknown = expectType(await policyRequest({ kind: 'file', file: fileOf('{"version":1,"warnOn":{"slowTests":1}}') }), 'error');
    expect(unknown.error).toEqual({ kind: 'policy', path: '$.warnOn.slowTests', message: 'Invalid policy at $.warnOn.slowTests: unknown key.', entry: null });
    expect(expectType(await policyRequest({ kind: 'file', file: fileOf('{"version": 1,') }), 'error').error.kind).toBe('syntax');
  });

  it('guards the policy file size before reading it, like the CLI', async () => {
    expect(MAX_POLICY_BYTES).toBe(MAX_POLICY_CHARS * 3);
    const response = expectType(await policyRequest({ kind: 'file', file: unreadableFile('huge.json', MAX_POLICY_BYTES + 1) }), 'error');
    expect(response.error).toEqual({
      kind: 'size',
      path: '$',
      message: `The policy file is ${String(MAX_POLICY_BYTES + 1)} bytes, above the policy size limit (${String(MAX_POLICY_BYTES)} bytes).`,
      entry: null,
    });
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
    expect(view.workers?.length).toBeGreaterThan(0);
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

describe('HTML reports', () => {
  it('a dropped HTML report gives null worker views and the same Markdown as core and the CLI', async () => {
    const response = expectType(await analyzeFile(fileOf(htmlPairText('flaky.html'), 'flaky.html')), 'analysis');
    expect(response.source).toEqual({ kind: 'file', name: 'flaky.html' });
    expect(response.view.verdict).toBe('FAIL');
    expect(response.view.workers).toBeNull();
    expect(response.view.metrics.workerRestarts).toBeNull();
    expect(response.view.tests.every((row) => row.parallelIndex === null)).toBe(true);
    expect(response.view.tests.some((row) => row.workerIndex !== null && row.workerIndex >= 0)).toBe(true);
    expect(response.view.markdown).toBe(coreGoldenMarkdown('html/flaky'));
    expect(structuredClone(response.view)).toEqual(response.view);
  });

  it('differs from the view of its JSON twin only in the worker fields', async () => {
    const html = expectType(await analyzeFile(fileOf(htmlPairText('flaky.html'), 'flaky.html')), 'analysis').view;
    const json = expectType(await analyzeFile(fileOf(htmlPairText('flaky.json'), 'flaky.json')), 'analysis').view;
    expect(json.workers).not.toBeNull();
    expect(json.metrics.workerRestarts).toBe(2);
    const withoutWorkers = {
      ...json,
      workers: null,
      metrics: { ...json.metrics, workerRestarts: null },
      tests: json.tests.map((row) => ({ ...row, parallelIndex: null })),
      markdown: html.markdown,
    };
    expect(html).toEqual(withoutWorkers);
  });

  it('an HTML report error names its entry', async () => {
    const text = htmlPairText('flaky.html');
    const marker = '<template id="playwrightReportBase64">data:application/zip;base64,';
    const start = text.indexOf(marker) + marker.length;
    const end = text.indexOf('</template>', start);
    const zip = Buffer.from(text.slice(start, end), 'base64');
    // Change the first entry's CRC-32 in its local and its central header.
    const central = zip.readUInt32LE(zip.length - 22 + 16);
    const entry = zip.toString('ascii', central + 46, central + 46 + zip.readUInt16LE(central + 28));
    zip.writeUInt32LE((zip.readUInt32LE(14) ^ 1) >>> 0, 14);
    zip.writeUInt32LE((zip.readUInt32LE(central + 16) ^ 1) >>> 0, central + 16);
    const broken = `${text.slice(0, start)}${zip.toString('base64')}${text.slice(end)}`;
    const response = expectType(await analyzeFile(fileOf(broken, 'flaky.html')), 'error');
    expect(response.error).toEqual({ kind: 'container', path: '$', entry, message: `Invalid HTML report: entry ${entry} failed its checksum.` });
  });
});
