// Raw DEFLATE decoding (PLAN §4.5): differential tests against node:zlib, edge
// cases, and hand-built malformed streams for every RFC 1951 rule.
import { constants, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Fail } from '../src/container.js';
import { inflateRaw } from '../src/inflate.js';
import { seededRandom } from './helpers.js';

class InflateFailure extends Error {}

const fail: Fail = (detail) => {
  throw new InflateFailure(detail);
};

function inflate(input: Uint8Array, size: number): Uint8Array {
  return inflateRaw(input, size, fail);
}

function inflateError(input: Uint8Array, size: number): string {
  try {
    inflate(input, size);
  } catch (error) {
    if (error instanceof InflateFailure) return error.message;
    throw error;
  }
  throw new Error('expected inflateRaw to fail');
}

/** Writes bits least significant first, as DEFLATE packs them. */
class BitWriter {
  readonly #bytes: number[] = [];
  #current = 0;
  #count = 0;

  bits(value: number, count: number): this {
    for (let bit = 0; bit < count; bit++) {
      this.#current |= ((value >>> bit) & 1) << this.#count;
      this.#count++;
      if (this.#count === 8) this.#flush();
    }
    return this;
  }

  /** A Huffman code, most significant bit first. */
  code(code: number, length: number): this {
    for (let bit = length - 1; bit >= 0; bit--) this.bits((code >>> bit) & 1, 1);
    return this;
  }

  align(): this {
    if (this.#count > 0) this.#flush();
    return this;
  }

  byte(value: number): this {
    this.#bytes.push(value & 0xff);
    return this;
  }

  #flush(): void {
    this.#bytes.push(this.#current);
    this.#current = 0;
    this.#count = 0;
  }

  done(): Uint8Array {
    this.align();
    return Uint8Array.from(this.#bytes);
  }
}

/** Canonical codes for code lengths (RFC 1951 §3.2.2). */
function canonicalCodes(lengths: readonly number[]): number[] {
  const count = new Array<number>(16).fill(0);
  for (const length of lengths) if (length > 0) count[length] = (count[length] ?? 0) + 1;
  const next = new Array<number>(16).fill(0);
  let code = 0;
  for (let bits = 1; bits < 16; bits++) {
    code = (code + (count[bits - 1] ?? 0)) << 1;
    next[bits] = code;
  }
  return lengths.map((length) => {
    if (length === 0) return -1;
    const value = next[length] ?? 0;
    next[length] = value + 1;
    return value;
  });
}

const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
/** A complete code length code: symbols 0..12 get 4 bits, 13..18 get 5 bits. */
const COMPLETE_CODE_LENGTH_LENGTHS = Array.from({ length: 19 }, (_, symbol) => (symbol <= 12 ? 4 : 5));

/** A code length symbol: a length 0..15, or a repeat (16, 17, 18) with its repeat count. */
type LengthSymbol = number | readonly [symbol: 16 | 17 | 18, repeat: number];

/** Run-length encodes code lengths with 17/18 for zero runs. */
function encodeLengths(lengths: readonly number[]): LengthSymbol[] {
  const symbols: LengthSymbol[] = [];
  for (let index = 0; index < lengths.length; ) {
    const value = lengths[index] ?? 0;
    let run = 1;
    while (index + run < lengths.length && lengths[index + run] === value) run++;
    if (value === 0 && run >= 3) {
      const repeat = Math.min(run, 138);
      symbols.push(repeat >= 11 ? [18, repeat] : [17, repeat]);
      index += repeat;
    } else {
      symbols.push(value);
      index++;
    }
  }
  return symbols;
}

/** A literal byte, the end of the block, or a match. */
type DataSymbol = number | 'end' | { readonly length: number; readonly distance: number };

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

function lengthSymbol(length: number): { symbol: number; extra: number; bits: number } {
  let index = LENGTH_BASE.length - 1;
  while ((LENGTH_BASE[index] ?? 0) > length) index--;
  return { symbol: 257 + index, extra: length - (LENGTH_BASE[index] ?? 0), bits: LENGTH_EXTRA[index] ?? 0 };
}

function distSymbol(distance: number): { symbol: number; extra: number; bits: number } {
  let index = DIST_BASE.length - 1;
  while ((DIST_BASE[index] ?? 0) > distance) index--;
  return { symbol: index, extra: distance - (DIST_BASE[index] ?? 0), bits: DIST_EXTRA[index] ?? 0 };
}

function writeData(writer: BitWriter, data: readonly DataSymbol[], litLen: (symbol: number) => void, dist: (symbol: number) => void): void {
  for (const item of data) {
    if (item === 'end') {
      litLen(256);
    } else if (typeof item === 'number') {
      litLen(item);
    } else {
      const length = lengthSymbol(item.length);
      litLen(length.symbol);
      writer.bits(length.extra, length.bits);
      const distance = distSymbol(item.distance);
      dist(distance.symbol);
      writer.bits(distance.extra, distance.bits);
    }
  }
}

interface DynamicBlock {
  readonly final?: boolean;
  /** Code lengths of the literal/length code (HLIT = its length unless `hlitField` is set). */
  readonly litLen: readonly number[];
  readonly dist: readonly number[];
  /** The code length symbols to send; defaults to encodeLengths(litLen + dist). */
  readonly sequence?: readonly LengthSymbol[];
  readonly codeLengthLengths?: readonly number[];
  readonly hlitField?: number;
  readonly hdistField?: number;
  readonly data: readonly DataSymbol[];
}

function dynamicBlock(writer: BitWriter, block: DynamicBlock): BitWriter {
  const codeLengthLengths = block.codeLengthLengths ?? COMPLETE_CODE_LENGTH_LENGTHS;
  writer.bits(block.final === false ? 0 : 1, 1).bits(2, 2);
  writer.bits(block.hlitField ?? block.litLen.length - 257, 5);
  writer.bits(block.hdistField ?? block.dist.length - 1, 5);
  writer.bits(19 - 4, 4);
  for (const symbol of CODE_LENGTH_ORDER) writer.bits(codeLengthLengths[symbol] ?? 0, 3);
  const codeLengthCodes = canonicalCodes(codeLengthLengths);
  const sendLengthSymbol = (symbol: number): void => {
    writer.code(codeLengthCodes[symbol] ?? 0, codeLengthLengths[symbol] ?? 0);
  };
  for (const item of block.sequence ?? encodeLengths([...block.litLen, ...block.dist])) {
    if (typeof item === 'number') {
      sendLengthSymbol(item);
      continue;
    }
    const [symbol, repeat] = item;
    sendLengthSymbol(symbol);
    if (symbol === 16) writer.bits(repeat - 3, 2);
    else if (symbol === 17) writer.bits(repeat - 3, 3);
    else writer.bits(repeat - 11, 7);
  }
  const litLenCodes = canonicalCodes(block.litLen);
  const distCodes = canonicalCodes(block.dist);
  writeData(
    writer,
    block.data,
    (symbol) => writer.code(litLenCodes[symbol] ?? 0, block.litLen[symbol] ?? 0),
    (symbol) => writer.code(distCodes[symbol] ?? 0, block.dist[symbol] ?? 0),
  );
  return writer;
}

/** Fixed Huffman codes (RFC 1951 §3.2.6). */
function fixedBlock(writer: BitWriter, data: readonly DataSymbol[], final = true): BitWriter {
  writer.bits(final ? 1 : 0, 1).bits(1, 2);
  const litLen = (symbol: number): void => {
    if (symbol < 144) writer.code(0x30 + symbol, 8);
    else if (symbol < 256) writer.code(0x190 + symbol - 144, 9);
    else if (symbol < 280) writer.code(symbol - 256, 7);
    else writer.code(0xc0 + symbol - 280, 8);
  };
  writeData(writer, data, litLen, (symbol) => writer.code(symbol, 5));
  return writer;
}

function storedBlock(writer: BitWriter, data: Uint8Array, final = true, check?: number): BitWriter {
  writer.bits(final ? 1 : 0, 1).bits(0, 2).align();
  const length = data.length;
  const nlen = check ?? ~length & 0xffff;
  writer.byte(length).byte(length >>> 8).byte(nlen).byte(nlen >>> 8);
  for (const byte of data) writer.byte(byte);
  return writer;
}

/** Code lengths with the given lengths at the given symbols and 0 elsewhere. */
function lengthsOf(size: number, entries: Record<number, number>): number[] {
  return Array.from({ length: size }, (_, symbol) => entries[symbol] ?? 0);
}

const ascii = (text: string): number[] => Array.from(text, (character) => character.charCodeAt(0));
const text = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

describe('inflateRaw against zlib', () => {
  const random = seededRandom(1951);
  const randomBytes = (length: number): Uint8Array => Uint8Array.from({ length }, () => Math.floor(random() * 256));
  const words = ['test', 'passed', 'failed', 'chromium', 'checkout', '{"title":', '"duration":', ' › ', '\n'];
  const textLike = (length: number): Uint8Array => {
    let value = '';
    while (value.length < length) value += words[Math.floor(random() * words.length)] ?? '';
    return new TextEncoder().encode(value.slice(0, length));
  };
  const inputs: [string, Uint8Array][] = [
    ['empty input', new Uint8Array(0)],
    ['one byte', Uint8Array.of(42)],
    ['literal-only data with no repeats', Uint8Array.from({ length: 256 }, (_, index) => index)],
    ['incompressible random data', randomBytes(70_000)],
    ['text-like data with repeats', textLike(50_000)],
    ['a long run (258-byte matches)', new Uint8Array(100_000).fill(97)],
    ['short repeated pattern', new TextEncoder().encode('ab'.repeat(5000))],
  ];
  const strategies: [string, number][] = [
    ['default', constants.Z_DEFAULT_STRATEGY],
    ['filtered', constants.Z_FILTERED],
    ['Huffman only', constants.Z_HUFFMAN_ONLY],
    ['RLE', constants.Z_RLE],
    ['fixed', constants.Z_FIXED],
  ];

  it.each(inputs)('%s: every level and strategy round-trips', (_name, input) => {
    for (let level = 0; level <= 9; level++) {
      for (const [, strategy] of strategies) {
        const compressed = new Uint8Array(deflateRawSync(input, { level, strategy }));
        expect(inflate(compressed, input.length)).toEqual(input);
      }
    }
  });

  // zlib's encoder keeps a lookahead margin, so its farthest match is about 32 500 bytes back;
  // the exact 32 768-byte distance is covered by a hand-built stream below.
  it('round-trips a back-reference about 32 000 bytes long made by zlib', () => {
    const block = randomBytes(32_000);
    const input = concatBytes(block, block.subarray(0, 1000));
    const compressed = new Uint8Array(deflateRawSync(input, { level: 9 }));
    expect(compressed.length).toBeLessThan(input.length);
    expect(inflate(compressed, input.length)).toEqual(input);
  });

  it('ignores bytes after the final block, as zlib does', () => {
    const input = new TextEncoder().encode('hello hello hello');
    const compressed = concatBytes(new Uint8Array(deflateRawSync(input)), Uint8Array.of(1, 2, 3));
    expect(inflate(compressed, input.length)).toEqual(input);
  });
});

function concatBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const output = new Uint8Array(first.length + second.length);
  output.set(first);
  output.set(second, first.length);
  return output;
}

describe('inflateRaw edge cases', () => {
  it('reads stored blocks of 65 535 bytes and splits 65 536 bytes over two of them', () => {
    const max = new Uint8Array(65_535).fill(7);
    expect(inflate(storedBlock(new BitWriter(), max).done(), max.length)).toEqual(max);
    const two = new Uint8Array(65_536).fill(9);
    const stream = storedBlock(storedBlock(new BitWriter(), two.subarray(0, 65_535), false), two.subarray(65_535)).done();
    expect(inflate(stream, two.length)).toEqual(two);
  });

  it('reads a stored block that starts in the middle of a byte', () => {
    const stream = storedBlock(fixedBlock(new BitWriter(), [...ascii('ab'), 'end'], false), Uint8Array.from(ascii('cd'))).done();
    expect(text(inflate(stream, 4))).toBe('abcd');
  });

  it('copies from exactly 32 768 bytes back, with a 258-byte match', () => {
    const random = seededRandom(258);
    const literals = Array.from({ length: 32_768 }, () => Math.floor(random() * 256));
    const stream = fixedBlock(new BitWriter(), [...literals, { length: 258, distance: 32_768 }, 'end']).done();
    const output = inflate(stream, 32_768 + 258);
    expect(Array.from(output.subarray(32_768))).toEqual(literals.slice(0, 258));
  });

  it('copies an overlapping match byte by byte', () => {
    const stream = fixedBlock(new BitWriter(), [...ascii('ab'), { length: 10, distance: 2 }, 'end']).done();
    expect(text(inflate(stream, 12))).toBe('abababababab');
  });

  it('accepts a repeat code that crosses from the literal/length lengths into the distance lengths', () => {
    // Literal/length: 'a' 2 bits, end of block 2 bits, length 3 (257) 1 bit; distance: symbols 3 and 4, 1 bit each.
    const litLen = lengthsOf(286, { 97: 2, 256: 2, 257: 1 });
    const dist = lengthsOf(30, { 3: 1, 4: 1 });
    const sequence: LengthSymbol[] = [[18, 97], 2, [18, 138], [18, 20], 2, 1, [18, 31], 1, 1, [18, 25]];
    const stream = dynamicBlock(new BitWriter(), { litLen, dist, sequence, data: [...ascii('aaaa'), { length: 3, distance: 4 }, 'end'] }).done();
    expect(text(inflate(stream, 7))).toBe('aaaaaaa');
  });

  it('accepts a distance code with a single code of length 1', () => {
    const litLen = lengthsOf(258, { 97: 1, 256: 2, 257: 2 });
    const dist = lengthsOf(1, { 0: 1 });
    const stream = dynamicBlock(new BitWriter(), { litLen, dist, data: [97, { length: 3, distance: 1 }, 'end'] }).done();
    expect(text(inflate(stream, 4))).toBe('aaaa');
  });

  it('accepts an empty distance code in a block of literals only', () => {
    const litLen = lengthsOf(257, { 97: 1, 256: 1 });
    const dist = lengthsOf(1, {});
    const stream = dynamicBlock(new BitWriter(), { litLen, dist, data: [97, 97, 'end'] }).done();
    expect(text(inflate(stream, 2))).toBe('aa');
  });

  it('accepts a literal/length code with a single code of length 1 (an empty block)', () => {
    const stream = dynamicBlock(new BitWriter(), { litLen: lengthsOf(257, { 256: 1 }), dist: [0], data: ['end'] }).done();
    expect(inflate(stream, 0)).toEqual(new Uint8Array(0));
  });
});

describe('inflateRaw rejects malformed streams', () => {
  const end = (writer: BitWriter): Uint8Array => writer.done();

  it.each([
    ['an over-subscribed literal/length code', lengthsOf(257, { 97: 1, 98: 1, 256: 1 }), [0], 'invalid literal/length code'],
    ['an incomplete literal/length code', lengthsOf(257, { 97: 2, 256: 2 }), [0], 'invalid literal/length code'],
    ['a single literal/length code longer than 1 bit', lengthsOf(257, { 256: 2 }), [0], 'invalid literal/length code'],
    ['an over-subscribed distance code', lengthsOf(257, { 97: 1, 256: 1 }), [1, 1, 1], 'invalid distance code'],
    ['an incomplete distance code', lengthsOf(257, { 97: 1, 256: 1 }), [2, 2], 'invalid distance code'],
  ])('%s', (_name, litLen, dist, detail) => {
    expect(inflateError(end(dynamicBlock(new BitWriter(), { litLen, dist, data: [] })), 10)).toBe(detail);
  });

  it('rejects the unused half of a single-code literal/length code', () => {
    const writer = dynamicBlock(new BitWriter(), { litLen: lengthsOf(257, { 256: 1 }), dist: [0], data: [] });
    // Code 1 is not assigned: only 256 has a code (0).
    expect(inflateError(writer.bits(1, 1).bits(0xff, 8).bits(0xff, 8).done(), 10)).toBe('invalid Huffman code');
  });

  it('rejects a back-reference in a block with an empty distance code', () => {
    const litLen = lengthsOf(258, { 97: 1, 256: 2, 257: 2 });
    const stream = dynamicBlock(new BitWriter(), { litLen, dist: [0], data: [97, { length: 3, distance: 1 }, 'end'] }).done();
    expect(inflateError(stream, 10)).toBe('a back-reference in a block without distance codes');
  });

  it.each([
    ['an incomplete code length code', Array.from({ length: 19 }, (_, symbol) => (symbol <= 12 ? 4 : 0))],
    ['an over-subscribed code length code', Array.from({ length: 19 }, () => 4)],
    ['an empty code length code', new Array<number>(19).fill(0)],
  ])('rejects %s', (_name, codeLengthLengths) => {
    const writer = new BitWriter().bits(1, 1).bits(2, 2).bits(0, 5).bits(0, 5).bits(15, 4);
    for (const symbol of CODE_LENGTH_ORDER) writer.bits(codeLengthLengths[symbol] ?? 0, 3);
    expect(inflateError(writer.bits(0, 16).done(), 10)).toBe('invalid code length code');
  });

  it.each([287, 288])('rejects HLIT %s', (hlit) => {
    const stream = dynamicBlock(new BitWriter(), { litLen: lengthsOf(257, { 97: 1, 256: 1 }), dist: [0], hlitField: hlit - 257, data: [] }).done();
    expect(inflateError(stream, 10)).toBe(`too many length or literal symbols (${String(hlit)})`);
  });

  it.each([31, 32])('rejects HDIST %s', (hdist) => {
    const stream = dynamicBlock(new BitWriter(), { litLen: lengthsOf(257, { 97: 1, 256: 1 }), dist: [0], hdistField: hdist - 1, data: [] }).done();
    expect(inflateError(stream, 10)).toBe(`too many distance symbols (${String(hdist)})`);
  });

  it('rejects repeat code 16 as the first code length', () => {
    const stream = dynamicBlock(new BitWriter(), { litLen: lengthsOf(257, { 97: 1, 256: 1 }), dist: [0], sequence: [[16, 3]], data: [] }).done();
    expect(inflateError(stream, 10)).toBe('a repeated code length with no previous length');
  });

  it('rejects a repeat past HLIT + HDIST', () => {
    const litLen = lengthsOf(257, { 97: 1, 256: 1 });
    const sequence: LengthSymbol[] = [[18, 97], 1, [18, 138], [18, 20], 1, [17, 3]];
    const stream = dynamicBlock(new BitWriter(), { litLen, dist: [0], sequence, data: [] }).done();
    expect(inflateError(stream, 10)).toBe('more code lengths than declared');
  });

  it('rejects a block without an end-of-block code', () => {
    const stream = dynamicBlock(new BitWriter(), { litLen: lengthsOf(257, { 97: 1, 98: 1 }), dist: [0], data: [] }).done();
    expect(inflateError(stream, 10)).toBe('no end-of-block code');
  });

  it.each([286, 287])('rejects literal/length symbol %s', (symbol) => {
    expect(inflateError(fixedBlock(new BitWriter(), [97, symbol]).done(), 10)).toBe(`invalid length symbol ${String(symbol)}`);
  });

  it.each([30, 31])('rejects distance symbol %s', (symbol) => {
    const writer = fixedBlock(new BitWriter(), [97, 97, 97]);
    writer.code(1, 7).code(symbol, 5).bits(0, 16);
    expect(inflateError(writer.done(), 10)).toBe('invalid Huffman code');
  });

  it('rejects a distance farther back than the output so far', () => {
    expect(inflateError(fixedBlock(new BitWriter(), [97, { length: 3, distance: 2 }, 'end']).done(), 10)).toBe('distance too far back');
  });

  it('rejects block type 11', () => {
    expect(inflateError(new BitWriter().bits(1, 1).bits(3, 2).done(), 10)).toBe('invalid block type');
  });

  it('rejects a stored block whose LEN is not the complement of NLEN', () => {
    expect(inflateError(storedBlock(new BitWriter(), Uint8Array.of(1, 2, 3), true, 0x1234).done(), 3)).toBe('stored block length check failed');
  });

  it('rejects a stored block longer than the input', () => {
    const stream = storedBlock(new BitWriter(), Uint8Array.of(1, 2, 3)).done();
    expect(inflateError(stream.subarray(0, stream.length - 1), 3)).toBe('unexpected end of data');
  });

  it('rejects a stream that ends before its final block', () => {
    const compressed = new Uint8Array(deflateRawSync(new TextEncoder().encode('a fairly long text to compress, a fairly long text')));
    for (const cut of [0, 1, compressed.length - 1]) {
      expect(inflateError(compressed.subarray(0, cut), 51)).toBe('unexpected end of data');
    }
    expect(inflateError(fixedBlock(new BitWriter(), [97], false).done(), 1)).toBe('unexpected end of data');
  });

  it('stops as soon as the output would exceed the declared size', () => {
    const input = new Uint8Array(1000).fill(1);
    for (const level of [0, 6]) {
      expect(inflateError(new Uint8Array(deflateRawSync(input, { level })), 999)).toBe('more data than declared');
    }
    expect(inflateError(fixedBlock(new BitWriter(), [97, 98, 'end']).done(), 1)).toBe('more data than declared');
  });

  it('rejects output shorter than the declared size', () => {
    expect(inflateError(fixedBlock(new BitWriter(), [97, 'end']).done(), 2)).toBe('1 bytes instead of the declared 2');
  });
});
