// Strict UTF-8 decoding (RFC 3629) without TextDecoder, which is not part of
// ES2023. Machine-written data is either valid or rejected: no U+FFFD.
import type { Fail } from './container.js';

/** Code units per String.fromCharCode call; spreading a whole entry would overflow the stack. */
const CHUNK_UNITS = 8192;

/**
 * Decodes `bytes` as UTF-8. Invalid or overlong sequences, encoded
 * surrogates, code points above U+10FFFF, and truncated sequences are
 * rejected with their byte offset.
 */
export function decodeUtf8Strict(bytes: Uint8Array, fail: Fail): string {
  const parts: string[] = [];
  // One spare slot: a surrogate pair may start in the last slot of a chunk.
  const units = new Uint16Array(CHUNK_UNITS + 1);
  let count = 0;
  let index = 0;
  const length = bytes.length;
  const invalid = (at: number): never => fail(`invalid UTF-8 at byte ${String(at)}`);
  const continuation = (at: number, min: number, max: number): number => {
    if (at >= length) invalid(at);
    const byte = bytes[at] ?? 0;
    if (byte < min || byte > max) invalid(at);
    return byte & 0x3f;
  };

  while (index < length) {
    const lead = bytes[index] ?? 0;
    let codePoint: number;
    if (lead < 0x80) {
      codePoint = lead;
      index += 1;
    } else if (lead >= 0xc2 && lead <= 0xdf) {
      codePoint = ((lead & 0x1f) << 6) | continuation(index + 1, 0x80, 0xbf);
      index += 2;
    } else if (lead >= 0xe0 && lead <= 0xef) {
      // E0 needs A0..BF (no overlong forms); ED needs 80..9F (no surrogates).
      const min = lead === 0xe0 ? 0xa0 : 0x80;
      const max = lead === 0xed ? 0x9f : 0xbf;
      codePoint = ((lead & 0x0f) << 12) | (continuation(index + 1, min, max) << 6) | continuation(index + 2, 0x80, 0xbf);
      index += 3;
    } else if (lead >= 0xf0 && lead <= 0xf4) {
      // F0 needs 90..BF (no overlong forms); F4 needs 80..8F (at most U+10FFFF).
      const min = lead === 0xf0 ? 0x90 : 0x80;
      const max = lead === 0xf4 ? 0x8f : 0xbf;
      codePoint =
        ((lead & 0x07) << 18) |
        (continuation(index + 1, min, max) << 12) |
        (continuation(index + 2, 0x80, 0xbf) << 6) |
        continuation(index + 3, 0x80, 0xbf);
      index += 4;
    } else {
      return invalid(index);
    }
    if (codePoint >= 0x10000) {
      const offset = codePoint - 0x10000;
      units[count++] = 0xd800 | (offset >>> 10);
      units[count++] = 0xdc00 | (offset & 0x3ff);
    } else {
      units[count++] = codePoint;
    }
    if (count >= CHUNK_UNITS) {
      parts.push(String.fromCharCode(...units.subarray(0, count)));
      count = 0;
    }
  }
  if (count > 0) parts.push(String.fromCharCode(...units.subarray(0, count)));
  return parts.join('');
}
