// Commands a person can paste into a terminal. File and project names come
// from the report, so they are quoted for a POSIX shell (single quotes also
// work in PowerShell), and characters that Playwright would read as a regular
// expression are escaped.

export interface RerunTarget {
  readonly file: string;
  readonly line: number | null;
  readonly project: string;
}

/** Above this many tests a command names files only; above this many files it uses --last-failed. */
const MAX_TARGETS = 20;

/** Leaves plain words alone and wraps everything else in single quotes. */
export function shellQuote(word: string): string {
  // Control characters could end the command line; no real file or project name has them.
  // eslint-disable-next-line no-control-regex -- the point is to match control characters.
  const clean = word.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
  return /^[\w./:@%+=,-]+$/.test(clean) && !clean.startsWith('-') ? clean : `'${clean.replaceAll("'", "'\\''")}'`;
}

function fileFilter(file: string, line: number | null): string {
  const pattern = file.replace(/[\\^$*+?()[\]{}|]/g, '\\$&');
  return shellQuote(line === null ? pattern : `${pattern}:${String(line)}`);
}

/** `npx playwright test cart.spec.ts:12 --project=chromium` for the given tests. */
export function rerunCommand(targets: readonly RerunTarget[]): string {
  const withLines = [...new Set(targets.map((target) => fileFilter(target.file, target.line)))];
  const files = [...new Set(targets.map((target) => fileFilter(target.file, null)))];
  if (files.length > MAX_TARGETS) return 'npx playwright test --last-failed';
  const filters = withLines.length > MAX_TARGETS ? files : withLines;
  const projects = [...new Set(targets.map((target) => target.project))].filter((project) => project !== '').map((project) => `--project=${shellQuote(project)}`);
  return ['npx playwright test', ...filters, ...projects].join(' ');
}
