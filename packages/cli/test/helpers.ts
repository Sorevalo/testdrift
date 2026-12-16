// In-memory CliIo, temporary directories, fixture paths, and a small builder
// for synthetic Playwright JSON reports.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliIo } from '../src/index.js';

export const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.resolve(PACKAGE_DIR, '..', '..');
export const REPORTS_DIR = path.join(REPO_ROOT, 'fixtures', 'reports');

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
}

/** A minimal Playwright JSON report with one root suite per file. */
export function syntheticReport(tests: readonly SyntheticTest[]): string {
  const byFile = new Map<string, unknown[]>();
  tests.forEach((test, index) => {
    const file = test.file ?? 'a.spec.ts';
    const status = test.status ?? 'expected';
    const resultStatus = status === 'unexpected' ? 'failed' : status === 'skipped' ? 'skipped' : 'passed';
    const specs = byFile.get(file) ?? [];
    specs.push({
      title: test.title,
      tags: [],
      id: `id-${String(index)}`,
      file,
      tests: [
        {
          annotations: [],
          projectName: test.project ?? 'chromium',
          status,
          results: [{ workerIndex: 0, parallelIndex: 0, status: resultStatus, duration: test.durationMs ?? 100, retry: 0, annotations: [] }],
        },
      ],
    });
    byFile.set(file, specs);
  });
  return JSON.stringify({
    config: { shard: null },
    suites: [...byFile].map(([file, specs]) => ({ title: file, file, specs })),
    errors: [],
    stats: { startTime: '2026-01-01T00:00:00.000Z', duration: 1000, expected: 0, skipped: 0, unexpected: 0, flaky: 0 },
  });
}
