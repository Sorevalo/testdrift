// The bundled examples: sanitized real reports, imported at build time and
// never fetched (AGENTS.md §8). The Worker reads them with core exactly like a
// picked file, and their screenshots like those of a picked folder. So once
// the page has loaded, no example causes a request, and neither does a report
// of one's own.
import type { SampleName } from '../protocol.js';
import type { BundleFile } from './find.js';
import empty from '../../../../fixtures/reports/empty.json?raw';
import healthy from '../../../../fixtures/reports/healthy.json?raw';
import slow from '../../../../fixtures/reports/slow.json?raw';
import brokenBaseline from '../../../../fixtures/showcase/baseline.html?raw';
import brokenHistory from '../../../../fixtures/showcase/history.json?raw';
import broken from '../../../../fixtures/showcase/index.html?raw';

export interface Sample {
  /** Shown as the title of the report. It says that this is an example, and of what: the tests of a made-up shop (examples/demo). */
  readonly name: string;
  readonly report: string;
  readonly baseline?: { readonly name: string; readonly report: string };
  readonly history?: string;
  /** Screenshots, by the path that the report gives them. */
  readonly files?: readonly BundleFile[];
}

/**
 * Small WebP copies of the example's screenshots (scripts/gen-showcase.mjs).
 * The report calls them PNG files, but a browser goes by the content.
 */
const PICTURES = import.meta.glob('../../../../fixtures/showcase/small/*.webp', { eager: true, query: '?inline', import: 'default' });

/** @param address `data:image/webp;base64,…` */
function pictureFile(path: string, address: string): BundleFile {
  const base64 = address.slice(address.indexOf(',') + 1);
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.webp$/, '.png');
  return {
    path: `data/${name}`,
    size: Math.floor((base64.length * 3) / 4),
    read: () => Promise.resolve(new Blob([Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))])),
  };
}

export const SAMPLES: Readonly<Record<SampleName, Sample>> = {
  broken: {
    name: 'Example report: demo shop, nightly 9',
    report: broken,
    baseline: { name: 'nightly 1', report: brokenBaseline },
    history: brokenHistory,
    files: Object.entries(PICTURES).map(([path, address]) => pictureFile(path, address)),
  },
  healthy: { name: 'Example report: demo shop, all passed', report: healthy },
  slow: { name: 'Example report: demo shop, two slow pages', report: slow },
  empty: { name: 'Example report: demo shop, nothing ran', report: empty },
};
