import { ParseError } from './errors.js';

/** A JSON object as produced by `JSON.parse`. */
export type JsonObject = Readonly<Record<string, unknown>>;

interface SyntaxFailure {
  readonly position: number;
  readonly message: string;
}

const IN_ARRAY = 0;
const IN_OBJECT = 1;
type Container = typeof IN_ARRAY | typeof IN_OBJECT;

type Expectation = 'value' | 'valueOrEnd' | 'key' | 'keyOrEnd' | 'colon' | 'commaOrEnd' | 'end';

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const MINUS = 0x2d;
const PLUS = 0x2b;
const DOT = 0x2e;
const ZERO = 0x30;
const NINE = 0x39;
const COLON = 0x3a;
const COMMA = 0x2c;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const BYTE_ORDER_MARK = '\uFEFF';

function isDigit(code: number): boolean {
  return code >= ZERO && code <= NINE;
}

function isHexDigit(code: number): boolean {
  return isDigit(code) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66);
}

function skipWhitespace(text: string, start: number): number {
  let index = start;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code !== 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) break;
    index++;
  }
  return index;
}

/** Describes the character at `index` for an error message. */
function describeCharacter(text: string, index: number): string {
  const code = text.charCodeAt(index);
  if (code < 0x20 || code === 0x7f) return `control character U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
  return `character ${JSON.stringify(text.charAt(index))}`;
}

/** Scans a string starting at the opening quote; returns the index after the closing quote. */
function scanString(text: string, start: number): number | SyntaxFailure {
  let index = start + 1;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === QUOTE) return index + 1;
    if (code < 0x20) return { position: index, message: 'unescaped control character in a string' };
    if (code === BACKSLASH) {
      const next = text.charAt(index + 1);
      if (next === 'u') {
        for (let offset = 2; offset < 6; offset++) {
          if (!isHexDigit(text.charCodeAt(index + offset))) {
            return { position: index, message: 'invalid \\u escape in a string' };
          }
        }
        index += 6;
        continue;
      }
      if (!'"\\/bfnrt'.includes(next) || next === '') return { position: index, message: 'invalid escape in a string' };
      index += 2;
      continue;
    }
    index++;
  }
  return { position: text.length, message: 'unterminated string' };
}

/** Scans a number; returns the index after it. */
function scanNumber(text: string, start: number): number | SyntaxFailure {
  let index = start;
  if (text.charCodeAt(index) === MINUS) index++;
  if (text.charCodeAt(index) === ZERO) {
    index++;
  } else if (isDigit(text.charCodeAt(index))) {
    while (isDigit(text.charCodeAt(index))) index++;
  } else {
    return { position: index, message: 'invalid number' };
  }
  if (text.charCodeAt(index) === DOT) {
    index++;
    if (!isDigit(text.charCodeAt(index))) return { position: index, message: 'invalid number: expected a digit after the decimal point' };
    while (isDigit(text.charCodeAt(index))) index++;
  }
  const exponent = text.charAt(index);
  if (exponent === 'e' || exponent === 'E') {
    index++;
    const sign = text.charCodeAt(index);
    if (sign === PLUS || sign === MINUS) index++;
    if (!isDigit(text.charCodeAt(index))) return { position: index, message: 'invalid number: expected a digit in the exponent' };
    while (isDigit(text.charCodeAt(index))) index++;
  }
  return index;
}

function afterValue(stack: readonly Container[]): Expectation {
  return stack.length === 0 ? 'end' : 'commaOrEnd';
}

/**
 * Finds the first JSON syntax error in `text` (RFC 8259) without recursion, so
 * deeply nested input cannot overflow the stack. Used only after `JSON.parse`
 * fails, to report a position and message that do not depend on the engine.
 */
export function findJsonSyntaxError(text: string): SyntaxFailure | null {
  const stack: Container[] = [];
  let expectation: Expectation = 'value';
  let index = 0;
  for (;;) {
    index = skipWhitespace(text, index);
    if (index >= text.length) {
      return expectation === 'end' ? null : { position: index, message: 'unexpected end of input' };
    }
    const code = text.charCodeAt(index);

    if (expectation === 'end') {
      return { position: index, message: `unexpected ${describeCharacter(text, index)} after the end of the JSON value` };
    }
    if (expectation === 'colon') {
      if (code !== COLON) return { position: index, message: `expected ':' after a property name, found ${describeCharacter(text, index)}` };
      index++;
      expectation = 'value';
      continue;
    }
    if (expectation === 'commaOrEnd') {
      const inObject = stack[stack.length - 1] === IN_OBJECT;
      if (code === COMMA) {
        index++;
        expectation = inObject ? 'key' : 'value';
        continue;
      }
      if (code === (inObject ? CLOSE_BRACE : CLOSE_BRACKET)) {
        stack.pop();
        index++;
        expectation = afterValue(stack);
        continue;
      }
      return {
        position: index,
        message: `expected ',' or '${inObject ? '}' : ']'}', found ${describeCharacter(text, index)}`,
      };
    }
    if (expectation === 'keyOrEnd' && code === CLOSE_BRACE) {
      stack.pop();
      index++;
      expectation = afterValue(stack);
      continue;
    }
    if (expectation === 'key' || expectation === 'keyOrEnd') {
      if (code !== QUOTE) return { position: index, message: `expected a double-quoted property name, found ${describeCharacter(text, index)}` };
      const end = scanString(text, index);
      if (typeof end !== 'number') return end;
      index = end;
      expectation = 'colon';
      continue;
    }
    if (expectation === 'valueOrEnd' && code === CLOSE_BRACKET) {
      stack.pop();
      index++;
      expectation = afterValue(stack);
      continue;
    }
    // expectation is 'value' or 'valueOrEnd'
    if (code === OPEN_BRACE) {
      stack.push(IN_OBJECT);
      index++;
      expectation = 'keyOrEnd';
      continue;
    }
    if (code === OPEN_BRACKET) {
      stack.push(IN_ARRAY);
      index++;
      expectation = 'valueOrEnd';
      continue;
    }
    let end: number | SyntaxFailure;
    if (code === QUOTE) {
      end = scanString(text, index);
    } else if (code === MINUS || isDigit(code)) {
      end = scanNumber(text, index);
    } else if (text.startsWith('true', index)) {
      end = index + 4;
    } else if (text.startsWith('false', index)) {
      end = index + 5;
    } else if (text.startsWith('null', index)) {
      end = index + 4;
    } else {
      return { position: index, message: `unexpected ${describeCharacter(text, index)}` };
    }
    if (typeof end !== 'number') return end;
    index = end;
    expectation = afterValue(stack);
  }
}

/** One-based line and column of a UTF-16 offset. */
function lineAndColumn(text: string, position: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let index = text.indexOf('\n'); index !== -1 && index < position; index = text.indexOf('\n', index + 1)) {
    line++;
    lineStart = index + 1;
  }
  return { line, column: position - lineStart + 1 };
}

/**
 * Parses JSON text. A leading byte order mark is ignored. Syntax errors become
 * a {@link ParseError} with the position, line, and column of the problem.
 * @param subject what is being parsed, for messages ("report", "policy")
 * @param entry the HTML report entry the text came from, recorded on errors
 */
export function parseJsonText(text: string, subject: string, entry?: string): unknown {
  const source = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  try {
    return JSON.parse(source) as unknown;
  } catch {
    const failure = findJsonSyntaxError(source);
    if (failure === null) {
      const message = `The ${subject} could not be parsed: it is too large or nested too deeply.`;
      throw new ParseError(message, entry === undefined ? { kind: 'size', path: '$' } : { kind: 'size', path: '$', entry });
    }
    const offset = source === text ? 0 : 1;
    const { line, column } = lineAndColumn(source, failure.position);
    const position = failure.position + offset;
    const details = { kind: 'syntax', path: '$', position, line, column } as const;
    throw new ParseError(
      `The ${subject} is not valid JSON: ${failure.message} at line ${String(line)}, column ${String(column)} (position ${String(position)}).`,
      entry === undefined ? details : { ...details, entry },
    );
  }
}

/** True for a plain JSON object (not an array, not null). */
export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads an own property, so inherited names such as `constructor` never leak in. */
export function getOwn(object: JsonObject, key: string): unknown {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Appends a property name to a JSON path. */
export function pathKey(path: string, key: string): string {
  return IDENTIFIER.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

/** Appends an array index to a JSON path. */
export function pathIndex(path: string, index: number): string {
  return `${path}[${String(index)}]`;
}

/** Describes a JSON value's type for error messages. */
export function describeJsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'string') return 'a string';
  if (typeof value === 'number') return 'a number';
  if (typeof value === 'boolean') return 'a boolean';
  return 'an unsupported value';
}
