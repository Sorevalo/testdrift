// The bundled sample reports: sanitized real fixtures from fixtures/reports/,
// imported as text at build time and never fetched (AGENTS.md §8). The Worker
// parses them with core exactly like a picked file.
import type { SampleName } from '../protocol.js';
import empty from '../../../../fixtures/reports/empty.json?raw';
import flaky from '../../../../fixtures/reports/flaky.json?raw';
import healthy from '../../../../fixtures/reports/healthy.json?raw';
import slow from '../../../../fixtures/reports/slow.json?raw';

export const SAMPLE_TEXTS: Readonly<Record<SampleName, string>> = { healthy, flaky, slow, empty };
