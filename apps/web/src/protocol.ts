// The typed message protocol between the page and the analyzer Worker.
// packages/core runs only inside the Worker (AGENTS.md §1, §8); this module
// imports core types only, so the main thread never bundles core code.
import type { ParseErrorKind, Policy, RuleId, RuleLevel, SpecScanResult, TestStatus, Verdict } from '@sorevalo/testdrift-core';

/** The bundled single-run samples, in the order the page offers them. */
export const SINGLE_SAMPLES = ['healthy', 'flaky', 'slow', 'empty'] as const;
/** Every bundled sample report: the single-run samples and the compare pair. */
export const SAMPLE_NAMES = [...SINGLE_SAMPLES, 'compare-baseline', 'compare-pr'] as const;
export type SampleName = (typeof SAMPLE_NAMES)[number];

export function isSampleName(value: unknown): value is SampleName {
  return typeof value === 'string' && (SAMPLE_NAMES as readonly string[]).includes(value);
}

/** What the Worker needs from a picked or dropped file (a `File` fits). */
export interface InputFile {
  readonly name: string;
  readonly size: number;
  text(): Promise<string>;
}

/** A report to analyze: a bundled sample or a file the user chose. */
export type ReportInput =
  | { readonly kind: 'sample'; readonly sample: SampleName }
  | { readonly kind: 'file'; readonly file: InputFile };

/** A policy to validate: the built-in default, the editor's JSON text, or an imported file. */
export type PolicyInput =
  | { readonly kind: 'default' }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'file'; readonly file: InputFile };

/**
 * `policyText` is policy JSON as the editor builds it, or null for the
 * built-in default; the Worker validates it with core either way.
 */
export type WorkerRequest =
  | { readonly type: 'analyze'; readonly requestId: number; readonly report: ReportInput; readonly policyText: string | null }
  | {
      readonly type: 'compare';
      readonly requestId: number;
      readonly baseline: ReportInput;
      readonly current: ReportInput;
      readonly policyText: string | null;
    }
  | { readonly type: 'policy'; readonly requestId: number; readonly input: PolicyInput }
  | { readonly type: 'scan-spec'; readonly requestId: number; readonly source: string };

/** Where an analyzed report came from. */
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
  /** For an HTML report: the data entry the path is in (`report.json`, `<fileId>.json`); null otherwise. */
  readonly entry: string | null;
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
  /** Null for an HTML report, which does not record parallel slots. */
  readonly workerRestarts: number | null;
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
  /** Slot and worker of the last attempt; null without attempts. The slot is also null for an HTML report. */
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
  /** Load per parallel slot; null for an HTML report, which does not record parallel slots. */
  readonly workers: readonly WorkerLoadView[] | null;
  /** Every test, in canonical order (file, title path, project, identity). */
  readonly tests: readonly TestRow[];
  /** The PR summary, byte-identical to the CLI's `--format md` output. */
  readonly markdown: string;
}

/** The comparison counts and the P95 change, formatted by core. */
export interface ComparisonSummaryView {
  /** Identities (`spec.id` + project) present in both runs. */
  readonly inBoth: number;
  readonly added: number;
  readonly removed: number;
  readonly newFailures: number;
  readonly newFlaky: number;
  readonly p95BaselineText: string;
  readonly p95CurrentText: string;
  /** Signed P95 change (`+2.3 s`), or `n/a` unless both P95 values are known. */
  readonly p95DeltaText: string;
  /** Signed relative change (`+804.5%`), or null when it is unknown. */
  readonly p95DeltaPctText: string | null;
  readonly minSampleForPercentiles: number;
}

/** How a test changed between the baseline and the PR. */
export type ChangeKind = 'added' | 'removed' | 'status' | 'slower' | 'faster';
/** Pill style of a change: worse, better, or neutral. */
export type ChangeTone = 'FAIL' | 'WARN' | 'PASS' | 'MUTED';

/** One row of the changed-tests table. */
export interface ChangeRow {
  readonly id: string;
  readonly title: string;
  readonly file: string;
  readonly projectName: string;
  readonly kind: ChangeKind;
  /** `added`, `removed`, `passed → failed`, `slower`, or `faster`. */
  readonly change: string;
  readonly tone: ChangeTone;
  /** Status and latency in each run, `—` when the test is not in that run. */
  readonly baselineText: string;
  readonly currentText: string;
  /** Signed latency change, `—` unless the test executed in both runs. */
  readonly deltaText: string;
}

export interface CompareView {
  /** The worse of the PR's own verdict and the comparison rules. */
  readonly verdict: Verdict;
  readonly rules: readonly RuleView[];
  readonly summary: ComparisonSummaryView;
  /** Changed tests in canonical order. */
  readonly changes: readonly ChangeRow[];
  /** The latency change a row needs to be listed as slower or faster (compare.warnOn.p95RegressionMinMs). */
  readonly latencyThresholdText: string;
  /** The PR summary with its compare section, byte-identical to the CLI's `--baseline` output. */
  readonly markdown: string;
}

export type WorkerResponse =
  | { readonly type: 'analysis'; readonly requestId: number; readonly source: SourceView; readonly view: AnalysisView }
  | {
      readonly type: 'comparison';
      readonly requestId: number;
      readonly baseline: SourceView;
      readonly current: SourceView;
      readonly view: CompareView;
    }
  /** A complete, validated policy and its version 1 file text, ready to download. */
  | { readonly type: 'policy'; readonly requestId: number; readonly policy: Policy; readonly fileText: string }
  | { readonly type: 'spec-scan'; readonly requestId: number; readonly result: SpecScanResult }
  | { readonly type: 'error'; readonly requestId: number; readonly error: ErrorView };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isInputFile(value: unknown): value is InputFile {
  return isRecord(value) && typeof value.name === 'string' && typeof value.size === 'number' && typeof value.text === 'function';
}

function isReportInput(value: unknown): value is ReportInput {
  if (!isRecord(value)) return false;
  if (value.kind === 'sample') return isSampleName(value.sample);
  if (value.kind === 'file') return isInputFile(value.file);
  return false;
}

function isPolicyInput(value: unknown): value is PolicyInput {
  if (!isRecord(value)) return false;
  if (value.kind === 'default') return true;
  if (value.kind === 'text') return typeof value.text === 'string';
  if (value.kind === 'file') return isInputFile(value.file);
  return false;
}

function isPolicyText(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

/** Narrows a message that reached the Worker. */
export function isWorkerRequest(value: unknown): value is WorkerRequest {
  if (!isRecord(value) || typeof value.requestId !== 'number') return false;
  switch (value.type) {
    case 'analyze':
      return isReportInput(value.report) && isPolicyText(value.policyText);
    case 'compare':
      return isReportInput(value.baseline) && isReportInput(value.current) && isPolicyText(value.policyText);
    case 'policy':
      return isPolicyInput(value.input);
    case 'scan-spec':
      return typeof value.source === 'string';
    default:
      return false;
  }
}

/** Narrows a message that reached the page. */
export function isWorkerResponse(value: unknown): value is WorkerResponse {
  if (!isRecord(value) || typeof value.requestId !== 'number') return false;
  switch (value.type) {
    case 'analysis':
      return isRecord(value.source) && isRecord(value.view);
    case 'comparison':
      return isRecord(value.baseline) && isRecord(value.current) && isRecord(value.view);
    case 'policy':
      return isRecord(value.policy) && typeof value.fileText === 'string';
    case 'spec-scan':
      return isRecord(value.result);
    case 'error':
      return isRecord(value.error);
    default:
      return false;
  }
}
