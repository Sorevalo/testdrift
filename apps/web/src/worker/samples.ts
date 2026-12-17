// The bundled sample reports: sanitized real fixtures from fixtures/reports/,
// imported as text at build time and never fetched (AGENTS.md §8). The Worker
// parses them with core exactly like a picked file.
import type { SampleName } from '../protocol.js';
import compareBaseline from '../../../../fixtures/reports/compare-baseline.json?raw';
import comparePr from '../../../../fixtures/reports/compare-pr.json?raw';
import empty from '../../../../fixtures/reports/empty.json?raw';
import flaky from '../../../../fixtures/reports/flaky.json?raw';
import healthy from '../../../../fixtures/reports/healthy.json?raw';
import slow from '../../../../fixtures/reports/slow.json?raw';

export const SAMPLE_TEXTS: Readonly<Record<SampleName, string>> = {
  healthy,
  flaky,
  slow,
  empty,
  'compare-baseline': compareBaseline,
  'compare-pr': comparePr,
};
