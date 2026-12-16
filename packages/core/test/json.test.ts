import { describe, expect, it } from 'vitest';
import { ParseError, parsePlaywrightReport } from '../src/index.js';
import { findJsonSyntaxError, parseJsonText, pathKey } from '../src/json.js';
import { thrown } from './helpers.js';

function syntaxError(text: string): ParseError {
  const error = thrown(() => parseJsonText(text, 'report'));
  if (!(error instanceof ParseError)) throw new Error('expected a ParseError');
  return error;
}

describe('parseJsonText', () => {
  it('parses valid JSON and ignores a leading byte order mark', () => {
    expect(parseJsonText('{"a":[1,2]}', 'report')).toEqual({ a: [1, 2] });
    expect(parseJsonText('﻿{"a":1}', 'report')).toEqual({ a: 1 });
  });

  it('reports the position, line, and column of a syntax error', () => {
    const error = syntaxError('{\n  "a": 1,\n  "b": ]\n}');
    expect(error.kind).toBe('syntax');
    expect(error.path).toBe('$');
    expect(error.position).toBe(19);
    expect(error.line).toBe(3);
    expect(error.column).toBe(8);
    expect(error.message).toBe('The report is not valid JSON: unexpected character "]" at line 3, column 8 (position 19).');
  });

  it('counts the byte order mark in the position', () => {
    expect(syntaxError('﻿{,}').position).toBe(2);
  });

  it.each([
    ['', 'unexpected end of input'],
    ['{"a":1', 'unexpected end of input'],
    ['[1,]', 'unexpected character "]"'],
    ['{"a" 1}', 'expected \':\' after a property name, found character "1"'],
    ['{"a":01}', 'expected \',\' or \'}\', found character "1"'],
    ['{a:1}', 'expected a double-quoted property name, found character "a"'],
    ['"\u0001"', 'unescaped control character in a string'],
    ['"\\x"', 'invalid escape in a string'],
    ['"\\u12G4"', 'invalid \\u escape in a string'],
    ['"abc', 'unterminated string'],
    ['nul', 'unexpected character "n"'],
    ['1 2', 'unexpected character "2" after the end of the JSON value'],
    ['-', 'invalid number'],
    ['1.', 'expected a digit after the decimal point'],
    ['1e', 'expected a digit in the exponent'],
    ['\u0007', 'unexpected control character U+0007'],
  ])('describes %j', (text, fragment) => {
    expect(syntaxError(text).message).toContain(fragment);
  });

  it('agrees with JSON.parse on what is valid', () => {
    for (const text of ['0', '-0.5e+3', '"\\u00e9\\n"', '[]', '{}', ' [ {"a" : [ null , true , false ] } ] ', '" "']) {
      expect(findJsonSyntaxError(text)).toBeNull();
      expect(() => JSON.parse(text) as unknown).not.toThrow();
    }
  });

  it('handles unclosed deep nesting without recursion', () => {
    const error = syntaxError('['.repeat(200_000));
    expect(error.kind).toBe('syntax');
    expect(error.message).toContain('unexpected end of input');
  });
});

describe('pathKey', () => {
  it('uses dot notation for identifiers and bracket notation otherwise', () => {
    expect(pathKey('$', 'suites')).toBe('$.suites');
    expect(pathKey('$', '__proto__')).toBe('$.__proto__');
    expect(pathKey('$', 'a b')).toBe('$["a b"]');
    expect(pathKey('$', '"]')).toBe('$["\\"]"]');
  });
});

describe('parsePlaywrightReport size guard', () => {
  it('rejects text longer than the limit before parsing it', () => {
    const error = thrown(() => parsePlaywrightReport('{"not": "even parsed"}', { maxReportBytes: 10 }));
    expect(error).toBeInstanceOf(ParseError);
    expect((error as ParseError).kind).toBe('size');
    expect((error as ParseError).message).toBe('The report is larger than the limit of 10 bytes.');
  });
});
