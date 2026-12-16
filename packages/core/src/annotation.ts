/**
 * What counts as a reason for a skip, fixme, or serial annotation: a ticket key
 * (`ABC-123`), an issue reference (`#123`), or a URL. The pattern has no nested
 * quantifiers, is valid with and without the `u` flag, and has no `g` flag, so
 * `test()` keeps no state between calls.
 *
 * Shared by the ESLint plugin (`playwright/require-annotation-reason`,
 * `testdrift/serial-needs-reason`) and by `scanSpecLite`.
 */
export const ANNOTATION_REASON_PATTERN: RegExp = /[A-Z][A-Z0-9]+-\d+|#\d+|https?:\/\/\S+/;
