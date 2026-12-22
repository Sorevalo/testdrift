// Reads Playwright's error text: separates the message, the call log, the
// code frame, and the stack; names what kind of failure it is; and builds one
// readable headline plus a fingerprint that is equal for failures with the
// same cause. Patterns are linear, and every line is read once.
import { stripAnsi } from './ansi.js';
import type { AttemptError } from './details.js';

/** What went wrong, in the words a tester would use. */
export type FailureKind =
  /** An assertion got another value than expected. */
  | 'assertion'
  /** A locator matched nothing before the timeout. */
  | 'missing-element'
  /** The element was there, but hidden, disabled, moving, or covered. */
  | 'blocked-element'
  /** A locator matched more than one element. */
  | 'ambiguous-locator'
  /** A test, hook, or call ran out of time for another reason. */
  | 'timeout'
  /** A screenshot or snapshot differs or is missing. */
  | 'snapshot'
  /** The page or request could not reach its server. */
  | 'network'
  /** The browser, page, or worker went away. */
  | 'crash'
  /** The test code itself threw. */
  | 'code'
  | 'other';

export interface CodeFrameLine {
  /** Null for the line that holds the caret. */
  readonly number: number | null;
  readonly text: string;
  /** The line the error points at. */
  readonly marked: boolean;
}

/** An error message split into its parts. Text is free of colour codes except {@link body}. */
export interface ErrorParts {
  /** The message without call log, code frame, and stack; colour sequences kept. */
  readonly body: string;
  readonly callLog: readonly string[];
  readonly frame: readonly CodeFrameLine[];
  readonly stack: readonly string[];
}

export interface FailureDescription {
  readonly kind: FailureKind;
  /** One line that says what failed. */
  readonly headline: string;
  readonly locator: string | null;
  readonly expected: string | null;
  readonly received: string | null;
  /** Equal for failures with the same cause: volatile parts such as numbers and ids are masked. */
  readonly fingerprint: string;
}

const FRAME_LINE = /^\s*(>?)\s*(\d+) \|(.*)$/;
const FRAME_CARET = /^\s*\|\s*\^/;
const STACK_LINE = /^\s+at \S/;
const CALL_LOG = /^\s*(?:Call log:|=+ logs =+)\s*$/i;
const FIELD = /^(Locator|Timeout|Snapshot|Expected(?: [a-z]+){0,2}|Received(?: [a-z]+){0,2})\s*:\s?(.*)$/;
const MATCHER = /expect(?:\.\w+)?\([^()\n]*\)\.((?:(?:not|resolves|rejects)\.)*\w+)\(/;
const API_CALL = /^(?:\w*Error: )?([a-z]\w*(?:\.\w+)+): (.*)$/;
const TEST_TIMEOUT = /^(?:Error: )?(?:Test timeout of \d+ms exceeded|"[^"]*" hook timeout of \d+ms exceeded|(?:Worker )?[Tt]eardown timeout of \d+ms exceeded)/;
const NETWORK = /net::(ERR_\w+)|NS_ERROR_\w+|\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EPIPE)\b|socket hang up/;
const CRASH = /(?:Target page, context or browser|Target|Browser|Page|Context)(?: has been)? (?:closed|crashed)|has been closed|page crashed|worker process exited/i;
const CODE_ERROR = /^(TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError|AggregateError)\b/;
const NOT_READY = /element is (not (?:visible|enabled|stable|editable)|outside of the viewport)|(intercepts pointer events)/;
const WAITING_FOR = /waiting for (.+?)(?: to be (?:visible|hidden|attached|detached|enabled|stable))?$/;
const DIFF_COUNTS = /^- Expected\s+- \d+$/m;
const MAX_HEADLINE = 240;
const MAX_VALUE = 80;

/** Index of the first and last line of the code frame: the last block that marks a line. */
function findFrame(lines: readonly string[]): { readonly from: number; readonly to: number } | null {
  let found: { from: number; to: number } | null = null;
  let from = -1;
  let marked = false;
  for (let index = 0; index <= lines.length; index++) {
    const line = lines[index];
    const match = line === undefined ? null : FRAME_LINE.exec(line);
    const inFrame = line !== undefined && (match !== null || (from !== -1 && FRAME_CARET.test(line)));
    if (inFrame) {
      if (from === -1) from = index;
      if (match?.[1] === '>') marked = true;
      continue;
    }
    if (from !== -1 && marked) found = { from, to: index };
    from = -1;
    marked = false;
  }
  return found;
}

/** Parses the lines of a code frame such as `> 16 |   await expect(…)`. */
export function parseCodeFrame(text: string): CodeFrameLine[] {
  const lines = stripAnsi(text).split('\n');
  return lines.flatMap((line): CodeFrameLine[] => {
    const match = FRAME_LINE.exec(line);
    if (match !== null) return [{ number: Number(match[2]), text: match[3] ?? '', marked: match[1] === '>' }];
    if (!FRAME_CARET.test(line)) return [];
    return [{ number: null, text: line.slice(line.indexOf('|') + 1), marked: false }];
  });
}

export function splitError(error: AttemptError): ErrorParts {
  const raw = error.message.split('\n');
  const plain = raw.map(stripAnsi);
  const frameAt = findFrame(plain);
  const body: string[] = [];
  const callLog: string[] = [];
  const stack: string[] = [];
  let inLog = false;
  plain.forEach((line, index) => {
    if (frameAt !== null && index >= frameAt.from && index < frameAt.to) {
      inLog = false;
      return;
    }
    if (STACK_LINE.test(line)) {
      inLog = false;
      stack.push(line.trim());
      return;
    }
    if (CALL_LOG.test(line)) {
      inLog = true;
      return;
    }
    if (inLog) {
      if (line.trim() === '') inLog = false;
      else if (!/^=+$/.test(line.trim())) callLog.push(line.replace(/^ {2}/, ''));
      return;
    }
    body.push(raw[index] ?? '');
  });
  while (body.length > 0 && stripAnsi(body[body.length - 1] ?? '').trim() === '') body.pop();
  const frameText = frameAt === null ? (error.snippet ?? '') : plain.slice(frameAt.from, frameAt.to).join('\n');
  return { body: body.join('\n'), callLog, frame: parseCodeFrame(frameText), stack };
}

function cutValue(text: string, max = MAX_VALUE): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Replaces what changes from run to run: ids, times, and numbers. */
export function maskVolatile(text: string): string {
  return text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?/g, '<time>')
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b/gi, '<id>')
    .replace(/\d+(?:[.,]\d+)*/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Fields {
  locator: string | null;
  expected: string | null;
  received: string | null;
  snapshot: string | null;
}

function readFields(lines: readonly string[]): Fields {
  const fields: Fields = { locator: null, expected: null, received: null, snapshot: null };
  for (const line of lines) {
    const match = FIELD.exec(line);
    if (match === null) continue;
    const [, name = '', value = ''] = match;
    const text = value.trim();
    if (name === 'Locator') fields.locator ??= text;
    else if (name === 'Snapshot') fields.snapshot ??= text;
    else if (name.startsWith('Expected')) fields.expected ??= text;
    else if (name.startsWith('Received')) fields.received ??= text;
  }
  return fields;
}

/** The message given to `expect(value, 'message')`: the paragraph before Playwright's own text. */
function customMessage(lines: readonly string[]): string | null {
  const first = (lines[0] ?? '').replace(/^Error: /, '');
  if (first === '' || first.includes('expect(')) return null;
  const own = lines.findIndex((line, index) => index > 0 && /^(?:Timed out \d+ms waiting for )?expect(?:\.\w+)?\(/.test(line));
  return own === -1 ? null : cutValue(first, 160);
}

/** Lines of a diff that only open or close a list or an object. */
const DIFF_STRUCTURE = /^(?:Array \[|Object \{|\w* ?[[{(]?|[\])}]+)$/;

/** The first differing value of a deep-equality diff on each side, and how many more lines differ. */
function diffSummary(lines: readonly string[]): string {
  const side = (sign: string): string[] =>
    lines
      .filter((line) => line.startsWith(`${sign} `) && !/^[-+] (?:Expected|Received)\s+[-+] \d+$/.test(line))
      .map((line) => line.slice(2).replace(/,\s*$/, '').trim())
      .filter((line) => !DIFF_STRUCTURE.test(line))
      .map((line) => (line === 'Array []' ? 'an empty list' : line === 'Object {}' ? 'an empty object' : cutValue(line)));
  const [missing, unexpected] = [side('-'), side('+')];
  if (missing.length === 0 && unexpected.length === 0) return 'the values differ';
  const more = missing.length + unexpected.length - Math.min(1, missing.length) - Math.min(1, unexpected.length);
  const text = comparison(missing[0] ?? null, unexpected[0] ?? null);
  return more > 0 ? `${text} (${String(more)} more ${more === 1 ? 'line differs' : 'lines differ'})` : text;
}

function comparison(expected: string | null, received: string | null): string {
  if (expected === null && received === null) return '';
  if (received === null) return `expected ${cutValue(expected ?? '')}`;
  if (expected === null) return `received ${cutValue(received)}`;
  return `expected ${cutValue(expected)}, received ${cutValue(received)}`;
}

interface Described {
  readonly kind: FailureKind;
  readonly headline: string;
  readonly locator: string | null;
  readonly expected: string | null;
  readonly received: string | null;
  /** What identifies the cause, before masking. */
  readonly cause: readonly (string | null)[];
}

function describeText(parts: ErrorParts): Described {
  const text = stripAnsi(parts.body);
  const lines = text.split('\n');
  const first = lines[0] ?? '';
  const fields = readFields(lines);
  const log = parts.callLog.join('\n');
  const markedCode = parts.frame.find((line) => line.marked)?.text.trim() ?? null;
  const matcher = MATCHER.exec(text)?.[1] ?? null;
  const call = API_CALL.exec(first);
  const waited = parts.callLog.map((line) => WAITING_FOR.exec(line.trim())?.[1]).find((value) => value !== undefined) ?? null;
  const locator = fields.locator ?? waited;
  const { expected, received } = fields;
  const base = { locator, expected, received };
  const custom = customMessage(lines);

  const strict = /strict mode violation: (.+?) resolved to (\d+) elements/.exec(text);
  if (strict !== null) {
    const target = strict[1] ?? '';
    return { ...base, locator: target, kind: 'ambiguous-locator', headline: `${target} matches ${strict[2] ?? 'several'} elements`, cause: [target] };
  }
  const network = NETWORK.exec(text);
  if (network !== null) {
    const code = network[1] ?? network[2] ?? network[0];
    const target = / at (https?:\/\/\S+)/.exec(text)?.[1] ?? null;
    const headline = [call?.[1], `${code}${target === null ? '' : ` ${target}`}`].filter((part) => part !== undefined).join(': ');
    return { ...base, kind: 'network', headline, cause: [code, /^https?:\/\/[^/]+/.exec(target ?? '')?.[0] ?? null] };
  }
  if (CRASH.test(text)) {
    return { ...base, kind: 'crash', headline: cutValue(first.replace(/^\w*Error: /, ''), 160), cause: [first.replace(/^.*?: /, '')] };
  }
  if (matcher !== null && /Screenshot|Snapshot/.test(matcher)) {
    const what = /(\d+ pixels \([^)]*\) are different)|(snapshot doesn't exist)|(Expected an image .*)/.exec(text)?.[0] ?? 'differs from the snapshot';
    const name = fields.snapshot ?? null;
    return { ...base, kind: 'snapshot', headline: `${name ?? matcher}: ${cutValue(what, 120)}`, cause: [matcher, name ?? markedCode] };
  }

  const notReady = NOT_READY.exec(log);
  const missing = /element\(s\) not found/.test(text);
  if (matcher !== null) {
    const kind: FailureKind = missing ? 'missing-element' : 'assertion';
    const hasDiff = DIFF_COUNTS.test(text);
    const details = missing
      ? 'element not found'
      : hasDiff
        ? diffSummary(lines)
        : comparison(expected, received);
    const subject = [custom, locator === null ? null : `${locator}${missing ? '' : ` ${matcher}`}`].filter((part) => part !== null).join(' · ');
    const lead = subject === '' ? matcher : subject;
    return {
      ...base,
      kind,
      headline: details === '' ? `${lead} failed` : `${lead}: ${details}`,
      // A value alone does not name a cause; without a locator or message the failing line does.
      cause: missing ? [locator] : [matcher, custom, locator, expected, custom === null && locator === null ? markedCode : null],
    };
  }
  if (call !== null || TEST_TIMEOUT.test(first) || /^TimeoutError/.test(first)) {
    const timedOut = /[Tt]imeout/.test(first);
    const action = call?.[1] ?? null;
    if (timedOut && waited !== null && notReady !== null) {
      const reason = notReady[1] ?? 'another element covers it';
      return { ...base, kind: 'blocked-element', headline: `${waited}: ${reason}${action === null ? '' : ` (${action})`}`, cause: [waited, reason] };
    }
    if (timedOut && waited !== null && !/resolved to/.test(log)) {
      return { ...base, kind: 'missing-element', headline: `${waited}: element not found${action === null ? '' : ` (${action})`}`, cause: [waited] };
    }
    if (timedOut) {
      const headline = [custom, action, locator].filter((part) => part !== null).join(' · ');
      const what = cutValue((call?.[2] ?? first).replace(/^Error: /, ''), 160);
      return { ...base, kind: 'timeout', headline: headline === '' ? what : `${headline}: ${what}`, cause: [action, locator, action === null && locator === null ? markedCode : null] };
    }
    return { ...base, kind: 'other', headline: cutValue(first.replace(/^Error: /, ''), 200), cause: [first, locator] };
  }
  if (CODE_ERROR.test(first)) return { ...base, kind: 'code', headline: cutValue(first, 200), cause: [first, markedCode] };
  const headline = cutValue(first.replace(/^Error: /, ''), 200);
  return { ...base, kind: 'other', headline: headline === '' ? 'Failed without an error message' : headline, cause: [first, markedCode] };
}

/** The error that explains the failure: a bare "Test timeout … exceeded" gives way to the call that hung. */
export function primaryError(errors: readonly AttemptError[]): AttemptError | undefined {
  return errors.find((error) => !(TEST_TIMEOUT.test(stripAnsi(error.message)) && errors.length > 1)) ?? errors[0];
}

/** Failures whose headline quotes a system message and not values that the test compares. */
const SYSTEM_KINDS: ReadonlySet<FailureKind> = new Set<FailureKind>(['code', 'crash', 'network', 'other', 'timeout']);

/**
 * Leaves the end of a path below a home folder, as in
 * `open '/Users/ana/shop/tests/data.json'`: a headline ends up in pull
 * requests, where the name of the person's folder has no place.
 */
function shortenHomePaths(text: string): string {
  const shorten = (path: string): string => {
    // The first three parts are the home folder: `/Users/ana` or `C:\Users\ana`.
    const inside = path.split(/[\\/]/).slice(3);
    return `${inside.length > 2 ? '…' : '~'}/${inside.slice(-2).join('/')}`;
  };
  // In quotes a path goes on after a space, otherwise it ends there.
  return text
    .replace(/(['"`])((?:\/(?:Users|home)\/|[A-Za-z]:\\Users\\)[^'"`]+)\1/g, (_, quote: string, path: string) => `${quote}${shorten(path)}${quote}`)
    .replace(/(?:\/(?:Users|home)\/|\b[A-Za-z]:\\Users\\)[^\s'"`:)]+/g, shorten);
}

/** Describes the errors of one attempt; `status` covers attempts that stopped without an error. */
export function describeFailure(errors: readonly AttemptError[], status = 'failed'): FailureDescription {
  const error = primaryError(errors);
  if (error === undefined || error.message.trim() === '') {
    const headline = status === 'interrupted' ? 'Interrupted before it finished' : status === 'timedOut' ? 'Timed out' : 'Failed without an error message';
    return { kind: status === 'timedOut' ? 'timeout' : 'other', headline, locator: null, expected: null, received: null, fingerprint: headline };
  }
  const described = describeText(splitError(error));
  return {
    kind: described.kind,
    headline: cutValue(SYSTEM_KINDS.has(described.kind) ? shortenHomePaths(described.headline) : described.headline, MAX_HEADLINE),
    locator: described.locator,
    expected: described.expected,
    received: described.received,
    fingerprint: [described.kind, ...described.cause.map((part) => (part === null ? '' : maskVolatile(part).slice(0, 400)))].join('\n'),
  };
}
