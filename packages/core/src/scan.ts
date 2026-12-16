import { ANNOTATION_REASON_PATTERN } from './annotation.js';
import { ParseError } from './errors.js';
import { compareStrings } from './order.js';

/** Rules that Spec Scan Lite approximates. The ESLint plugin is authoritative. */
export type SpecScanRule =
  | 'testdrift/no-sleep-bypass'
  | 'testdrift/no-module-state'
  | 'testdrift/serial-needs-reason'
  | 'testdrift/no-trivial-assertions'
  | 'playwright/no-wait-for-timeout'
  | 'playwright/no-networkidle'
  | 'playwright/no-focused-test'
  | 'playwright/require-annotation-reason';

export interface SpecScanFinding {
  readonly rule: SpecScanRule;
  /** One-based line number. */
  readonly line: number;
  readonly message: string;
}

export interface SpecScanResult {
  /** Always true: line-based patterns, not a parser. */
  readonly heuristic: true;
  readonly findings: readonly SpecScanFinding[];
  readonly notices: readonly string[];
  readonly linesScanned: number;
}

export interface SpecScanOptions {
  /** Sleep helper names (default: sleep, delay, wait), as in `testdrift/no-sleep-bypass`. */
  readonly helperNames?: readonly string[];
}

/** Largest input scanned, in UTF-16 code units (512 KB). */
export const MAX_SPEC_SCAN_CHARS = 512 * 1024;
/** Lines longer than this are skipped with a notice. */
export const MAX_SPEC_SCAN_LINE_CHARS = 10_000;
/** Minimum non-whitespace characters of a comment that explains a serial block. */
const MIN_REASON_CHARS = 10;
const DEFAULT_HELPER_NAMES = ['sleep', 'delay', 'wait'];

// Every pattern below is linear: no quantifier applies to a group that itself
// contains a quantifier, and no `.*` is followed by more pattern. A literal
// argument is one token: a number, a keyword, or a quoted string without the
// same quote inside.
const LITERAL = String.raw`(?:-?[\d.]+|true|false|null|undefined|'[^'\n]*'|"[^"\n]*")`;
const LITERAL_EXPECT = new RegExp(String.raw`\bexpect\(\s*${LITERAL}\s*\)\s*\.[A-Za-z.\s]+\(\s*${LITERAL}\s*\)`);
const TRUTHY_LITERAL = new RegExp(String.raw`\bexpect\(\s*(?:-?[\d.]+|true|'[^'\n]*'|"[^"\n]*")\s*\)\s*\.\s*(?:toBeTruthy|toBeDefined|not\s*\.\s*toBeNull)\(\s*\)`);
const SAME_OPERANDS = /\bexpect\(\s*([A-Za-z_$][\w$.]*)\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\(\s*([A-Za-z_$][\w$.]*)\s*\)/;
const EMPTY_STEP = /\btest\.step\(\s*(?:'[^'\n]*'|"[^"\n]*"|`[^`\n]*`)\s*,\s*async\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/;
const WAIT_FOR_TIMEOUT = /\.waitForTimeout\s*\(/;
const FOCUSED_TEST = /\b(?:test|describe)(?:\.describe)?(?:\.serial|\.parallel)?\.only\s*\(/;
const SKIP_CALL = /\btest(?:\.describe)?\.(skip|fixme)\s*\(/;
const SERIAL_CALL = /\btest\.describe\.serial(?:\.only)?\s*\(|\.configure\s*\(\s*\{\s*mode\s*:\s*['"]serial['"]/;
const MODULE_LET = /^(?:export\s+)?(?:let|var)\s+[A-Za-z_$]/;
const TIMERS_PROMISES_IMPORT = /\bfrom\s+['"](?:node:)?timers\/promises['"]|\brequire\(\s*['"](?:node:)?timers\/promises['"]\s*\)/;
const AWAIT_SET_TIMEOUT = /\bawait\s+setTimeout\s*\(/;

function isCommentLine(trimmed: string): boolean {
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

/** Text of a comment line without its markers. */
function commentText(trimmed: string): string {
  return trimmed.replace(/^(?:\/\/+|\/\*+|\*+)/, '').replace(/\*+\/$/, '');
}

function isReasonComment(trimmed: string | undefined): boolean {
  if (trimmed === undefined || !isCommentLine(trimmed)) return false;
  const text = commentText(trimmed);
  return text.replace(/\s/g, '').length >= MIN_REASON_CHARS || ANNOTATION_REASON_PATTERN.test(text);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Previous and next non-blank lines around `index`, trimmed. */
function neighbours(lines: readonly string[], index: number): { previous: string | undefined; next: string | undefined } {
  let previous: string | undefined;
  for (let cursor = index - 1; cursor >= 0; cursor--) {
    const trimmed = lines[cursor]?.trim() ?? '';
    if (trimmed !== '') {
      previous = trimmed;
      break;
    }
  }
  let next: string | undefined;
  for (let cursor = index + 1; cursor < lines.length; cursor++) {
    const trimmed = lines[cursor]?.trim() ?? '';
    if (trimmed !== '') {
      next = trimmed;
      break;
    }
  }
  return { previous, next };
}

/**
 * Heuristic, line-based preview of the TestDrift lint rules for one spec
 * file. It runs without a parser, so it misses constructs that span several
 * lines and can flag text inside strings; the ESLint plugin is authoritative.
 * Input above {@link MAX_SPEC_SCAN_CHARS} is rejected with a {@link ParseError}.
 */
export function scanSpecLite(source: string, options: SpecScanOptions = {}): SpecScanResult {
  if (source.length > MAX_SPEC_SCAN_CHARS) {
    throw new ParseError(`The spec file is larger than the Spec Scan limit of ${String(MAX_SPEC_SCAN_CHARS / 1024)} KB.`, { kind: 'size', path: '$' });
  }
  const helperNames = (options.helperNames ?? DEFAULT_HELPER_NAMES).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
  const helperCall =
    helperNames.length === 0 ? null : new RegExp(String.raw`\bawait\s+(?:${helperNames.map(escapeRegExp).join('|')})\s*\(`);
  const lines = source.split(/\r?\n/);
  const importsTimersPromises = lines.some((line) => line.length <= MAX_SPEC_SCAN_LINE_CHARS && TIMERS_PROMISES_IMPORT.test(line));
  const findings: SpecScanFinding[] = [];
  const skippedLines: number[] = [];

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    if (line.length > MAX_SPEC_SCAN_LINE_CHARS) {
      skippedLines.push(lineNumber);
      return;
    }
    const trimmed = line.trim();
    if (trimmed === '' || isCommentLine(trimmed)) return;
    const add = (rule: SpecScanRule, message: string): void => {
      findings.push({ rule, line: lineNumber, message });
    };

    if (line.includes('new Promise') && line.includes('setTimeout')) {
      add('testdrift/no-sleep-bypass', 'A promise that resolves through setTimeout is a fixed wait. Wait for a condition instead.');
    } else if (importsTimersPromises && AWAIT_SET_TIMEOUT.test(line)) {
      add('testdrift/no-sleep-bypass', 'await setTimeout() from timers/promises is a fixed wait. Wait for a condition instead.');
    } else if (helperCall?.test(line)) {
      add('testdrift/no-sleep-bypass', 'A sleep helper is a fixed wait. Wait for a condition instead.');
    }
    if (WAIT_FOR_TIMEOUT.test(line)) {
      add('playwright/no-wait-for-timeout', 'waitForTimeout() is a fixed wait. Wait for a condition instead.');
    }
    if (line.includes('networkidle')) {
      add('playwright/no-networkidle', '"networkidle" is discouraged. Assert on what the page shows instead.');
    }
    if (FOCUSED_TEST.test(line)) {
      add('playwright/no-focused-test', '.only() runs only this test or group; remove it before committing.');
    }
    if (MODULE_LET.test(line)) {
      add('testdrift/no-module-state', 'Module-level let/var can carry state between tests. (Heuristic: the ESLint rule checks actual writes.)');
    }
    const skip = SKIP_CALL.exec(line);
    if (skip !== null && !ANNOTATION_REASON_PATTERN.test(line.slice(skip.index))) {
      add('playwright/require-annotation-reason', `test.${skip[1] ?? 'skip'}() without a ticket, issue reference, or URL as the reason.`);
    }
    if (SERIAL_CALL.test(line)) {
      const { previous, next } = neighbours(lines, index);
      if (!isReasonComment(previous) && !isReasonComment(next)) {
        add('testdrift/serial-needs-reason', 'Serial mode needs a comment directly above or as its first statement explaining why.');
      }
    }
    if (LITERAL_EXPECT.test(line) || TRUTHY_LITERAL.test(line) || EMPTY_STEP.test(line)) {
      add('testdrift/no-trivial-assertions', 'This assertion or step cannot fail and checks nothing.');
    } else {
      const same = SAME_OPERANDS.exec(line);
      if (same !== null && same[1] === same[2]) {
        add('testdrift/no-trivial-assertions', 'Both sides of this assertion are the same expression.');
      }
    }
  });

  findings.sort((a, b) => a.line - b.line || compareStrings(a.rule, b.rule));
  const notices = ['Heuristic preview: line-based patterns, not a parser. Constructs that span several lines are not detected; the ESLint plugin is authoritative.'];
  if (skippedLines.length > 0) {
    notices.push(`Skipped ${String(skippedLines.length)} line(s) longer than ${String(MAX_SPEC_SCAN_LINE_CHARS)} characters: ${skippedLines.slice(0, 10).join(', ')}${skippedLines.length > 10 ? ', …' : ''}.`);
  }
  return { heuristic: true, findings, notices, linesScanned: lines.length - skippedLines.length };
}
