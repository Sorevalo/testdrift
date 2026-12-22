// Reading reports and policies with a byte-size guard (AGENTS.md §6): a regular
// file's size is checked with fstat before any byte is read, and every read
// also counts bytes, so a file that grows meanwhile, a pipe, or standard input
// can never exceed the limit either. A report path may also name a Playwright
// HTML report directory, which is read through its index.html.
import { open, stat, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { quote } from './args.js';

/** A file that cannot be read or is too large; exit code 2. */
export class InputError extends Error {
  override readonly name = 'InputError';
}

/** Describes what is being read, for messages. */
export interface InputSource {
  /** "report", "baseline report", or "policy". */
  readonly subject: string;
  /** The path as the user wrote it, or "-" for standard input. */
  readonly displayPath: string;
  /** The limit's name in messages, e.g. "limits.maxReportBytes". */
  readonly limitName: string;
}

const READ_CHUNK_BYTES = 1024 * 1024;

function describe(source: InputSource): string {
  return source.displayPath === '-' ? `the ${source.subject} on standard input` : `the ${source.subject} file ${quote(source.displayPath)}`;
}

function tooLarge(source: InputSource, size: string, maxBytes: number): InputError {
  return new InputError(`${capitalize(describe(source))} is ${size} bytes, above ${source.limitName} (${String(maxBytes)} bytes).`);
}

function capitalize(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** Reads a stream to the end, failing as soon as more than `maxBytes` arrived. */
export async function readCapped(stream: AsyncIterable<Uint8Array | string>, maxBytes: number, source: InputSource): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
    total += bytes.byteLength;
    if (total > maxBytes) throw tooLarge(source, `more than ${String(maxBytes)}`, maxBytes);
    chunks.push(bytes);
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

function cannotRead(error: unknown, source: InputSource): InputError {
  const code = errorCode(error);
  const reason =
    code === 'ENOENT'
      ? 'no such file'
      : code === 'EACCES' || code === 'EPERM'
        ? 'permission denied'
        : code === 'EISDIR'
          ? 'it is a directory'
          : (code ?? (error instanceof Error ? error.message : String(error)));
  return new InputError(`Cannot read ${describe(source)}: ${reason}.`);
}

/**
 * Reads a file of at most `maxBytes`. A regular file larger than the limit is
 * rejected from its size before anything is read; other readable files (pipes,
 * process substitution) are read with a running byte count.
 */
export async function readFileCapped(path: string, maxBytes: number, source: InputSource): Promise<Uint8Array> {
  let handle: FileHandle;
  try {
    handle = await open(path, 'r');
  } catch (error) {
    throw cannotRead(error, source);
  }
  try {
    const stats = await handle.stat();
    if (stats.isDirectory()) throw new InputError(`Cannot read ${describe(source)}: it is a directory.`);
    if (stats.isFile() && stats.size > maxBytes) throw tooLarge(source, String(stats.size), maxBytes);
    return await readCapped(handle.createReadStream({ autoClose: false, highWaterMark: READ_CHUNK_BYTES }), maxBytes, source);
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw cannotRead(error, source);
  } finally {
    await handle.close();
  }
}

/** The file Playwright's HTML reporter writes into its output directory. */
export const HTML_REPORT_INDEX = 'index.html';
/** The run that the TestDrift reporter saves next to its own page. */
export const SAVED_RUN = 'report.json';

/** True for an existing file; an unreadable one counts, so that reading it reports the reason. */
export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    return errorCode(error) !== 'ENOENT';
  }
}

async function isDirectory(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isDirectory();
  } catch {
    // Missing or unreadable: readFileCapped reports it with the path as given.
    return false;
  }
}

/** Marks a page as written by TestDrift. */
export const GENERATOR_META = '<meta name="generator" content="TestDrift ';

/** True when the folder holds a page that TestDrift wrote. */
export async function isTestDriftReport(dir: string): Promise<boolean> {
  try {
    const handle = await open(path.join(dir, HTML_REPORT_INDEX), 'r');
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(2000), 0, 2000, 0);
      return buffer.toString('utf8', 0, bytesRead).includes(GENERATOR_META);
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

/**
 * Reads a report or baseline report of at most `maxBytes`. A directory is read
 * as a Playwright HTML report directory, through its index.html; messages then
 * name the user's path joined with index.html. The format of the bytes is
 * detected later, from their content.
 */
export async function readReportCapped(filePath: string, maxBytes: number, source: InputSource): Promise<Uint8Array> {
  if (!(await isDirectory(filePath))) return readFileCapped(filePath, maxBytes, source);
  const indexPath = path.join(filePath, HTML_REPORT_INDEX);
  if (await isTestDriftReport(filePath)) {
    const savedPath = path.join(filePath, SAVED_RUN);
    if (await fileExists(savedPath)) return readFileCapped(savedPath, maxBytes, { ...source, displayPath: path.join(source.displayPath, SAVED_RUN) });
    throw new InputError(`Cannot read the ${source.subject} directory ${quote(source.displayPath)}: it holds a page made by "testdrift report". Pass the Playwright report it was made from.`);
  }
  try {
    await stat(indexPath);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      throw new InputError(
        `Cannot read the ${source.subject} directory ${quote(source.displayPath)}: it has no ${HTML_REPORT_INDEX}. Pass a Playwright HTML report directory or the JSON report file itself.`,
      );
    }
    // Anything else (for example permission denied) is reported for index.html below.
  }
  return readFileCapped(indexPath, maxBytes, { ...source, displayPath: path.join(source.displayPath, HTML_REPORT_INDEX) });
}

/**
 * Decodes UTF-8 like a browser's `File.text()`: a leading byte order mark is
 * dropped and invalid sequences become U+FFFD, so the CLI and the web app see
 * the same text.
 */
export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
