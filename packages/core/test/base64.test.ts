// Strict, canonical base64 (PLAN §4.3), checked against Buffer.
import { describe, expect, it } from 'vitest';
import { decodeBase64 } from '../src/base64.js';
import type { Fail } from '../src/container.js';
import { ParseError } from '../src/index.js';
import { seededRandom, thrown } from './helpers.js';

const fail: Fail = (detail) => {
  throw new ParseError(detail, { kind: 'container', path: '$' });
};

function decode(text: string, start = 0, end = text.length): Uint8Array {
  return decodeBase64(text, start, end, fail);
}

function messageOf(action: () => unknown): string {
  const error = thrown(action);
  if (!(error instanceof ParseError)) throw new Error('expected a ParseError');
  return error.message;
}

describe('decodeBase64', () => {
  it.each([
    ['no padding', 'TWFu', 'Man'],
    ['one padding character', 'TWE=', 'Ma'],
    ['two padding characters', 'TQ==', 'M'],
    ['empty input', '', ''],
  ])('decodes %s', (_name, text, expected) => {
    expect(Buffer.from(decode(text)).toString('latin1')).toBe(expected);
  });

  it('decodes random bytes exactly like Buffer, with every padding length', () => {
    const random = seededRandom(64);
    for (let length = 0; length < 200; length++) {
      const bytes = Uint8Array.from({ length }, () => Math.floor(random() * 256));
      const text = Buffer.from(bytes).toString('base64');
      expect(decode(text)).toEqual(bytes);
    }
  });

  it('decodes a slice of a larger text and counts offsets from its start', () => {
    expect(Buffer.from(decode('xxTWFuyy', 2, 6)).toString('latin1')).toBe('Man');
    expect(messageOf(() => decode('xxTW!uyy', 2, 6))).toContain('unexpected character "!" at offset 4');
  });

  it('rejects a length that is not a multiple of 4', () => {
    expect(messageOf(() => decode('TWFuT'))).toContain('its length, 5, is not a multiple of 4');
  });

  it.each([
    ['an invalid character', 'TW*u', 'unexpected character "*" at offset 2'],
    ['a URL-safe character', 'TW-u', 'unexpected character "-" at offset 2'],
    ['a non-ASCII character', 'TWé=', 'unexpected character "é" at offset 2'],
    ['a space', 'TW u', 'unexpected character " " at offset 2'],
    ['a line break', 'TWFu\nTWF', 'unexpected control character U+000A at offset 4'],
    ['padding in the middle', 'TQ==TWFu', 'unexpected character "=" at offset 2'],
    ['three padding characters', 'T===', 'unexpected character "=" at offset 1'],
    ['only padding', '====', 'unexpected character "=" at offset 0'],
  ])('rejects %s with its offset', (_name, text, detail) => {
    expect(messageOf(() => decode(text))).toContain(detail);
  });

  it.each([
    ['QR==', 'non-zero padding bits at offset 1'],
    ['TWF=', 'non-zero padding bits at offset 2'],
  ])('rejects non-canonical padding bits (%s)', (text, detail) => {
    expect(messageOf(() => decode(text))).toContain(detail);
    // Buffer is lenient here; the strict decoder is not.
    expect(Buffer.from(text, 'base64').length).toBeGreaterThan(0);
  });

  it('accepts the canonical form of the same bytes', () => {
    expect(Array.from(decode('QQ=='))).toEqual([0x41]);
    expect(Array.from(decode('TWE='))).toEqual([0x4d, 0x61]);
  });
});
