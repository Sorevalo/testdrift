// The typed message protocol between the page and the analyzer Worker.
// packages/core runs only inside the Worker (AGENTS.md §1, §8); this module
// imports core types only, so the main thread never bundles core code.
import type { ParseErrorKind, RuleId, RuleLevel, TestStatus, Verdict } from '@sorevalo/testdrift-core';

/** The bundled sample reports, in the order the page offers them. */
export const SAMPLE_NAMES = ['healthy', 'flaky', 'slow', 'empty'] as const;
export type SampleName = (typeof SAMPLE_NAMES)[number];

export function isSampleName(value: unknown): value is SampleName {
  return typeof value === 'string' && (SAMPLE_NAMES as readonly string[]).includes(value);
}

/** What the Worker needs from a picked or dropped file (a `File` fits). */
export interface ReportFile {
  readonly name: string;
  readonly size: number;
  text(): Promise<string>;
}

export type WorkerRequest =
  | { readonly type: 'analyze-sample'; readonly requestId: number; readonly sample: SampleName }
  | { readonly type: 'analyze-file'; readonly requestId: number; readonly file: ReportFile };

/** Where the analyzed report came from. */
export interface SourceView {
  readonly kind: 'sample' | 'file';
  readonly name: string;
}

/** A rejected input or an unexpected failure, ready to show inline. */
export interface ErrorView {
  readonly kind: ParseErrorKind | 'internal';
  readonly message: string;
  /** JSON path of the offending value; `$` for the whole input. */
  readonly path: string;
}

export interface RuleView {
  readonly id: RuleId;
  readonly level: RuleLevel;
  readonly message: string;
  /** Labels of the listed offending tests. */
  readonly tests: readonly string[];
  readonly moreTests: number;
}

export interface MetricsView {
  readonly total: number;
  readonly executed: number;
  readonly passed: number;
  readonly failed: number;
  readonly flaky: number;
  readonly skipped: number;
  readonly skippedWithoutReason: number;
  readonly workerRestarts: number;
  readonly minSampleForPercentiles: number;
  readonly percentilesAvailable: boolean;
  readonly retriedShareText: string;
  readonly p50Text: string;
  readonly p95Text: string;
  readonly ciTimeText: string;
}

export interface WorkerLoadView {
  readonly parallelIndex: number;
  readonly latencyMs: number;
  readonly latencyText: string;
  readonly tests: number;
}

/** One row of the diagnostics table. */
export interface TestRow {
  readonly id: string;
  /** Describe titles and the test title, joined with ` › `. */
  readonly title: string;
  readonly file: string;
  readonly projectName: string;
  readonly status: TestStatus;
  readonly tags: readonly string[];
  /** Latency (last attempt); null for skipped tests. */
  readonly latencyMs: number | null;
  readonly latencyText: string;
  readonly attempts: number;
  /** Slot and worker of the last attempt; null without attempts. */
  readonly parallelIndex: number | null;
  readonly workerIndex: number | null;
  /** Flaky in this run (AGENTS.md §7.2), the same test the flaky metric counts. */
  readonly flakyInRun: boolean;
  readonly skippedWithoutReason: boolean;
  readonly detail: string;
}

export interface AnalysisView {
  readonly verdict: Verdict;
  readonly rules: readonly RuleView[];
  readonly metrics: MetricsView;
  readonly workers: readonly WorkerLoadView[];
  /** Every test, in canonical order (file, title path, project, identity). */
  readonly tests: readonly TestRow[];
  /** The PR summary, byte-identical to the CLI's `--format md` output. */
  readonly markdown: string;
}

export type WorkerResponse =
  | { readonly type: 'analysis'; readonly requestId: number; readonly source: SourceView; readonly view: AnalysisView }
  | { readonly type: 'error'; readonly requestId: number; readonly source: SourceView; readonly error: ErrorView };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isReportFile(value: unknown): value is ReportFile {
  return isRecord(value) && typeof value.name === 'string' && typeof value.size === 'number' && typeof value.text === 'function';
}

/** Narrows a message that reached the Worker. */
export function isWorkerRequest(value: unknown): value is WorkerRequest {
  if (!isRecord(value) || typeof value.requestId !== 'number') return false;
  if (value.type === 'analyze-sample') return isSampleName(value.sample);
  if (value.type === 'analyze-file') return isReportFile(value.file);
  return false;
}

/** Narrows a message that reached the page. */
export function isWorkerResponse(value: unknown): value is WorkerResponse {
  return (
    isRecord(value) &&
    typeof value.requestId === 'number' &&
    isRecord(value.source) &&
    ((value.type === 'analysis' && isRecord(value.view)) || (value.type === 'error' && isRecord(value.error)))
  );
}
