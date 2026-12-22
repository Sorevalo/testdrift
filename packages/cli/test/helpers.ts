// In-memory CliIo, temporary directories, fixture paths, and small builders
// for synthetic Playwright JSON and HTML reports.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import type { CliIo } from '../src/index.js';

export const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.resolve(PACKAGE_DIR, '..', '..');
export const REPORTS_DIR = path.join(REPO_ROOT, 'fixtures', 'reports');
/** Paired `<scenario>.json` + `<scenario>.html` reports of one Playwright run each. */
export const HTML_REPORTS_DIR = path.join(REPO_ROOT, 'fixtures', 'reports-html');

/** Absolute path of one side of a committed HTML fixture pair. */
export function htmlPairPath(name: string, format: 'json' | 'html'): string {
  return path.join(HTML_REPORTS_DIR, `${name}.${format}`);
}

/** Absolute path of a committed report fixture. */
export function fixturePath(name: string): string {
  return path.join(REPORTS_DIR, `${name}.json`);
}

export function fixtureText(name: string): string {
  return readFileSync(fixturePath(name), 'utf8');
}

/** A new empty directory under the OS temporary directory. */
export function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'testdrift-cli-'));
}

export interface FakeIoOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Standard input, as chunks. */
  readonly stdin?: readonly (string | Uint8Array)[];
  readonly stdinIsTTY?: boolean;
  readonly stderrIsTTY?: boolean;
}

export interface FakeIo {
  readonly io: CliIo;
  readonly stdout: () => string;
  readonly stderr: () => string;
  /** How often standard input was opened. */
  readonly stdinOpened: () => number;
}

export function fakeIo(options: FakeIoOptions = {}): FakeIo {
  let stdout = '';
  let stderr = '';
  let opened = 0;
  const chunks = options.stdin ?? [];
  const io: CliIo = {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? {},
    stdin: () => {
      opened++;
      return (async function* stream() {
        await Promise.resolve();
        yield* chunks;
      })();
    },
    stdinIsTTY: options.stdinIsTTY ?? false,
    stderrIsTTY: options.stderrIsTTY ?? false,
    writeStdout: (text) => {
      stdout += text;
      return Promise.resolve();
    },
    writeStderr: (text) => {
      stderr += text;
      return Promise.resolve();
    },
  };
  return { io, stdout: () => stdout, stderr: () => stderr, stdinOpened: () => opened };
}

export interface SyntheticTest {
  readonly title: string;
  readonly file?: string;
  readonly project?: string;
  /** Playwright test status: expected, unexpected, flaky, or skipped. */
  readonly status?: string;
  readonly durationMs?: number;
  /** Attachments of the attempt, in an HTML report. */
  readonly attachments?: readonly { readonly name: string; readonly contentType: string; readonly path: string }[];
  /** Full text of the error, with its stack. */
  readonly error?: string;
}

function resultStatusOf(status: string): string {
  return status === 'unexpected' ? 'failed' : status === 'skipped' ? 'skipped' : 'passed';
}

function errorsOf(test: SyntheticTest): { message: string }[] {
  return test.error === undefined ? [] : [{ message: test.error }];
}

/** A minimal Playwright JSON report with one root suite per file; the first test is on line 1, the next one on line 2. */
export function syntheticReport(tests: readonly SyntheticTest[], config: Readonly<Record<string, unknown>> = {}): string {
  const byFile = new Map<string, unknown[]>();
  tests.forEach((test, index) => {
    const file = test.file ?? 'a.spec.ts';
    const status = test.status ?? 'expected';
    const resultStatus = resultStatusOf(status);
    const specs = byFile.get(file) ?? [];
    specs.push({
      title: test.title,
      tags: [],
      id: `id-${String(index)}`,
      file,
      line: index + 1,
      tests: [
        {
          annotations: [],
          projectName: test.project ?? 'chromium',
          status,
          results: [{ workerIndex: 0, parallelIndex: 0, status: resultStatus, duration: test.durationMs ?? 100, retry: 0, annotations: [], errors: errorsOf(test) }],
        },
      ],
    });
    byFile.set(file, specs);
  });
  return JSON.stringify({
    config: { shard: null, ...config },
    suites: [...byFile].map(([file, specs]) => ({ title: file, file, specs })),
    errors: [],
    stats: { startTime: '2026-01-01T00:00:00.000Z', duration: 1000, expected: 0, skipped: 0, unexpected: 0, flaky: 0 },
  });
}

/**
 * Writes entries as a ZIP archive in the layout of Playwright 1.65.1's HTML
 * reporter (deflate, UTF-8 flag, no comment). Test code only: the CLI and core
 * never use node:zlib.
 */
function playwrightZip(entries: readonly (readonly [name: string, text: string])[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [entryName, text] of entries) {
    const data = Buffer.from(text, 'utf8');
    const name = Buffer.from(entryName, 'ascii');
    const compressed = deflateRawSync(data);
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * The Playwright HTML report of the same run as {@link syntheticReport}: the
 * same test ids, titles, files, projects, and statuses, in a minimal shell
 * around the report's data block.
 */
export function syntheticHtmlReport(tests: readonly SyntheticTest[]): string {
  const byFile = new Map<string, unknown[]>();
  tests.forEach((test, index) => {
    const file = test.file ?? 'a.spec.ts';
    const status = test.status ?? 'expected';
    const duration = test.durationMs ?? 100;
    const fileTests = byFile.get(file) ?? [];
    fileTests.push({
      testId: `id-${String(index)}`,
      title: test.title,
      projectName: test.project ?? 'chromium',
      location: { file, line: index + 1, column: 3 },
      duration,
      annotations: [],
      tags: [],
      outcome: status,
      path: [],
      ok: status !== 'unexpected',
      results: [
        { duration, startTime: '2026-01-01T00:00:00.000Z', retry: 0, steps: [], errors: errorsOf(test), status: resultStatusOf(status), annotations: [], attachments: test.attachments ?? [], workerIndex: 0 },
      ],
    });
    byFile.set(file, fileTests);
  });
  const files = [...byFile].map(([fileName, fileTests], index) => ({ fileId: index.toString(16).padStart(20, '0'), fileName, tests: fileTests }));
  const report = {
    metadata: {},
    startTime: 0,
    duration: 1000,
    files: files.map(({ fileId, fileName }) => ({ fileId, fileName, tests: [], stats: {} })),
    projectNames: ['chromium'],
    stats: { total: tests.length, expected: 0, unexpected: 0, flaky: 0, skipped: 0, ok: true },
    errors: [],
    options: {},
    machines: [],
  };
  const zip = playwrightZip([...files.map((file): [string, string] => [`${file.fileId}.json`, JSON.stringify(file)]), ['report.json', JSON.stringify(report)]]);
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>Playwright Test Report</title></head><body></body></html>\n<template id="playwrightReportBase64">data:application/zip;base64,${zip.toString('base64')}</template>`;
}
