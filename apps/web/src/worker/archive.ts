// Reads the ZIP file that a CI system wraps around a report folder. Only the
// directory at the end of the file is read at first; an entry is unpacked when
// it is needed, so an artifact full of videos opens as fast as a small one.
// (The ZIP inside a Playwright HTML report is another matter: core reads it.)
import { InputProblem } from './problem.js';

const END_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_END_SIGNATURE = 0x06064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const END_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const ZIP64_END_SIZE = 56;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
/** An end record may be followed by a comment of up to 65 535 bytes. */
const MAX_TAIL = END_SIZE + 0xffff + ZIP64_LOCATOR_SIZE;
const MAX_DIRECTORY_BYTES = 64_000_000;
const ENCRYPTED = 0x1;
const STORED = 0;
const DEFLATED = 8;
const UNSET_16 = 0xffff;
const UNSET_32 = 0xffffffff;

export interface ArchiveEntry {
  /** With `/` between folders. */
  readonly path: string;
  readonly size: number;
  /** Unpacks the entry; never yields more than `size` bytes. */
  read(): Promise<Blob>;
}

function damaged(name: string): InputProblem {
  return new InputProblem(`${name} is not a complete ZIP file. Download it again.`);
}

async function viewOf(file: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

interface Directory {
  readonly entries: number;
  readonly offset: number;
  readonly size: number;
}

/** Finds the end record; files with more than 65 535 entries or 4 GB have a second, wider one. */
async function locateDirectory(file: Blob, name: string): Promise<Directory> {
  const tailStart = Math.max(0, file.size - MAX_TAIL);
  const tail = await viewOf(file, tailStart, file.size);
  let end = tail.byteLength - END_SIZE;
  while (end >= 0 && !(tail.getUint32(end, true) === END_SIGNATURE && end + END_SIZE + tail.getUint16(end + 20, true) === tail.byteLength)) end--;
  if (end < 0) throw damaged(name);
  const entries = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const offset = tail.getUint32(end + 16, true);
  if (entries !== UNSET_16 && size !== UNSET_32 && offset !== UNSET_32) return { entries, size, offset };

  const locator = end - ZIP64_LOCATOR_SIZE;
  if (locator < 0 || tail.getUint32(locator, true) !== ZIP64_LOCATOR_SIGNATURE) throw damaged(name);
  const wideAt = Number(tail.getBigUint64(locator + 8, true));
  const wide = await viewOf(file, wideAt, wideAt + ZIP64_END_SIZE);
  if (wide.byteLength < ZIP64_END_SIZE || wide.getUint32(0, true) !== ZIP64_END_SIGNATURE) throw damaged(name);
  return { entries: Number(wide.getBigUint64(32, true)), size: Number(wide.getBigUint64(40, true)), offset: Number(wide.getBigUint64(48, true)) };
}

/** Sizes and offset of an entry; values that do not fit 32 bits are in its ZIP64 extra field. */
function wideFields(view: DataView, extraStart: number, extraEnd: number, fields: readonly number[]): number[] {
  if (!fields.includes(UNSET_32)) return [...fields];
  for (let at = extraStart; at + 4 <= extraEnd; ) {
    const id = view.getUint16(at, true);
    const length = view.getUint16(at + 2, true);
    if (id === 0x0001) {
      let next = at + 4;
      return fields.map((field) => {
        if (field !== UNSET_32 || next + 8 > extraEnd) return field;
        next += 8;
        return Number(view.getBigUint64(next - 8, true));
      });
    }
    at += 4 + length;
  }
  return [...fields];
}

/** Unpacks deflated data, and stops as soon as it is larger than the directory said. */
async function inflate(data: Blob, size: number, name: string): Promise<Blob> {
  const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      total += next.value.byteLength;
      if (total > size) throw damaged(name);
      chunks.push(next.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error instanceof InputProblem ? error : damaged(name);
  }
  if (total !== size) throw damaged(name);
  return new Blob(chunks);
}

/** Lists the files of an archive. */
export async function readArchive(file: Blob, name: string): Promise<ArchiveEntry[]> {
  const directory = await locateDirectory(file, name);
  if (directory.size > MAX_DIRECTORY_BYTES || directory.offset + directory.size > file.size) throw damaged(name);
  const view = await viewOf(file, directory.offset, directory.offset + directory.size);
  const decoder = new TextDecoder();
  const entries: ArchiveEntry[] = [];
  let at = 0;
  for (let index = 0; index < directory.entries; index++) {
    if (at + CENTRAL_SIZE > view.byteLength || view.getUint32(at, true) !== CENTRAL_SIGNATURE) throw damaged(name);
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const nameStart = at + CENTRAL_SIZE;
    const extraStart = nameStart + nameLength;
    const next = extraStart + extraLength + commentLength;
    if (next > view.byteLength) throw damaged(name);
    const path = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + nameStart, nameLength)).replaceAll('\\', '/');
    const [size = 0, packedSize = 0, localAt = 0] = wideFields(view, extraStart, extraStart + extraLength, [view.getUint32(at + 24, true), view.getUint32(at + 20, true), view.getUint32(at + 42, true)]);
    at = next;
    if (path === '' || path.endsWith('/')) continue;
    if ((flags & ENCRYPTED) !== 0) throw new InputProblem(`${name} is protected with a password. Unpack it first, then open the folder.`);
    entries.push({
      path,
      size,
      read: async () => {
        if (method !== STORED && method !== DEFLATED) throw new InputProblem(`${name} uses an uncommon kind of compression. Unpack it first, then open the folder.`);
        const local = await viewOf(file, localAt, localAt + LOCAL_SIZE);
        if (local.byteLength < LOCAL_SIZE || local.getUint32(0, true) !== LOCAL_SIGNATURE) throw damaged(name);
        const start = localAt + LOCAL_SIZE + local.getUint16(26, true) + local.getUint16(28, true);
        const data = file.slice(start, start + packedSize);
        if (data.size !== packedSize) throw damaged(name);
        return method === STORED ? data : inflate(data, size, name);
      },
    });
  }
  return entries;
}
