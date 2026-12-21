// Strict, canonical base64 (RFC 4648 §4, standard alphabet). `atob` and
// `Buffer` are not part of ES2023, so core decodes with a lookup table.
import type { Fail } from './container.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const INVALID = 0xff;
const EQUALS = 0x3d;

const DECODE_TABLE = ((): Uint8Array => {
  const table = new Uint8Array(128).fill(INVALID);
  for (let index = 0; index < ALPHABET.length; index++) table[ALPHABET.charCodeAt(index)] = index;
  return table;
})();

function describeCharacter(text: string, index: number): string {
  const code = text.charCodeAt(index);
  if (code < 0x20 || code === 0x7f) return `control character U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
  return `character ${JSON.stringify(text.charAt(index))}`;
}

/**
 * Decodes `text` from `start` (inclusive) to `end` (exclusive) as strict
 * base64: the length is a multiple of 4, `=` appears only as one or two
 * trailing characters, the unused bits before the padding are zero, and any
 * other character (whitespace included) is rejected. Offsets in errors count
 * UTF-16 code units from the start of `text`.
 */
export function decodeBase64(text: string, start: number, end: number, fail: Fail): Uint8Array {
  const length = end - start;
  if (length % 4 !== 0) fail(`the data block is not valid base64 (its length, ${String(length)}, is not a multiple of 4)`);
  let padding = 0;
  if (length > 0 && text.charCodeAt(end - 1) === EQUALS) padding = text.charCodeAt(end - 2) === EQUALS ? 2 : 1;
  const output = new Uint8Array((length / 4) * 3 - padding);

  const sextet = (index: number): number => {
    const code = text.charCodeAt(index);
    const value = code < 0x80 ? (DECODE_TABLE[code] ?? INVALID) : INVALID;
    if (value === INVALID) fail(`the data block is not valid base64 (unexpected ${describeCharacter(text, index)} at offset ${String(index)})`);
    return value;
  };
  const nonCanonical = (index: number): never =>
    fail(`the data block is not valid base64 (non-zero padding bits at offset ${String(index)})`);

  const fullEnd = padding === 0 ? end : end - 4;
  let out = 0;
  for (let index = start; index < fullEnd; index += 4) {
    const value = (sextet(index) << 18) | (sextet(index + 1) << 12) | (sextet(index + 2) << 6) | sextet(index + 3);
    output[out++] = value >>> 16;
    output[out++] = (value >>> 8) & 0xff;
    output[out++] = value & 0xff;
  }
  if (padding === 1) {
    const index = end - 4;
    const first = sextet(index);
    const second = sextet(index + 1);
    const third = sextet(index + 2);
    if ((third & 0x03) !== 0) nonCanonical(index + 2);
    output[out++] = (first << 2) | (second >>> 4);
    output[out] = ((second & 0x0f) << 4) | (third >>> 2);
  } else if (padding === 2) {
    const index = end - 4;
    const first = sextet(index);
    const second = sextet(index + 1);
    if ((second & 0x0f) !== 0) nonCanonical(index + 1);
    output[out] = (first << 2) | (second >>> 4);
  }
  return output;
}
