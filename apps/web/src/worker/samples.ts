// The bundled examples: sanitized real reports, imported as text at build
// time and never fetched (AGENTS.md §8). The Worker reads them with core
// exactly like a picked file.
import type { SampleName } from '../protocol.js';
import empty from '../../../../fixtures/reports/empty.json?raw';
import healthy from '../../../../fixtures/reports/healthy.json?raw';
import slow from '../../../../fixtures/reports/slow.json?raw';
import brokenBaseline from '../../../../fixtures/showcase/baseline.html?raw';
import brokenHistory from '../../../../fixtures/showcase/history.json?raw';
import broken from '../../../../fixtures/showcase/index.html?raw';

export interface Sample {
  /** Shown as the title of the report. */
  readonly name: string;
  readonly report: string;
  readonly baseline?: { readonly name: string; readonly report: string };
  readonly history?: string;
}

export const SAMPLES: Readonly<Record<SampleName, Sample>> = {
  broken: { name: 'Demo shop, nightly 9', report: broken, baseline: { name: 'nightly 1', report: brokenBaseline }, history: brokenHistory },
  healthy: { name: 'Demo shop, all passed', report: healthy },
  slow: { name: 'Demo shop, two slow pages', report: slow },
  empty: { name: 'Demo shop, nothing ran', report: empty },
};
