// Writes ZIP files the way CI systems and other tools do, for the unit tests
// and the e2e tests.
import { crc32, deflateRawSync } from 'node:zlib';

export interface ZipEntryInput {
  readonly path: string;
  readonly content?: string | Uint8Array;
  readonly stored?: boolean;
  /** Sizes after the data, as writers that stream do (GitHub artifacts). */
  readonly streamed?: boolean;
  readonly flags?: number;
  readonly method?: number;
}

/** Writes a ZIP file. With `wide`, sizes and offsets are in the ZIP64 fields. */
export function zipOf(entries: readonly ZipEntryInput[], options: { readonly wide?: boolean; readonly comment?: string } = {}): Uint8Array<ArrayBuffer> {
  const wide = options.wide ?? false;
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const content = Buffer.from(entry.content ?? '');
    const stored = entry.stored ?? false;
    const data = stored ? content : deflateRawSync(content);
    const name = Buffer.from(entry.path, 'utf8');
    const flags = (entry.flags ?? 0x800) | (entry.streamed === true ? 0x8 : 0);
    const method = entry.method ?? (stored ? 0 : 8);
    const checksum = crc32(content);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(flags, 6);
    head.writeUInt16LE(method, 8);
    if (entry.streamed !== true) {
      head.writeUInt32LE(checksum, 14);
      head.writeUInt32LE(data.length, 18);
      head.writeUInt32LE(content.length, 22);
    }
    head.writeUInt16LE(name.length, 26);
    const after = Buffer.alloc(entry.streamed === true ? 16 : 0);
    if (entry.streamed === true) {
      after.writeUInt32LE(0x08074b50, 0);
      after.writeUInt32LE(checksum, 4);
      after.writeUInt32LE(data.length, 8);
      after.writeUInt32LE(content.length, 12);
    }
    const extra = Buffer.alloc(wide ? 28 : 0);
    if (wide) {
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(content.length), 4);
      extra.writeBigUInt64LE(BigInt(data.length), 12);
      extra.writeBigUInt64LE(BigInt(offset), 20);
    }
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(flags, 8);
    record.writeUInt16LE(method, 10);
    record.writeUInt32LE(checksum, 16);
    record.writeUInt32LE(wide ? 0xffffffff : data.length, 20);
    record.writeUInt32LE(wide ? 0xffffffff : content.length, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt16LE(extra.length, 30);
    record.writeUInt32LE(wide ? 0xffffffff : offset, 42);
    central.push(record, name, extra);
    local.push(head, name, data, after);
    offset += head.length + name.length + data.length + after.length;
  }
  const directory = Buffer.concat(central);
  const tail: Buffer[] = [];
  if (wide) {
    const end = Buffer.alloc(56);
    end.writeUInt32LE(0x06064b50, 0);
    end.writeBigUInt64LE(44n, 4);
    end.writeBigUInt64LE(BigInt(entries.length), 24);
    end.writeBigUInt64LE(BigInt(entries.length), 32);
    end.writeBigUInt64LE(BigInt(directory.length), 40);
    end.writeBigUInt64LE(BigInt(offset), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(offset + directory.length), 8);
    tail.push(end, locator);
  }
  const comment = Buffer.from(options.comment ?? '', 'utf8');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(wide ? 0xffff : entries.length, 8);
  end.writeUInt16LE(wide ? 0xffff : entries.length, 10);
  end.writeUInt32LE(wide ? 0xffffffff : directory.length, 12);
  end.writeUInt32LE(wide ? 0xffffffff : offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Uint8Array(Buffer.concat([...local, directory, ...tail, end, comment]));
}
