// A ZIP reader for exactly the archive layout that Playwright 1.65.1 writes
// into its HTML report (yazl, one deflated buffer per entry). Everything else
// is rejected, even valid ZIP features: stored entries, data descriptors,
// encryption, ZIP64, multi-disk archives, comments, gaps, and trailing bytes.
// Internal module: not exported from the package index.
import { containerError, containerFail } from './container.js';
import { crc32 } from './crc32.js';
import { ParseError } from './errors.js';
import { inflateRaw } from './inflate.js';
import { decodeUtf8Strict } from './utf8.js';

/** `report.json` plus at most 65 533 spec files; yazl switches to ZIP64 at 65 535 entries. */
export const MAX_HTML_REPORT_ENTRIES = 65_534;
/** The name of the archive's summary entry. */
export const REPORT_ENTRY = 'report.json';

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const CENTRAL_HEADER_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
/** General-purpose flags of every Playwright entry: bit 11 (UTF-8 names) only. */
const EXPECTED_FLAGS = 0x0800;
const METHOD_DEFLATE = 8;
const FILE_ID_LENGTH = 20;
const ENTRY_SUFFIX = '.json';

/** One archive entry, checked against its local header. */
export interface ZipEntry {
  readonly name: string;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  /** Offset of the compressed data in the archive. */
  readonly dataOffset: number;
}

function u16(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
}

function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16) | ((bytes[at + 3] ?? 0) << 24)) >>> 0;
}

function isLowerHex(code: number): boolean {
  return (code >= 0x30 && code <= 0x39) || (code >= 0x61 && code <= 0x66);
}

/** True for 20 lowercase hexadecimal characters, the `fileId` of a spec file. */
export function isFileId(text: string): boolean {
  if (text.length !== FILE_ID_LENGTH) return false;
  for (let index = 0; index < text.length; index++) if (!isLowerHex(text.charCodeAt(index))) return false;
  return true;
}

/** `report.json` or `<fileId>.json`; checked character by character. */
function isEntryName(name: string): boolean {
  if (name === REPORT_ENTRY) return true;
  return name.length === FILE_ID_LENGTH + ENTRY_SUFFIX.length && name.endsWith(ENTRY_SUFFIX) && isFileId(name.slice(0, FILE_ID_LENGTH));
}

/**
 * Reads and checks the central directory and every local header, and checks
 * the declared size budget, before anything is inflated.
 * @param maxBytes upper bound for the sum of the declared uncompressed sizes
 * @param subject what is being parsed, for messages ("report", "baseline report")
 */
export function readZipDirectory(bytes: Uint8Array, maxBytes: number, subject: string): ReadonlyMap<string, ZipEntry> {
  const fail = containerFail(subject);
  const corrupt = (at: number): never => fail(`corrupt archive at byte ${String(at)}`);
  const zip64 = (): never => fail('ZIP64 archives are not supported (more than 65 533 spec files?)');

  if (bytes.length < EOCD_SIZE) fail('not a ZIP archive');
  const eocd = bytes.length - EOCD_SIZE;
  // The end record must be exactly the last 22 bytes: no backwards search, so
  // a stray signature in the data or in trailing bytes is never taken for it.
  if (u32(bytes, eocd) !== EOCD_SIGNATURE) fail('not a ZIP archive');
  const disk = u16(bytes, eocd + 4);
  const centralDisk = u16(bytes, eocd + 6);
  const entriesOnDisk = u16(bytes, eocd + 8);
  const totalEntries = u16(bytes, eocd + 10);
  const centralSize = u32(bytes, eocd + 12);
  const centralOffset = u32(bytes, eocd + 16);
  if (
    [disk, centralDisk, entriesOnDisk, totalEntries].includes(0xffff) ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff ||
    (eocd >= ZIP64_LOCATOR_SIZE && u32(bytes, eocd - ZIP64_LOCATOR_SIZE) === ZIP64_LOCATOR_SIGNATURE)
  ) {
    zip64();
  }
  if (disk !== 0 || centralDisk !== 0 || entriesOnDisk !== totalEntries) fail('multi-disk archives are not supported');
  if (u16(bytes, eocd + 20) !== 0) fail('archive comments are not supported');
  if (totalEntries < 1 || totalEntries > MAX_HTML_REPORT_ENTRIES) {
    fail(`the archive has ${String(totalEntries)} entries; expected 1 to ${String(MAX_HTML_REPORT_ENTRIES)}`);
  }
  if (centralOffset + centralSize !== eocd) corrupt(eocd);

  const entries = new Map<string, ZipEntry>();
  let declared = 0;
  let central = centralOffset;
  // Entry data is contiguous: the first local header is at 0, each next one
  // starts where the previous entry's data ends, and the last data ends at the
  // central directory.
  let nextLocal = 0;
  for (let index = 0; index < totalEntries; index++) {
    if (central + CENTRAL_HEADER_SIZE > eocd || u32(bytes, central) !== CENTRAL_SIGNATURE) corrupt(central);
    const flags = u16(bytes, central + 8);
    const method = u16(bytes, central + 10);
    const checksum = u32(bytes, central + 16);
    const compressedSize = u32(bytes, central + 20);
    const uncompressedSize = u32(bytes, central + 24);
    const nameLength = u16(bytes, central + 28);
    const extraLength = u16(bytes, central + 30);
    const commentLength = u16(bytes, central + 32);
    const diskStart = u16(bytes, central + 34);
    const localOffset = u32(bytes, central + 42);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff || diskStart === 0xffff) zip64();
    if (diskStart !== 0) fail('multi-disk archives are not supported');
    const nameStart = central + CENTRAL_HEADER_SIZE;
    const next = nameStart + nameLength + extraLength + commentLength;
    if (next > eocd) corrupt(central);

    let name = '';
    for (let at = nameStart; at < nameStart + nameLength; at++) {
      const byte = bytes[at] ?? 0;
      if (byte >= 0x80) fail(`the entry name at byte ${String(nameStart)} is not ASCII`);
      name += String.fromCharCode(byte);
    }
    if (!isEntryName(name)) fail(`unexpected entry name ${JSON.stringify(name)}`);
    if (entries.has(name)) fail(`duplicate entry ${name}`);
    if (flags !== EXPECTED_FLAGS) {
      throw containerError(
        subject,
        `entry ${name} has unsupported flags 0x${flags.toString(16).padStart(4, '0')} (encryption and data descriptors are not supported)`,
        name,
      );
    }
    if (method !== METHOD_DEFLATE) {
      throw containerError(subject, `entry ${name} uses compression method ${String(method)}; only deflate (8) is supported`, name);
    }

    const local = localOffset;
    if (local !== nextLocal || local + LOCAL_HEADER_SIZE > centralOffset || u32(bytes, local) !== LOCAL_SIGNATURE) corrupt(local);
    if (
      u16(bytes, local + 6) !== flags ||
      u16(bytes, local + 8) !== method ||
      u32(bytes, local + 14) !== checksum ||
      u32(bytes, local + 18) !== compressedSize ||
      u32(bytes, local + 22) !== uncompressedSize ||
      u16(bytes, local + 26) !== nameLength
    ) {
      corrupt(local);
    }
    const localName = local + LOCAL_HEADER_SIZE;
    if (localName + nameLength > centralOffset) corrupt(local);
    for (let offset = 0; offset < nameLength; offset++) {
      if (bytes[localName + offset] !== bytes[nameStart + offset]) corrupt(local);
    }
    const dataOffset = localName + nameLength + u16(bytes, local + 28);
    const dataEnd = dataOffset + compressedSize;
    if (dataEnd > centralOffset) corrupt(local);

    entries.set(name, { name, crc32: checksum, compressedSize, uncompressedSize, dataOffset });
    declared += uncompressedSize;
    nextLocal = dataEnd;
    central = next;
  }
  if (central !== eocd) corrupt(central);
  if (nextLocal !== centralOffset) corrupt(nextLocal);
  if (declared > maxBytes) {
    throw new ParseError(`The ${subject} unpacks to ${String(declared)} bytes, above the limit of ${String(maxBytes)} bytes.`, {
      kind: 'size',
      path: '$',
    });
  }
  return entries;
}

/** Inflates one entry, checks its size and CRC-32, and decodes it as strict UTF-8. */
export function readZipEntry(bytes: Uint8Array, entry: ZipEntry, subject: string): string {
  const fail = containerFail(subject, entry.name);
  const data = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  const output = inflateRaw(data, entry.uncompressedSize, (detail) => fail(`entry ${entry.name} is corrupt (${detail})`));
  if (crc32(output) >>> 0 !== entry.crc32 >>> 0) fail(`entry ${entry.name} failed its checksum`);
  return decodeUtf8Strict(output, (detail) => fail(`entry ${entry.name} is not valid UTF-8 (${detail})`));
}
