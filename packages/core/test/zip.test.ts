// The strict ZIP reader (PLAN §4.4): every rule has at least one failing input
// built here, and the layout Playwright 1.65.1 writes is accepted.
import { crc32 as zlibCrc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32 } from '../src/crc32.js';
import { MAX_HTML_REPORT_ENTRIES, ParseError, parsePlaywrightHtmlReport, type PlaywrightRun } from '../src/index.js';
import { decodeUtf8Strict } from '../src/utf8.js';
import { seededRandom, thrown } from './helpers.js';
import { buildZip, bytesOf, concat, fileId, htmlParts, htmlTest, patch, shell, type ZipInput, type ZipLayout } from './html-helpers.js';

const VALID = htmlParts([{ fileName: 'a.spec.ts', tests: [htmlTest({ title: 'one' })] }]);
const ENTRY = `${fileId(1)}.json`;

function parseBytes(bytes: Uint8Array, maxReportBytes?: number): PlaywrightRun {
  return parsePlaywrightHtmlReport(shell(bytes), maxReportBytes === undefined ? {} : { maxReportBytes });
}

function failure(bytes: Uint8Array, maxReportBytes?: number): ParseError {
  const error = thrown(() => parseBytes(bytes, maxReportBytes));
  if (!(error instanceof ParseError)) throw new Error(`expected a ParseError, got ${String(error)}`);
  return error;
}

function containerFailure(bytes: Uint8Array, detail: string, entry?: string): void {
  const error = failure(bytes);
  expect(error.kind).toBe('container');
  expect(error.path).toBe('$');
  expect(error.entry).toBe(entry);
  expect(error.message).toBe(`Invalid HTML report: ${detail}.`);
}

/** Inserts bytes at `at` and moves every offset at or after it, so only the layout rule can fail. */
function insertBytes(layout: ZipLayout, at: number, extra: Uint8Array): Uint8Array {
  const shift = (offset: number): number => (offset >= at ? offset + extra.length : offset);
  const writes: [number, number, 4][] = layout.centrals.map((central, index) => [shift(central) + 42, shift(layout.locals[index] ?? 0), 4]);
  writes.push([shift(layout.eocd) + 16, shift(layout.centralOffset), 4]);
  return patch(concat([layout.bytes.subarray(0, at), extra, layout.bytes.subarray(at)]), writes);
}

/** Patches the same field in the central header (at `centralField`) and the local header (at `localField`) of entry `index`. */
function patchBoth(layout: ZipLayout, index: number, centralField: number, localField: number, value: number, size: 2 | 4): Uint8Array {
  return patch(layout.bytes, [
    [(layout.centrals[index] ?? 0) + centralField, value, size],
    [(layout.locals[index] ?? 0) + localField, value, size],
  ]);
}

describe('the accepted layout', () => {
  it('reads the layout Playwright writes: spec files first, report.json last, central extra fields', () => {
    const run = parseBytes(buildZip(VALID.entries).bytes);
    expect(run.format).toBe('html');
    expect(run.tests.map((test) => test.title)).toEqual(['one']);
  });

  it('reads a 1-entry archive (an empty run: report.json only)', () => {
    const empty = htmlParts([]);
    expect(empty.entries).toHaveLength(1);
    const run = parseBytes(buildZip(empty.entries).bytes);
    expect(run.tests).toEqual([]);
  });

  it('allows a well-formed entry that report.json does not reference, without inflating it', () => {
    const unreferenced: ZipInput = { name: `${fileId(99)}.json`, data: '{}', compressed: Uint8Array.of(0xff, 0xff) };
    const run = parseBytes(buildZip([unreferenced, ...VALID.entries]).bytes);
    expect(run.tests).toHaveLength(1);
  });

  it('ignores ZIP signatures inside entry data', () => {
    // Stored inside a deflate stream (level 0), so the signatures appear in the archive as they are.
    const data = 'PK\u0005\u0006 PK\u0001\u0002 PK\u0003\u0004';
    const stored = new Uint8Array(deflateRawSync(bytesOf(data), { level: 0 }));
    const layout = buildZip([{ name: `${fileId(99)}.json`, data, compressed: stored }, ...VALID.entries]);
    expect(Buffer.from(layout.bytes).includes(Buffer.from('PK\u0005\u0006'))).toBe(true);
    expect(parseBytes(layout.bytes).tests).toHaveLength(1);
  });

  it('accepts a CRC-32 with the top bit set (compared as unsigned)', () => {
    const candidates = Array.from({ length: 64 }, (_, index) => htmlParts([{ fileName: 'a.spec.ts', tests: [htmlTest({ testId: 'fixed', title: `title ${String(index)}` })] }]));
    const parts = candidates.find((candidate) => zlibCrc32(bytesOf(candidate.entries[0]?.data ?? '')) >= 0x80000000);
    expect(parts).toBeDefined();
    expect(parseBytes(buildZip(parts?.entries ?? []).bytes).tests).toHaveLength(1);
  });
});

describe('end of central directory', () => {
  const layout = buildZip(VALID.entries);

  it('must be exactly the last 22 bytes', () => {
    containerFailure(concat([layout.bytes, Uint8Array.of(0)]), 'not a ZIP archive');
  });

  it('is never searched for backwards, so a stray signature in trailing bytes is not taken for it', () => {
    containerFailure(concat([layout.bytes, bytesOf('PK\u0005\u0006'), new Uint8Array(10)]), 'not a ZIP archive');
  });

  it('rejects an archive comment', () => {
    containerFailure(patch(layout.bytes, [[layout.eocd + 20, 3, 2]]), 'archive comments are not supported');
    containerFailure(concat([patch(layout.bytes, [[layout.eocd + 20, 3, 2]]), bytesOf('abc')]), 'not a ZIP archive');
  });

  it('rejects input shorter than an end record', () => {
    containerFailure(Uint8Array.of(0x50, 0x4b, 0x05, 0x06), 'not a ZIP archive');
  });

  it.each([
    ['disk number', 4],
    ['central directory disk', 6],
    ['entries on this disk', 8],
  ])('rejects a multi-disk %s', (_name, field) => {
    containerFailure(patch(layout.bytes, [[layout.eocd + field, 1, 2]]), 'multi-disk archives are not supported');
  });
});

describe('ZIP64', () => {
  const layout = buildZip(VALID.entries);
  const zip64 = 'ZIP64 archives are not supported (more than 65 533 spec files?)';

  it('rejects an entry count of 0xFFFF (65 535 entries)', () => {
    containerFailure(patch(layout.bytes, [[layout.eocd + 8, 0xffff, 2], [layout.eocd + 10, 0xffff, 2]]), zip64);
  });

  it('rejects a size or offset of 0xFFFFFFFF', () => {
    containerFailure(patch(layout.bytes, [[layout.eocd + 12, 0xffffffff, 4]]), zip64);
    containerFailure(patch(layout.bytes, [[layout.eocd + 16, 0xffffffff, 4]]), zip64);
    containerFailure(patch(layout.bytes, [[(layout.centrals[0] ?? 0) + 24, 0xffffffff, 4]]), zip64);
    containerFailure(patch(layout.bytes, [[(layout.centrals[0] ?? 0) + 42, 0xffffffff, 4]]), zip64);
  });

  it('rejects a ZIP64 end locator right before the end record', () => {
    const locator = new Uint8Array(20);
    new DataView(locator.buffer).setUint32(0, 0x07064b50, true);
    const bytes = concat([layout.bytes.subarray(0, layout.eocd), locator, layout.bytes.subarray(layout.eocd)]);
    containerFailure(bytes, zip64);
  });
});

describe('entry count', () => {
  it('rejects an archive without entries', () => {
    containerFailure(buildZip([]).bytes, `the archive has 0 entries; expected 1 to ${String(MAX_HTML_REPORT_ENTRIES)}`);
  });

  it('allows at most 65 534 entries', () => {
    expect(MAX_HTML_REPORT_ENTRIES).toBe(65_534);
  });
});

describe('central directory', () => {
  const layout = buildZip(VALID.entries);

  it('must end exactly at the end record', () => {
    const size = layout.eocd - layout.centralOffset;
    containerFailure(patch(layout.bytes, [[layout.eocd + 12, size - 1, 4]]), `corrupt archive at byte ${String(layout.eocd)}`);
  });

  it('must be filled completely by the central headers', () => {
    // A comment length that runs past the end record.
    containerFailure(patch(layout.bytes, [[(layout.centrals[1] ?? 0) + 32, 1, 2]]), `corrupt archive at byte ${String(layout.centrals[1])}`);
  });

  it('rejects a central header with a wrong signature', () => {
    containerFailure(patch(layout.bytes, [[layout.centrals[1] ?? 0, 0x02014b51, 4]]), `corrupt archive at byte ${String(layout.centrals[1])}`);
  });

  it('rejects a disk number start other than 0', () => {
    containerFailure(patch(layout.bytes, [[(layout.centrals[0] ?? 0) + 34, 1, 2]]), 'multi-disk archives are not supported');
  });
});

describe('local headers', () => {
  const layout = buildZip(VALID.entries);
  const local = layout.locals[0] ?? 0;
  const corrupt = `corrupt archive at byte ${String(local)}`;

  it.each([
    ['flags', 6, 0x0808, 2],
    ['method', 8, 0, 2],
    ['CRC-32', 14, 0x12345678, 4],
    ['compressed size', 18, 7, 4],
    ['uncompressed size', 22, 7, 4],
    ['name length', 26, 10, 2],
  ] as const)('must match the central header: %s', (_name, field, value, size) => {
    containerFailure(patch(layout.bytes, [[local + field, value, size]]), corrupt);
  });

  it('must have the same name as the central header', () => {
    containerFailure(patch(layout.bytes, [[local + 30, 0x66, 1]]), corrupt);
  });

  it('must have a local header signature', () => {
    containerFailure(patch(layout.bytes, [[local, 0x04034b51, 4]]), corrupt);
  });
});

describe('layout', () => {
  const layout = buildZip(VALID.entries);

  it('rejects a gap between entries', () => {
    const second = layout.locals[1] ?? 0;
    containerFailure(insertBytes(layout, second, Uint8Array.of(0)), `corrupt archive at byte ${String(second + 1)}`);
  });

  it('rejects a gap before the central directory', () => {
    containerFailure(insertBytes(layout, layout.centralOffset, Uint8Array.of(0)), `corrupt archive at byte ${String(layout.centralOffset)}`);
  });

  it('rejects a first local header that is not at byte 0', () => {
    containerFailure(insertBytes(layout, 0, Uint8Array.of(0)), 'corrupt archive at byte 1');
  });

  it('rejects overlapping entries', () => {
    const second = layout.locals[1] ?? 0;
    containerFailure(patch(layout.bytes, [[(layout.centrals[1] ?? 0) + 42, second - 1, 4]]), `corrupt archive at byte ${String(second - 1)}`);
  });

  it('rejects central headers in descending local order', () => {
    const first = layout.bytes.subarray(layout.centrals[0], layout.centrals[1]);
    const second = layout.bytes.subarray(layout.centrals[1], layout.eocd);
    const swapped = concat([layout.bytes.subarray(0, layout.centralOffset), second, first, layout.bytes.subarray(layout.eocd)]);
    containerFailure(swapped, `corrupt archive at byte ${String(layout.locals[1])}`);
  });
});

describe('flags and method', () => {
  const layout = buildZip(VALID.entries);

  it.each([
    ['0809', 'bit 0, encrypted'],
    ['0808', 'bit 3, data descriptor'],
    ['0840', 'bit 6, strong encryption'],
    ['0000', 'no UTF-8 flag'],
  ])('rejects flags 0x%s (%s)', (hex) => {
    const flags = Number.parseInt(hex, 16);
    containerFailure(
      patchBoth(layout, 0, 8, 6, flags, 2),
      `entry ${ENTRY} has unsupported flags 0x${hex} (encryption and data descriptors are not supported)`,
      ENTRY,
    );
  });

  it.each([0, 12])('rejects compression method %s', (method) => {
    containerFailure(patchBoth(layout, 0, 10, 8, method, 2), `entry ${ENTRY} uses compression method ${String(method)}; only deflate (8) is supported`, ENTRY);
  });
});

describe('entry names', () => {
  it('rejects a non-ASCII byte', () => {
    const layout = buildZip(VALID.entries);
    const bytes = patch(layout.bytes, [
      [(layout.centrals[0] ?? 0) + 46, 0xe9, 1],
      [(layout.locals[0] ?? 0) + 30, 0xe9, 1],
    ]);
    containerFailure(bytes, `the entry name at byte ${String((layout.centrals[0] ?? 0) + 46)} is not ASCII`);
  });

  it.each([
    ['another name', 'notes.txt'],
    ['an uppercase file id', `${fileId(1).toUpperCase().replace(/^0/, 'A')}.json`],
    ['a path', `data/${fileId(1)}.json`],
    ['a control character', 'report\u0000.json'],
  ])('rejects %s', (_name, name) => {
    const entries = [{ name, data: '{}' }, ...VALID.entries];
    containerFailure(buildZip(entries).bytes, `unexpected entry name ${JSON.stringify(name)}`);
  });

  it('rejects a duplicate name', () => {
    containerFailure(buildZip([...VALID.entries, ...VALID.entries]).bytes, `duplicate entry ${ENTRY}`);
  });
});

describe('referenced entries', () => {
  it('requires report.json', () => {
    containerFailure(buildZip(VALID.entries.slice(0, 1)).bytes, 'the archive has no report.json', 'report.json');
  });

  function reportWith(files: unknown, entries: readonly ZipInput[] = VALID.entries.slice(0, 1)): Uint8Array {
    return buildZip([...entries, { name: 'report.json', data: JSON.stringify({ ...VALID.report, files }) }]).bytes;
  }

  function shapeFailure(bytes: Uint8Array, path: string, detail: string): void {
    const error = failure(bytes);
    expect(error).toMatchObject({ kind: 'shape', entry: 'report.json', path });
    expect(error.message).toBe(`Invalid report (HTML entry report.json) at ${path}: ${detail}.`);
  }

  it('rejects a duplicate fileId, so one entry cannot be read many times', () => {
    const file = { fileId: fileId(1), fileName: 'a.spec.ts', tests: [] };
    shapeFailure(reportWith([file, file]), '$.files[1].fileId', `duplicate file id ${fileId(1)}`);
  });

  it.each(['ABCDEF0123456789ABCD', 'abc', `${fileId(1)}0`, '../../../etc/passwd!'])('rejects the malformed fileId %j', (id) => {
    shapeFailure(reportWith([{ fileId: id, fileName: 'a.spec.ts' }]), '$.files[0].fileId', 'expected 20 lowercase hexadecimal characters');
  });

  it('rejects a reference to a missing entry', () => {
    shapeFailure(reportWith([{ fileId: fileId(7), fileName: 'a.spec.ts' }]), '$.files[0].fileId', `the archive has no entry ${fileId(7)}.json`);
  });

  it('rejects a fileName that differs from the entry', () => {
    shapeFailure(reportWith([{ fileId: fileId(1), fileName: 'b.spec.ts' }]), '$.files[0].fileName', `expected the fileName of entry ${ENTRY}, "a.spec.ts"`);
  });
});

describe('sizes and integrity', () => {
  it('checks the declared unpacked size against maxReportBytes before inflating', () => {
    const big = htmlParts([{ fileName: 'a.spec.ts', tests: [htmlTest({ title: ' '.repeat(200_000) })] }]);
    const bytes = buildZip(big.entries).bytes;
    expect(shell(bytes).length).toBeLessThan(50_000);
    const error = failure(bytes, 50_000);
    expect(error.kind).toBe('size');
    expect(error.message).toMatch(/^The report unpacks to \d+ bytes, above the limit of 50000 bytes\.$/);
  });

  it('rejects an entry that inflates to fewer bytes than declared', () => {
    const layout = buildZip(VALID.entries);
    const size = bytesOf(VALID.entries[0]?.data ?? '').length;
    containerFailure(patchBoth(layout, 0, 24, 22, size + 1, 4), `entry ${ENTRY} is corrupt (${String(size)} bytes instead of the declared ${String(size + 1)})`, ENTRY);
  });

  it('stops an entry that inflates to more bytes than declared', () => {
    const layout = buildZip(VALID.entries);
    const size = bytesOf(VALID.entries[0]?.data ?? '').length;
    containerFailure(patchBoth(layout, 0, 24, 22, size - 1, 4), `entry ${ENTRY} is corrupt (more data than declared)`, ENTRY);
  });

  it('rejects a CRC-32 mismatch, including one with the top bit set', () => {
    const layout = buildZip(VALID.entries);
    const actual = zlibCrc32(bytesOf(VALID.entries[0]?.data ?? '')) >>> 0;
    for (const wrong of [actual ^ 1, (actual ^ 0x80000000) >>> 0]) {
      containerFailure(patchBoth(layout, 0, 16, 14, wrong, 4), `entry ${ENTRY} failed its checksum`, ENTRY);
    }
  });

  it('rejects an entry that is not valid UTF-8', () => {
    const data = concat([bytesOf('{"a":"'), Uint8Array.of(0xc3, 0x28), bytesOf('"}')]);
    containerFailure(buildZip([...VALID.entries.slice(0, 1), { name: 'report.json', data }]).bytes, 'entry report.json is not valid UTF-8 (invalid UTF-8 at byte 7)', 'report.json');
  });
});

describe('crc32', () => {
  it('matches zlib on random buffers', () => {
    const random = seededRandom(32);
    for (let length = 0; length < 300; length += 7) {
      const bytes = Uint8Array.from({ length }, () => Math.floor(random() * 256));
      expect(crc32(bytes)).toBe(zlibCrc32(bytes) >>> 0);
    }
    expect(crc32(bytesOf('123456789'))).toBe(0xcbf43926);
  });
});

describe('decodeUtf8Strict', () => {
  const fail = (detail: string): never => {
    throw new ParseError(detail, { kind: 'container', path: '$' });
  };
  const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  function decodeOrNull(bytes: Uint8Array): string | null {
    try {
      return decodeUtf8Strict(bytes, fail);
    } catch (error) {
      if (error instanceof ParseError) return null;
      throw error;
    }
  }

  it('decodes ASCII, multi-byte characters, astral characters, and a byte order mark', () => {
    const text = '\uFEFFplain é ß € 中文 😀 \u{10FFFF}';
    expect(decodeUtf8Strict(bytesOf(text), fail)).toBe(text);
  });

  it('decodes text longer than one chunk, with a surrogate pair across the chunk boundary', () => {
    const text = `${'a'.repeat(8191)}😀${'b'.repeat(20_000)}`;
    expect(decodeUtf8Strict(bytesOf(text), fail)).toBe(text);
  });

  it.each([
    ['an overlong 2-byte form', [0xc0, 0x80]],
    ['an overlong 3-byte form', [0xe0, 0x80, 0x80]],
    ['an overlong 4-byte form', [0xf0, 0x80, 0x80, 0x80]],
    ['an encoded surrogate', [0xed, 0xa0, 0x80]],
    ['a code point above U+10FFFF', [0xf4, 0x90, 0x80, 0x80]],
    ['a lead byte above F4', [0xf5, 0x80, 0x80, 0x80]],
    ['a lone continuation byte', [0x80]],
    ['a truncated sequence', [0xe2, 0x82]],
    ['a missing continuation byte', [0xe2, 0x28, 0xa1]],
  ])('rejects %s', (_name, bytes) => {
    expect(decodeOrNull(Uint8Array.from(bytes))).toBeNull();
  });

  it('agrees with a fatal TextDecoder on random byte sequences', () => {
    const random = seededRandom(8);
    const interesting = [0x00, 0x41, 0x7f, 0x80, 0xbf, 0xc0, 0xc2, 0xdf, 0xe0, 0xed, 0xef, 0xf0, 0xf4, 0xf5, 0xff, 0xa0, 0x9f, 0x90, 0x8f];
    for (let index = 0; index < 3000; index++) {
      const bytes = Uint8Array.from({ length: 1 + Math.floor(random() * 6) }, () => interesting[Math.floor(random() * interesting.length)] ?? 0);
      let expected: string | null;
      try {
        expected = strict.decode(bytes);
      } catch {
        expected = null;
      }
      expect(decodeOrNull(bytes)).toBe(expected);
    }
  });
});
