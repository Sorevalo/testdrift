// ANSI escape sequences in Playwright's error messages. Colours carry meaning
// there (red and green mark received and expected, reverse video marks the
// characters that differ), so error text keeps its SGR sequences and loses
// every other control character.

// eslint-disable-next-line no-control-regex -- ANSI escape sequences start with ESC.
const ANSI_SEQUENCE = /\u001b\[[0-9;]*[A-Za-z]/g;
// eslint-disable-next-line no-control-regex -- everything except tab, line feed, and ESC.
const OTHER_CONTROLS = /[\u0000-\u0008\u000b-\u001a\u001c-\u001f\u007f-\u009f]/g;
// eslint-disable-next-line no-control-regex -- an ESC that starts no SGR sequence.
const STRAY_ESCAPE = /\u001b(?!\[[0-9;]*m)/g;

/** Removes every ANSI sequence. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_SEQUENCE, '');
}

/** Keeps colour (SGR) sequences, tabs, and line feeds; drops every other control character. */
export function keepColours(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replace(ANSI_SEQUENCE, (sequence) => (sequence.endsWith('m') ? sequence : ''))
    .replace(OTHER_CONTROLS, '')
    .replace(STRAY_ESCAPE, '');
}
