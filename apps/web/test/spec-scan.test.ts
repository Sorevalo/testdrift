// Spec Scan (Lite) in the Worker, and the sample specs the tab offers. The
// ESLint plugin's own test lints the same files (packages/eslint-plugin/test).
import { readFileSync } from 'node:fs';
import { MAX_SPEC_SCAN_CHARS, MAX_SPEC_SCAN_LINE_CHARS } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import type { WorkerResponse } from '../src/protocol.js';
import { SPEC_SAMPLES, SPEC_SAMPLE_NAMES, isSpecSampleName } from '../src/spec-samples.js';
import { handleRequest } from '../src/worker/handle.js';
import { SAMPLE_TEXTS } from '../src/worker/samples.js';

function scan(source: string): Promise<WorkerResponse> {
  return handleRequest({ type: 'scan-spec', requestId: 9, source }, { samples: SAMPLE_TEXTS });
}

async function findings(source: string): Promise<string[]> {
  const response = await scan(source);
  if (response.type !== 'spec-scan') throw new Error(`expected a spec scan, got ${JSON.stringify(response)}`);
  expect(response.requestId).toBe(9);
  expect(response.result.heuristic).toBe(true);
  return response.result.findings.map((finding) => `${String(finding.line)} ${finding.rule}`);
}

describe('sample specs', () => {
  it('are the committed files in fixtures/specs, byte for byte', () => {
    for (const name of SPEC_SAMPLE_NAMES) {
      expect(SPEC_SAMPLES[name]).toBe(readFileSync(new URL(`../../../fixtures/specs/${name}.spec.ts`, import.meta.url), 'utf8'));
    }
    expect(isSpecSampleName('clean')).toBe(true);
    expect(isSpecSampleName('toString')).toBe(false);
  });

  it('contain no token that the dist scan of the bundle forbids', () => {
    for (const name of SPEC_SAMPLE_NAMES) expect(SPEC_SAMPLES[name].toLowerCase()).not.toMatch(/fetch|eval|innerhtml/);
  });

  it('the problematic spec shows one finding per leak', async () => {
    expect(await findings(SPEC_SAMPLES.problematic)).toEqual([
      '3 testdrift/no-module-state',
      '5 testdrift/serial-needs-reason',
      '8 playwright/no-wait-for-timeout',
      '9 testdrift/no-sleep-bypass',
      '11 testdrift/no-trivial-assertions',
      '15 playwright/require-annotation-reason',
      '17 playwright/no-networkidle',
    ]);
  });

  it('the clean spec shows none', async () => {
    expect(await findings(SPEC_SAMPLES.clean)).toEqual([]);
  });
});

describe('scan-spec requests', () => {
  it('always label the result as heuristic and name the ESLint plugin as authoritative', async () => {
    const response = await scan('');
    if (response.type !== 'spec-scan') throw new Error('expected a spec scan');
    expect(response.result.notices[0]).toMatch(/^Heuristic preview: .*the ESLint plugin is authoritative\.$/);
  });

  it('skip overlong lines with a notice', async () => {
    const response = await scan(`await page.waitForTimeout(1);\n${'x'.repeat(MAX_SPEC_SCAN_LINE_CHARS + 1)}`);
    if (response.type !== 'spec-scan') throw new Error('expected a spec scan');
    expect(response.result.findings.map((finding) => finding.line)).toEqual([1]);
    expect(response.result.notices[1]).toMatch(/^Skipped 1 line\(s\) longer than/);
  });

  it('reject input above the size limit inline', async () => {
    const response = await scan('x'.repeat(MAX_SPEC_SCAN_CHARS + 1));
    if (response.type !== 'error') throw new Error('expected an error');
    expect(response.error).toEqual({ kind: 'size', path: '$', message: 'The spec file is larger than the Spec Scan limit of 512 KB.', entry: null });
  });
});
