/** What kind of input problem a {@link ParseError} describes. */
export type ParseErrorKind = 'syntax' | 'shape' | 'size' | 'policy' | 'container';

/** Where and why an input was rejected. */
export interface ParseErrorDetails {
  readonly kind: ParseErrorKind;
  /**
   * JSON path of the offending value inside one JSON document, for example
   * `$.suites[0].specs[2].title`; `$` for the whole input. Never prefixed with
   * an entry name: see {@link entry}.
   */
  readonly path: string;
  /** Zero-based UTF-16 offset of a JSON syntax error. */
  readonly position?: number;
  /** One-based line of a JSON syntax error. */
  readonly line?: number;
  /** One-based column of a JSON syntax error. */
  readonly column?: number;
  /**
   * For an HTML report: the data entry the error is in or about (`report.json`
   * or `<fileId>.json`). Absent for JSON input and for errors about the
   * container as a whole.
   */
  readonly entry?: string;
}

/**
 * The single error type for rejected input: invalid JSON, a report or policy
 * with the wrong shape, an unreadable HTML report container, or input above a
 * size limit. Its message is stable and engine-independent, so the CLI and the
 * web app show the same text.
 */
export class ParseError extends Error {
  override readonly name = 'ParseError';
  readonly kind: ParseErrorKind;
  readonly path: string;
  readonly position: number | undefined;
  readonly line: number | undefined;
  readonly column: number | undefined;
  /** The HTML report entry the error is in or about; undefined for JSON input and container-level errors. */
  readonly entry: string | undefined;

  constructor(message: string, details: ParseErrorDetails) {
    super(message);
    this.kind = details.kind;
    this.path = details.path;
    this.position = details.position;
    this.line = details.line;
    this.column = details.column;
    this.entry = details.entry;
  }
}
