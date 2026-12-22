// Screenshots, videos, and traces of a report. They are copied next to the
// generated page, or embedded into it on request.
//
// A report is untrusted input and its attachment paths could name any file on
// this machine, which would then end up in a CI artifact. So files are taken
// only from where Playwright puts them: the `data/` folder of an HTML report,
// or, for a JSON report, below the working directory or the report's folder.
// A live run (the reporter) attaches files itself and is not restricted.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AttachmentView, TestDetails } from '@sorevalo/testdrift-core';

export type AttachmentSource =
  | { readonly kind: 'html'; readonly reportDir: string }
  | { readonly kind: 'json'; readonly reportDir: string; readonly allowedDirs: readonly string[] }
  | { readonly kind: 'live' };

export interface PlacedFiles {
  readonly details: readonly TestDetails[];
  readonly copied: number;
  /** Attachments whose file does not exist any more. */
  readonly missing: number;
  /** Attachments outside the allowed folders. */
  readonly refused: number;
}

/** Text attachments up to this size are shown in the page itself. */
const MAX_INLINE_TEXT_BYTES = 200_000;
/** With `embed`, larger images are left out so the page stays openable. */
const MAX_EMBEDDED_BYTES = 8_000_000;
/** Playwright names the files in `data/` after their SHA-1. */
const HTML_DATA_PATH = /^data\/([\w-]+(?:\.[\w-]+)*)$/;

class Refused extends Error {}

function isInside(dir: string, file: string): boolean {
  const relative = path.relative(dir, file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** The real path of an attachment, after resolving links; throws Refused outside the allowed folders. */
async function locate(attachment: string, source: AttachmentSource): Promise<string> {
  if (source.kind === 'live') return realpath(attachment);
  const allowed: string[] = [];
  if (source.kind === 'html') {
    if (!HTML_DATA_PATH.test(attachment)) throw new Refused();
    allowed.push(path.join(source.reportDir, 'data'));
  } else {
    allowed.push(source.reportDir, ...source.allowedDirs);
  }
  const target = path.resolve(source.reportDir, attachment);
  // Checked before the file is touched, and again on the real path.
  if (!allowed.some((dir) => isInside(path.resolve(dir), target))) throw new Refused();
  const file = await realpath(target);
  const realDirs = await Promise.all(allowed.map((dir) => realpath(dir).catch(() => dir)));
  if (!realDirs.some((dir) => isInside(dir, file))) throw new Refused();
  return file;
}

function extensionOf(file: string, contentType: string): string {
  const own = /\.([A-Za-z0-9]{1,8})$/.exec(file)?.[1];
  if (own !== undefined) return own.toLowerCase();
  const known: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'video/webm': 'webm', 'application/zip': 'zip', 'text/plain': 'txt', 'text/html': 'html', 'application/json': 'json', 'application/pdf': 'pdf' };
  return known[contentType.split(';')[0]?.trim() ?? ''] ?? 'bin';
}

export class FilePlacer {
  readonly #sourceOf: (testId: string) => AttachmentSource;
  readonly #outDir: string;
  readonly #embed: boolean;
  readonly #placed = new Map<string, Promise<AttachmentView>>();
  readonly #written = new Set<string>();
  #missing = 0;
  #refused = 0;

  constructor(options: { readonly sourceOf: (testId: string) => AttachmentSource; readonly outDir: string; readonly embed: boolean }) {
    this.#sourceOf = options.sourceOf;
    this.#outDir = options.outDir;
    this.#embed = options.embed;
  }

  async place(details: readonly TestDetails[]): Promise<PlacedFiles> {
    const result: TestDetails[] = [];
    // One test at a time keeps memory and open files low; a report has few attachments per test.
    for (const test of details) {
      const source = this.#sourceOf(test.id);
      const attempts = [];
      for (const attempt of test.attempts) attempts.push({ ...attempt, attachments: await Promise.all(attempt.attachments.map((attachment) => this.#placeOne(attachment, source))) });
      result.push({ ...test, attempts });
    }
    return { details: result, copied: this.#written.size, missing: this.#missing, refused: this.#refused };
  }

  #placeOne(attachment: AttachmentView, source: AttachmentSource): Promise<AttachmentView> {
    if (attachment.path === null) return attachment.base64 === null ? Promise.resolve(attachment) : this.#store(attachment, Buffer.from(attachment.base64, 'base64'));
    // Retries and projects often attach the same file.
    const key = `${source.kind === 'live' ? '' : source.reportDir}\n${attachment.path}\n${attachment.name}\n${attachment.contentType}`;
    const known = this.#placed.get(key);
    if (known !== undefined) return known;
    const placed = this.#placeFile(attachment, attachment.path, source);
    this.#placed.set(key, placed);
    return placed;
  }

  async #placeFile(attachment: AttachmentView, from: string, source: AttachmentSource): Promise<AttachmentView> {
    // Without a file only its name is kept: the path would name a folder of another machine.
    const gone = { ...attachment, path: null, base64: null };
    try {
      const file = await locate(from, source);
      const { size } = await stat(file);
      if (attachment.kind === 'text' && size <= MAX_INLINE_TEXT_BYTES) return { ...attachment, path: null, text: (await readFile(file)).toString('utf8') };
      if (this.#embed) return size <= MAX_EMBEDDED_BYTES ? await this.#store(attachment, await readFile(file)) : gone;
      const named = source.kind === 'html' ? HTML_DATA_PATH.exec(from)?.[1] : undefined;
      const name = named ?? `${createHash('sha1').update(await readFile(file)).digest('hex')}.${extensionOf(file, attachment.contentType)}`;
      if (!this.#written.has(name)) {
        this.#written.add(name);
        await mkdir(path.join(this.#outDir, 'data'), { recursive: true });
        await copyFile(file, path.join(this.#outDir, 'data', name));
      }
      return { ...attachment, path: `data/${name}` };
    } catch (error) {
      if (error instanceof Refused) this.#refused++;
      else this.#missing++;
      return gone;
    }
  }

  /** Writes inline content to a file, or keeps images inline when embedding. */
  async #store(attachment: AttachmentView, content: Buffer): Promise<AttachmentView> {
    if (this.#embed) {
      const keep = attachment.kind === 'image' && content.byteLength <= MAX_EMBEDDED_BYTES;
      return { ...attachment, path: null, base64: keep ? content.toString('base64') : null };
    }
    const name = `${createHash('sha1').update(content).digest('hex')}.${extensionOf(attachment.name, attachment.contentType)}`;
    if (!this.#written.has(name)) {
      this.#written.add(name);
      await mkdir(path.join(this.#outDir, 'data'), { recursive: true });
      await writeFile(path.join(this.#outDir, 'data', name), content);
    }
    return { ...attachment, path: `data/${name}`, base64: null };
  }
}
