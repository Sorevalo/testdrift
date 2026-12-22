// Builders for synthetic Playwright HTML reports (Playwright 1.65.1 layout):
// a ZIP archive written with node:zlib, base64 in the data block of a minimal
// shell. The writer reports where every header lies, so tests can corrupt one
// field at a time. Test code only: core itself never uses node:zlib.
import { crc32 as zlibCrc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import type { JsonRecord } from './helpers.js';

export const MARKER = '<template id="playwrightReportBase64">data:application/zip;base64,';
/** What Playwright writes before the data block, minus the viewer: the file starts with two newlines. */
export const SHELL_HEAD = '\n\n<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>Playwright Test Report</title></head><body></body></html>\n';

export interface ZipInput {
  readonly name: string;
  /** Uncompressed entry content. */
  readonly data: Uint8Array | string;
  /** Compressed bytes to store instead of deflateRawSync(data). */
  readonly compressed?: Uint8Array;
}

export interface ZipLayout {
  readonly bytes: Uint8Array;
  /** Offset of each local header. */
  readonly locals: readonly number[];
  /** Offset of each central header. */
  readonly centrals: readonly number[];
  readonly centralOffset: number;
  readonly eocd: number;
}

const CENTRAL_EXTRA = Uint8Array.of(0x55, 0x54, 0x05, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00);

export function bytesOf(data: Uint8Array | string): Uint8Array {
  return typeof data === 'string' ? new TextEncoder().encode(data) : data;
}

/** Writes an archive in the layout of Playwright 1.65.1 (method 8, flags 0x0800, contiguous, EOCD last). */
export function buildZip(inputs: readonly ZipInput[]): ZipLayout {
  const chunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  const locals: number[] = [];
  let offset = 0;
  for (const input of inputs) {
    const data = bytesOf(input.data);
    const name = new TextEncoder().encode(input.name);
    const compressed = input.compressed ?? new Uint8Array(deflateRawSync(data));
    const crc = zlibCrc32(data) >>> 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 8, true);
    local.setUint16(12, 0x0021, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, compressed.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 0x033f, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, 8, true);
    central.setUint16(14, 0x0021, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, compressed.length, true);
    central.setUint32(24, data.length, true);
    central.setUint16(28, name.length, true);
    central.setUint16(30, CENTRAL_EXTRA.length, true);
    central.setUint32(42, offset, true);
    locals.push(offset);
    chunks.push(new Uint8Array(local.buffer), name, compressed);
    centralChunks.push(new Uint8Array(central.buffer), name, CENTRAL_EXTRA);
    offset += 30 + name.length + compressed.length;
  }
  const centralOffset = offset;
  const centrals: number[] = [];
  for (let index = 0; index < centralChunks.length; index += 3) {
    centrals.push(offset);
    offset += (centralChunks[index]?.length ?? 0) + (centralChunks[index + 1]?.length ?? 0) + (centralChunks[index + 2]?.length ?? 0);
  }
  const eocdView = new DataView(new ArrayBuffer(22));
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, inputs.length, true);
  eocdView.setUint16(10, inputs.length, true);
  eocdView.setUint32(12, offset - centralOffset, true);
  eocdView.setUint32(16, centralOffset, true);
  const bytes = concat([...chunks, ...centralChunks, new Uint8Array(eocdView.buffer)]);
  return { bytes, locals, centrals, centralOffset, eocd: offset };
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

/** Wraps archive bytes in the data block of a minimal shell. */
export function shell(bytes: Uint8Array, head = SHELL_HEAD): string {
  return `${head}${MARKER}${Buffer.from(bytes).toString('base64')}</template>`;
}

/** A 20-character lowercase hex file id derived from a number. */
export function fileId(index: number): string {
  return index.toString(16).padStart(20, '0');
}

export interface HtmlResultInput {
  readonly status?: string;
  readonly duration?: number;
  readonly retry?: number;
  readonly workerIndex?: number;
  readonly annotations?: readonly JsonRecord[];
  readonly errors?: readonly JsonRecord[];
}

export interface HtmlTestInput {
  readonly testId?: string;
  readonly title?: string;
  readonly projectName?: string;
  readonly path?: readonly string[];
  readonly tags?: readonly string[];
  readonly outcome?: string;
  readonly annotations?: readonly JsonRecord[];
  readonly results?: readonly HtmlResultInput[];
}

let counter = 0;

/** One HTML test entry with every field Playwright 1.65.1 writes (steps and attachments empty). */
export function htmlTest(input: HtmlTestInput = {}): JsonRecord {
  counter += 1;
  const title = input.title ?? `html test ${String(counter)}`;
  return {
    testId: input.testId ?? `t-${String(counter)}`,
    title,
    projectName: input.projectName ?? 'chromium',
    location: { file: 'a.spec.ts', line: counter, column: 3 },
    duration: input.results?.at(-1)?.duration ?? 100,
    annotations: input.annotations ?? [],
    tags: input.tags ?? [],
    outcome: input.outcome ?? 'expected',
    path: input.path ?? [],
    ok: true,
    results: (input.results ?? [{}]).map((result) => ({
      duration: result.duration ?? 100,
      startTime: '1970-01-01T00:00:00.000Z',
      retry: result.retry ?? 0,
      steps: [],
      errors: result.errors ?? [],
      status: result.status ?? 'passed',
      annotations: result.annotations ?? [],
      attachments: [],
      workerIndex: result.workerIndex ?? 0,
    })),
  };
}

export interface HtmlFileInput {
  readonly fileName: string;
  readonly tests: readonly JsonRecord[];
  /** Defaults to a hex id from the file's position. */
  readonly fileId?: string;
}

export interface HtmlReportParts {
  readonly report: JsonRecord;
  readonly entries: readonly ZipInput[];
}

/** The report.json value and the spec-file entries (spec files first, report.json last, as Playwright writes them). */
export function htmlParts(files: readonly HtmlFileInput[], extra: JsonRecord = {}): HtmlReportParts {
  const ids = files.map((file, index) => file.fileId ?? fileId(index + 1));
  const report = {
    metadata: {},
    startTime: 0,
    duration: 1000,
    files: files.map((file, index) => ({ fileId: ids[index], fileName: file.fileName, tests: [], stats: {} })),
    projectNames: ['chromium'],
    stats: { total: 0, expected: 0, unexpected: 0, flaky: 0, skipped: 0, ok: true },
    errors: [],
    options: {},
    machines: [],
    ...extra,
  };
  const entries: ZipInput[] = files.map((file, index) => ({
    name: `${ids[index] ?? ''}.json`,
    data: JSON.stringify({ fileId: ids[index], fileName: file.fileName, tests: file.tests }),
  }));
  entries.push({ name: 'report.json', data: JSON.stringify(report) });
  return { report, entries };
}

/** A complete HTML report text. */
export function htmlReport(files: readonly HtmlFileInput[], extra: JsonRecord = {}): string {
  return shell(buildZip(htmlParts(files, extra).entries).bytes);
}

interface JsonSuite {
  readonly title: string;
  readonly file?: string;
  readonly specs?: readonly JsonRecord[];
  readonly suites?: readonly JsonSuite[];
}

/**
 * Turns a JSON report from helpers.ts into the HTML report of the same run,
 * the way Playwright's two reporters describe one run (tags gain `@`, empty
 * describe titles are dropped). Test code only: TestDrift has no converter.
 */
export function htmlFromJsonReport(json: JsonRecord): string {
  return shell(buildZip(htmlPartsFromJsonReport(json).entries).bytes);
}

/** The entries of {@link htmlFromJsonReport}, for tests that change them before zipping. */
export function htmlPartsFromJsonReport(json: JsonRecord): HtmlReportParts {
  const byFile = new Map<string, JsonRecord[]>();
  const walk = (suite: JsonSuite, titles: readonly string[], depth: number): void => {
    const path = depth === 0 ? titles : [...titles, suite.title];
    for (const spec of suite.specs ?? []) {
      const file = String(spec.file);
      const list = byFile.get(file) ?? [];
      for (const test of spec.tests as JsonRecord[]) {
        const results = (test.results as JsonRecord[]).map((result) => ({
          duration: result.duration,
          startTime: '1970-01-01T00:00:00.000Z',
          retry: result.retry,
          steps: [],
          errors: result.error === undefined ? [] : [result.error],
          status: result.status,
          annotations: result.annotations ?? [],
          attachments: [],
          workerIndex: result.workerIndex,
        }));
        list.push({
          testId: spec.id,
          title: spec.title,
          projectName: test.projectName,
          // A JSON report without a line still needs a place in the HTML report; 0 reads as unknown.
          location: { file, line: typeof spec.line === 'number' ? spec.line : 0, column: 1 },
          duration: results.at(-1)?.duration ?? 0,
          annotations: test.annotations ?? [],
          tags: (spec.tags as string[]).map((tag) => `@${tag}`),
          outcome: test.status,
          path: path.filter((title) => title.length > 0),
          ok: true,
          results,
        });
      }
      byFile.set(file, list);
    }
    for (const child of suite.suites ?? []) walk(child, path, depth + 1);
  };
  for (const suite of json.suites as JsonSuite[]) walk(suite, [], 0);
  const stats = json.stats as JsonRecord;
  return htmlParts(
    [...byFile].map(([fileName, tests]) => ({ fileName, tests })),
    { duration: stats.duration, stats: { total: 0, expected: stats.expected, unexpected: stats.unexpected, flaky: stats.flaky, skipped: stats.skipped, ok: true } },
  );
}

/** Patches little-endian integers in a copy of `bytes`. */
export function patch(bytes: Uint8Array, writes: readonly (readonly [offset: number, value: number, size: 1 | 2 | 4])[]): Uint8Array {
  const copy = bytes.slice();
  const view = new DataView(copy.buffer);
  for (const [offset, value, size] of writes) {
    if (size === 1) view.setUint8(offset, value);
    else if (size === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value >>> 0, true);
  }
  return copy;
}

/**
 * Decodes an HTML report's entries with Buffer and node:zlib (an independent
 * reader), in archive order, so tests can change and re-zip them.
 */
export function decodeEntries(text: string): ZipInput[] {
  const start = text.indexOf(MARKER) + MARKER.length;
  const zip = Buffer.from(text.slice(start, text.indexOf('</template>', start)), 'base64');
  const eocd = zip.length - 22;
  const entries: ZipInput[] = [];
  let central = zip.readUInt32LE(eocd + 16);
  for (let index = 0; index < zip.readUInt16LE(eocd + 10); index++) {
    const compressedSize = zip.readUInt32LE(central + 20);
    const nameLength = zip.readUInt16LE(central + 28);
    const local = zip.readUInt32LE(central + 42);
    const name = zip.toString('ascii', central + 46, central + 46 + nameLength);
    const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    entries.push({ name, data: inflateRawSync(zip.subarray(dataStart, dataStart + compressedSize)).toString('utf8') });
    central += 46 + nameLength + zip.readUInt16LE(central + 30) + zip.readUInt16LE(central + 32);
  }
  return entries;
}
