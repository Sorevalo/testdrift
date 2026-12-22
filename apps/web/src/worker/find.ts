// Finds the reports in what was dropped: one file, a report folder, the ZIP
// file of a CI artifact, or several of those at once.
import { ParseError, detectReportFormat } from '@sorevalo/testdrift-core';
import type { InputFile } from '../protocol.js';
import { readArchive } from './archive.js';
import { InputProblem } from './problem.js';

/** A file on disk or inside an archive. */
export interface BundleFile {
  /** With `/` between folders; a file in an archive starts with the archive's name. */
  readonly path: string;
  readonly size: number;
  read(): Promise<Blob>;
}

export interface FoundReport {
  readonly name: string;
  readonly text: string;
  readonly attachments: AttachmentFiles;
}

export interface Found {
  readonly reports: readonly FoundReport[];
  /** Files that `testdrift report --history` wrote. */
  readonly histories: readonly { readonly name: string; readonly text: string }[];
  /** What was left out and why, in sentences. */
  readonly notes: readonly string[];
}

export const NOTHING_FOUND = 'There is no Playwright report in these files. Open the playwright-report folder, its index.html, a JSON report (--reporter=json), or the ZIP file from your CI.';

/** Folders that hold a report's own files, a trace viewer, or somebody else's code, never a report. */
const SKIPPED_FOLDERS = new Set(['data', 'trace', 'node_modules', '__MACOSX']);
const MAX_CANDIDATES = 300;
const MAX_NOTES = 5;
/** Written by packages/cli/src/report/page.ts. */
const TESTDRIFT_PAGE = '<meta name="generator" content="TestDrift ';

function folderOf(path: string): string {
  const at = path.lastIndexOf('/');
  return at === -1 ? '' : path.slice(0, at + 1);
}

/** Finds an attachment of a report among the files that were opened with it. */
export class AttachmentFiles {
  readonly #folder: string;
  readonly #byPath: ReadonlyMap<string, BundleFile>;
  readonly #byName = new Map<string, BundleFile[]>();

  constructor(files: readonly BundleFile[], reportPath: string) {
    this.#folder = folderOf(reportPath);
    this.#byPath = new Map(files.map((file) => [file.path, file]));
    for (const file of files) {
      const name = file.path.slice(file.path.lastIndexOf('/') + 1);
      const same = this.#byName.get(name);
      if (same === undefined) this.#byName.set(name, [file]);
      else same.push(file);
    }
  }

  find(path: string): BundleFile | null {
    const wanted = path.replaceAll('\\', '/');
    const beside = this.#byPath.get(`${this.#folder}${wanted}`);
    if (beside !== undefined) return beside;
    // A JSON report has absolute paths of the machine it ran on. The file with
    // the longest common ending is meant, if folder and name agree at least.
    const segments = wanted.split('/');
    let best: { readonly file: BundleFile; readonly length: number } | null = null;
    let tie = false;
    for (const file of this.#byName.get(segments.at(-1) ?? '') ?? []) {
      const other = file.path.split('/');
      let length = 0;
      while (length < segments.length && length < other.length && segments.at(-1 - length) === other.at(-1 - length)) length++;
      if (best === null || length > best.length) {
        best = { file, length };
        tie = false;
      } else if (length === best.length) tie = true;
    }
    return best !== null && best.length >= 2 && !tie ? best.file : null;
  }
}

/** A name that a person recognizes: the folder of an `index.html`, else the file. */
export function reportName(path: string): string {
  return /\/index\.html?$/i.test(path) ? path.slice(0, path.lastIndexOf('/')) : path;
}

function isHistory(text: string): boolean {
  return text.startsWith('{"version":1,"tests":[');
}

type Content = 'report' | 'history' | 'page' | 'other';

/** Tells what a candidate file is without parsing it; core reports the problems of a real report later. */
function contentOf(path: string, text: string): Content {
  if (isHistory(text)) return 'history';
  if (/\.json$/i.test(path)) return /"suites"\s*:/.test(text) && /"stats"\s*:/.test(text) ? 'report' : 'other';
  if (text.slice(0, 4000).includes(TESTDRIFT_PAGE)) return 'page';
  try {
    return detectReportFormat(text) === 'html' ? 'report' : 'other';
  } catch (error) {
    // A Playwright HTML report of a version that core does not read: let core say so.
    if (error instanceof ParseError) return 'report';
    throw error;
  }
}

function isCandidate(path: string): boolean {
  const folders = path.split('/').slice(0, -1);
  return /\.(?:html?|json)$/i.test(path) && !folders.some((folder) => SKIPPED_FOLDERS.has(folder) || folder.startsWith('.'));
}

/** Reports come first when they are not nested deeply, and `index.html` before anything beside it. */
function byPromise(a: BundleFile, b: BundleFile): number {
  const depth = (file: BundleFile): number => file.path.split('/').length;
  const index = (file: BundleFile): number => (/(?:^|\/)index\.html?$/i.test(file.path) ? 0 : 1);
  return depth(a) - depth(b) || index(a) - index(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function isArchive(path: string): boolean {
  const folders = path.split('/').slice(0, -1);
  return /\.zip$/i.test(path) && !/(?:^|\/)trace\.zip$/i.test(path) && !folders.some((folder) => SKIPPED_FOLDERS.has(folder));
}

/** The files of an archive, or why it is not one to open here. */
async function unpack(file: BundleFile): Promise<BundleFile[]> {
  const entries = await readArchive(await file.read(), file.path);
  if (entries.some((entry) => entry.path === 'report.jsonl')) {
    throw new InputProblem(`${file.path} is a blob report. Join the blob reports with "npx playwright merge-reports --reporter=html", then open the playwright-report folder.`);
  }
  if (entries.some((entry) => /(?:^|\/)[\w-]*trace\.trace$/.test(entry.path))) {
    throw new InputProblem(`${file.path} is a trace, not a report. Open it with "npx playwright show-trace ${file.path}".`);
  }
  return entries.map((entry) => ({ ...entry, path: `${file.path}/${entry.path}` }));
}

function sizeProblem(subject: string, size: number, maxBytes: number): ParseError {
  return new ParseError(`The ${subject} file is ${String(size)} bytes, above limits.maxReportBytes (${String(maxBytes)} bytes).`, { kind: 'size', path: '$' });
}

const PAGE_PROBLEM = 'is a page that TestDrift made from a Playwright report. It opens in the browser on its own; here, open the Playwright report.';

/**
 * @param subject what the files are for, for messages ("report", "baseline report")
 * @param maxBytes limit for one report file, checked before it is read
 */
export async function findReports(inputs: readonly InputFile[], maxBytes: number, subject: string): Promise<Found> {
  const picked: BundleFile[] = inputs.map(({ path, file }) => ({ path: path.replace(/^\/+/, ''), size: file.size, read: () => Promise.resolve(file) }));
  const [only] = picked;
  if (only !== undefined && picked.length === 1 && !isArchive(only.path)) {
    // Exactly this file is meant, so its own problems are reported in full.
    if (only.size > maxBytes) throw sizeProblem(subject, only.size, maxBytes);
    const text = await (await only.read()).text();
    if (isHistory(text)) return { reports: [], histories: [{ name: only.path, text }], notes: [] };
    if (text.slice(0, 4000).includes(TESTDRIFT_PAGE)) throw new InputProblem(`${only.path} ${PAGE_PROBLEM}`);
    return { reports: [{ name: reportName(only.path), text, attachments: new AttachmentFiles(picked, only.path) }], histories: [], notes: [] };
  }

  const notes: string[] = [];
  const files: BundleFile[] = [];
  for (const file of picked) {
    if (!isArchive(file.path)) {
      files.push(file);
      continue;
    }
    try {
      files.push(...(await unpack(file)));
    } catch (error) {
      if (!(error instanceof InputProblem) || picked.length === 1) throw error;
      notes.push(error.message);
    }
  }

  const reports: FoundReport[] = [];
  const histories: { name: string; text: string }[] = [];
  const candidates = files.filter((file) => isCandidate(file.path)).sort(byPromise);
  if (candidates.length > MAX_CANDIDATES) notes.push(`Only the first ${String(MAX_CANDIDATES)} of ${String(candidates.length)} files were searched for reports.`);
  for (const file of candidates.slice(0, MAX_CANDIDATES)) {
    if (file.size > maxBytes) {
      notes.push(`${file.path} was left out: ${sizeProblem(subject, file.size, maxBytes).message}`);
      continue;
    }
    const text = await (await file.read()).text();
    const content = contentOf(file.path, text);
    if (content === 'report') reports.push({ name: reportName(file.path), text, attachments: new AttachmentFiles(files, file.path) });
    else if (content === 'history') histories.push({ name: file.path, text });
  }
  if (reports.length === 0 && histories.length === 0) throw new InputProblem([NOTHING_FOUND, ...notes.slice(0, MAX_NOTES)].join(' '));
  return { reports, histories, notes: notes.slice(0, MAX_NOTES) };
}
