// Raw DEFLATE decoding (RFC 1951) for the entries of Playwright's HTML report
// archive. Iterative, with a bounds check on every input read and a fixed
// output size: decoding stops as soon as the output would grow past the size
// the archive declares. Huffman codes are canonical and decoded with the
// count/symbol tables of zlib's reference decoder (puff), which also defines
// which incomplete codes are allowed.
// Internal module: not exported from the package index.
import type { Fail } from './container.js';

const MAX_BITS = 15;
const MAX_LIT_LEN_CODES = 286;
const MAX_DIST_CODES = 30;
const FIXED_LIT_LEN_CODES = 288;
const CODE_LENGTH_CODES = 19;
const END_OF_BLOCK = 256;

/** Order in which the code length code lengths are stored (RFC 1951 §3.2.7). */
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15] as const;
/** Base length and extra bits of length symbols 257..285. */
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258] as const;
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0] as const;
/** Base distance and extra bits of distance symbols 0..29. */
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
] as const;
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13] as const;

/** A canonical Huffman code: how many codes of each length, and the symbols ordered by code. */
interface Huffman {
  readonly count: Uint16Array;
  readonly symbol: Uint16Array;
  /** True when no symbol has a code; decoding with it always fails. */
  readonly empty: boolean;
}

/**
 * Builds a code from code lengths. Returns the code and the number of unused
 * codes: 0 for a complete (or empty) code, more for an incomplete one, and a
 * negative number for an over-subscribed one.
 */
function buildHuffman(lengths: Uint8Array): { readonly code: Huffman; readonly left: number } {
  const count = new Uint16Array(MAX_BITS + 1);
  const symbol = new Uint16Array(lengths.length);
  for (const length of lengths) count[length] = (count[length] ?? 0) + 1;
  if (count[0] === lengths.length) return { code: { count, symbol, empty: true }, left: 0 };
  let left = 1;
  for (let length = 1; length <= MAX_BITS; length++) {
    left = left * 2 - (count[length] ?? 0);
    if (left < 0) return { code: { count, symbol, empty: false }, left };
  }
  const offsets = new Uint16Array(MAX_BITS + 1);
  for (let length = 1; length < MAX_BITS; length++) offsets[length + 1] = (offsets[length] ?? 0) + (count[length] ?? 0);
  lengths.forEach((length, value) => {
    if (length === 0) return;
    const at = offsets[length] ?? 0;
    symbol[at] = value;
    offsets[length] = at + 1;
  });
  return { code: { count, symbol, empty: false }, left };
}

/**
 * RFC 1951 and zlib accept one kind of incomplete code: a single code of
 * length 1 (the unused half then fails to decode). Everything else must be
 * complete or empty.
 */
function isAcceptable(code: Huffman, left: number, symbols: number): boolean {
  if (left === 0) return true;
  return left > 0 && symbols === (code.count[0] ?? 0) + (code.count[1] ?? 0);
}

let fixedCodes: { readonly litLen: Huffman; readonly dist: Huffman } | undefined;

function getFixedCodes(): { readonly litLen: Huffman; readonly dist: Huffman } {
  if (fixedCodes === undefined) {
    const litLen = new Uint8Array(FIXED_LIT_LEN_CODES);
    litLen.fill(8, 0, 144);
    litLen.fill(9, 144, 256);
    litLen.fill(7, 256, 280);
    litLen.fill(8, 280, FIXED_LIT_LEN_CODES);
    // 30 distance codes of 5 bits: incomplete on purpose, so symbols 30 and 31 fail to decode.
    fixedCodes = { litLen: buildHuffman(litLen).code, dist: buildHuffman(new Uint8Array(MAX_DIST_CODES).fill(5)).code };
  }
  return fixedCodes;
}

class Inflater {
  #position = 0;
  #bitBuffer = 0;
  #bitCount = 0;
  #written = 0;

  constructor(
    private readonly input: Uint8Array,
    private readonly output: Uint8Array,
    private readonly fail: Fail,
  ) {}

  get written(): number {
    return this.#written;
  }

  /** Reads `need` bits (0..16), least significant first. */
  #bits(need: number): number {
    let value = this.#bitBuffer;
    while (this.#bitCount < need) {
      if (this.#position >= this.input.length) this.fail('unexpected end of data');
      value |= (this.input[this.#position++] ?? 0) << this.#bitCount;
      this.#bitCount += 8;
    }
    this.#bitBuffer = value >>> need;
    this.#bitCount -= need;
    return value & ((1 << need) - 1);
  }

  /** Decodes one symbol, reading the code bit by bit from the shortest length up. */
  #decode(huffman: Huffman): number {
    const { count, symbol } = huffman;
    let bitBuffer = this.#bitBuffer;
    let left = this.#bitCount;
    let code = 0;
    let first = 0;
    let index = 0;
    let length = 1;
    for (;;) {
      while (left > 0 && length <= MAX_BITS) {
        left--;
        code |= bitBuffer & 1;
        bitBuffer >>>= 1;
        const codes = count[length] ?? 0;
        if (code - codes < first) {
          this.#bitBuffer = bitBuffer;
          this.#bitCount = left;
          return symbol[index + (code - first)] ?? 0;
        }
        index += codes;
        first = (first + codes) << 1;
        code <<= 1;
        length++;
      }
      if (length > MAX_BITS) return this.fail('invalid Huffman code');
      if (this.#position >= this.input.length) this.fail('unexpected end of data');
      bitBuffer = this.input[this.#position++] ?? 0;
      left = 8;
    }
  }

  #stored(): void {
    // Skip to the next byte boundary: the buffer only ever holds the rest of the current byte.
    this.#bitBuffer = 0;
    this.#bitCount = 0;
    const at = this.#position;
    if (at + 4 > this.input.length) this.fail('unexpected end of data');
    const length = (this.input[at] ?? 0) | ((this.input[at + 1] ?? 0) << 8);
    const check = (this.input[at + 2] ?? 0) | ((this.input[at + 3] ?? 0) << 8);
    if (length !== (~check & 0xffff)) this.fail('stored block length check failed');
    const start = at + 4;
    if (start + length > this.input.length) this.fail('unexpected end of data');
    if (this.#written + length > this.output.length) this.fail('more data than declared');
    this.output.set(this.input.subarray(start, start + length), this.#written);
    this.#written += length;
    this.#position = start + length;
  }

  #codes(litLen: Huffman, dist: Huffman): void {
    const { output } = this;
    for (;;) {
      const symbol = this.#decode(litLen);
      if (symbol < END_OF_BLOCK) {
        if (this.#written >= output.length) this.fail('more data than declared');
        output[this.#written++] = symbol;
        continue;
      }
      if (symbol === END_OF_BLOCK) return;
      const lengthIndex = symbol - 257;
      if (lengthIndex >= LENGTH_BASE.length) this.fail(`invalid length symbol ${String(symbol)}`);
      const length = (LENGTH_BASE[lengthIndex] ?? 0) + this.#bits(LENGTH_EXTRA[lengthIndex] ?? 0);
      if (dist.empty) this.fail('a back-reference in a block without distance codes');
      const distSymbol = this.#decode(dist);
      if (distSymbol >= DIST_BASE.length) this.fail(`invalid distance symbol ${String(distSymbol)}`);
      const distance = (DIST_BASE[distSymbol] ?? 0) + this.#bits(DIST_EXTRA[distSymbol] ?? 0);
      if (distance > this.#written) this.fail('distance too far back');
      if (this.#written + length > output.length) this.fail('more data than declared');
      // Byte by byte: a match may overlap the bytes it copies.
      let from = this.#written - distance;
      for (let copied = 0; copied < length; copied++) output[this.#written++] = output[from++] ?? 0;
    }
  }

  #dynamic(): void {
    const litLenCount = this.#bits(5) + 257;
    const distCount = this.#bits(5) + 1;
    const codeLengthCount = this.#bits(4) + 4;
    if (litLenCount > MAX_LIT_LEN_CODES) this.fail(`too many length or literal symbols (${String(litLenCount)})`);
    if (distCount > MAX_DIST_CODES) this.fail(`too many distance symbols (${String(distCount)})`);

    const codeLengthLengths = new Uint8Array(CODE_LENGTH_CODES);
    for (let index = 0; index < codeLengthCount; index++) codeLengthLengths[CODE_LENGTH_ORDER[index] ?? 0] = this.#bits(3);
    const codeLengths = buildHuffman(codeLengthLengths);
    // The code length code must be complete.
    if (codeLengths.left !== 0 || codeLengths.code.empty) this.fail('invalid code length code');

    // Literal/length and distance lengths form one sequence: repeats may cross from one part into the other.
    const total = litLenCount + distCount;
    const lengths = new Uint8Array(total);
    let index = 0;
    while (index < total) {
      const symbol = this.#decode(codeLengths.code);
      if (symbol < 16) {
        lengths[index++] = symbol;
        continue;
      }
      let value = 0;
      let repeat: number;
      if (symbol === 16) {
        if (index === 0) this.fail('a repeated code length with no previous length');
        value = lengths[index - 1] ?? 0;
        repeat = 3 + this.#bits(2);
      } else if (symbol === 17) {
        repeat = 3 + this.#bits(3);
      } else {
        repeat = 11 + this.#bits(7);
      }
      if (index + repeat > total) this.fail('more code lengths than declared');
      lengths.fill(value, index, index + repeat);
      index += repeat;
    }
    if (lengths[END_OF_BLOCK] === 0) this.fail('no end-of-block code');

    const litLen = buildHuffman(lengths.subarray(0, litLenCount));
    if (!isAcceptable(litLen.code, litLen.left, litLenCount)) this.fail('invalid literal/length code');
    const dist = buildHuffman(lengths.subarray(litLenCount));
    if (!isAcceptable(dist.code, dist.left, distCount)) this.fail('invalid distance code');
    this.#codes(litLen.code, dist.code);
  }

  run(): void {
    let last = 0;
    while (last === 0) {
      last = this.#bits(1);
      const type = this.#bits(2);
      if (type === 0) {
        this.#stored();
      } else if (type === 1) {
        const fixed = getFixedCodes();
        this.#codes(fixed.litLen, fixed.dist);
      } else if (type === 2) {
        this.#dynamic();
      } else {
        this.fail('invalid block type');
      }
    }
  }
}

/**
 * Inflates a raw DEFLATE stream that must produce exactly `size` bytes.
 * Producing more stops at once; producing less, running out of input before
 * the final block, or any invalid code is rejected through `fail`. Bytes after
 * the final block are ignored, as zlib does.
 */
export function inflateRaw(input: Uint8Array, size: number, fail: Fail): Uint8Array {
  const output = new Uint8Array(size);
  const inflater = new Inflater(input, output, fail);
  inflater.run();
  if (inflater.written !== size) fail(`${String(inflater.written)} bytes instead of the declared ${String(size)}`);
  return output;
}
