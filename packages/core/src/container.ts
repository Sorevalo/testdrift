// Shared helpers for the HTML report container: the error constructor and the
// callback type the decoders use to reject input.
import { ParseError } from './errors.js';

/** Rejects the input with a detail; never returns. */
export type Fail = (detail: string) => never;

/**
 * A `container` {@link ParseError}: "Invalid HTML report: <detail>." with path
 * `$`, and the entry name when the problem concerns one entry.
 * @param subject what is being parsed ("report", "baseline report")
 */
export function containerError(subject: string, detail: string, entry?: string): ParseError {
  const message = `Invalid HTML ${subject}: ${detail}.`;
  return new ParseError(message, entry === undefined ? { kind: 'container', path: '$' } : { kind: 'container', path: '$', entry });
}

/** A {@link Fail} that throws {@link containerError}. */
export function containerFail(subject: string, entry?: string): Fail {
  return (detail) => {
    throw containerError(subject, detail, entry);
  };
}
