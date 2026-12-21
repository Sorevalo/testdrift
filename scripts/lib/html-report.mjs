// @ts-check
/**
 * Reference tools for the Playwright HTML report container (Playwright
 * 1.65.1): a base64 ZIP archive in `<template id="playwrightReportBase64">`.
 * Used by the fixture scripts and tests only. Decoding uses Buffer and
 * node:zlib, not core's own decoder, so the scripts check core's reader
 * against an independent implementation.
 */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export const HTML_REPORT_MARKER = '<template id="playwrightReportBase64">data:application/zip;base64,';
const TEMPLATE_END = '</template>';

/** The minimal shell around the data block: no viewer, which is third-party code. */
export const HTML_SHELL_HEAD = '<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>Playwright Test Report</title></head><body></body></html>\n';

/** DOS date of 1980-01-01 (time 00:00:00), the fixed timestamp of every entry. */
const DOS_DATE = 0x0021;
const DOS_TIME = 0x0000;
/** Central extra field as yazl writes it: extended timestamp (0x5455), 5 bytes, mtime only. */
const CENTRAL_EXTRA = Buffer.from([0x55, 0x54, 0x05, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);

/**
 * @typedef {{ name: string, data: Buffer }} ZipFile
 */

/**
 * The base64 payload of an HTML report.
 * @param {string} text
 * @returns {Buffer}
 */
export function extractZip(text) {
  const start = text.indexOf(HTML_REPORT_MARKER);
  if (start === -1) throw new Error('No Playwright report data block found');
  if (text.indexOf(HTML_REPORT_MARKER, start + 1) !== -1) throw new Error('More than one data block');
  const payloadStart = start + HTML_REPORT_MARKER.length;
  const end = text.indexOf(TEMPLATE_END, payloadStart);
  if (end === -1) throw new Error('The data block has no end');
  return Buffer.from(text.slice(payloadStart, end), 'base64');
}

/**
 * Reads every entry through the central directory and inflates it.
 * @param {Buffer} zip
 * @returns {ZipFile[]} entries in central-directory order
 */
export function readZip(zip) {
  const eocd = zip.length - 22;
  if (zip.readUInt32LE(eocd) !== 0x06054b50) throw new Error('No end of central directory in the last 22 bytes');
  const total = zip.readUInt16LE(eocd + 10);
  let central = zip.readUInt32LE(eocd + 16);
  /** @type {ZipFile[]} */
  const files = [];
  for (let index = 0; index < total; index++) {
    if (zip.readUInt32LE(central) !== 0x02014b50) throw new Error(`Bad central header at ${String(central)}`);
    const method = zip.readUInt16LE(central + 10);
    const compressedSize = zip.readUInt32LE(central + 20);
    const nameLength = zip.readUInt16LE(central + 28);
    const extraLength = zip.readUInt16LE(central + 30);
    const commentLength = zip.readUInt16LE(central + 32);
    const local = zip.readUInt32LE(central + 42);
    const name = zip.toString('utf8', central + 46, central + 46 + nameLength);
    const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(dataStart, dataStart + compressedSize);
    files.push({ name, data: method === 8 ? inflateRawSync(raw) : Buffer.from(raw) });
    central += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

/**
 * Decodes an HTML report into its parsed JSON entries.
 * @param {string} text
 * @returns {Map<string, unknown>} entry name → parsed JSON, in archive order
 */
export function decodeHtmlReport(text) {
  return new Map(readZip(extractZip(text)).map((file) => [file.name, /** @type {unknown} */ (JSON.parse(file.data.toString('utf8')))]));
}

/**
 * Writes a ZIP archive in the layout Playwright 1.65.1 writes: entries in the
 * given order, deflate (method 8), flags 0x0800, no data descriptor, an empty
 * local extra field, a 9-byte central extra field, contiguous data, and the
 * end record as the last 22 bytes without a comment. Timestamps are fixed.
 * @param {readonly ZipFile[]} files
 * @returns {Buffer}
 */
export function writeZip(files) {
  /** @type {Buffer[]} */
  const parts = [];
  /** @type {Buffer[]} */
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'ascii');
    const compressed = deflateRawSync(file.data);
    const checksum = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x033f, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(CENTRAL_EXTRA.length, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0x81b40000, 38);
    central.writeUInt32LE(offset, 42);
    parts.push(local, name, compressed);
    centrals.push(central, name, CENTRAL_EXTRA);
    offset += local.length + name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralDirectory, eocd]);
}

/**
 * The minimal HTML shell around an archive: `<!DOCTYPE html>`, an empty page,
 * and the data block appended after `</html>`, as Playwright appends it.
 * @param {Buffer} zip
 * @returns {string}
 */
export function htmlShell(zip) {
  return `${HTML_SHELL_HEAD}${HTML_REPORT_MARKER}${zip.toString('base64')}${TEMPLATE_END}`;
}

/**
 * Builds an HTML report from its entries: the spec-file entries in the given
 * order, then `report.json` last, as Playwright writes them.
 * @param {unknown} report the `report.json` value
 * @param {readonly { fileId: string, value: unknown }[]} fileEntries
 * @returns {string}
 */
export function buildHtmlReport(report, fileEntries) {
  const files = fileEntries.map((entry) => ({ name: `${entry.fileId}.json`, data: Buffer.from(JSON.stringify(entry.value), 'utf8') }));
  files.push({ name: 'report.json', data: Buffer.from(JSON.stringify(report), 'utf8') });
  return htmlShell(writeZip(files));
}
