// The typed message protocol between the page and the analyzer Worker.
// packages/core parses and judges only inside the Worker (AGENTS.md §1, §8);
// this module imports core types only.
import type { ParseErrorKind, Policy, ReportModel, SpecScanResult, TestDetails } from '@sorevalo/testdrift-core';

/** The bundled examples, in the order the page offers them. */
export const SAMPLE_NAMES = ['broken', 'healthy', 'slow', 'empty'] as const;
export type SampleName = (typeof SAMPLE_NAMES)[number];

export function isSampleName(value: unknown): value is SampleName {
  return typeof value === 'string' && (SAMPLE_NAMES as readonly string[]).includes(value);
}

/** A picked or dropped file, with its path in the folder it came from. */
export interface InputFile {
  /** `playwright-report/data/1a2b.png`, or just the file name. */
  readonly path: string;
  readonly file: File;
}

/** What to open: a bundled example, or files that hold one report or several. */
export type ReportInput = { readonly kind: 'sample'; readonly sample: SampleName } | { readonly kind: 'files'; readonly files: readonly InputFile[] };

/** A policy to validate: the built-in default, the editor's JSON text, or an imported file. */
export type PolicyInput = { readonly kind: 'default' } | { readonly kind: 'text'; readonly text: string } | { readonly kind: 'file'; readonly file: File };

/**
 * The Worker keeps the open report; every request about it is answered from
 * that state. `policyText` is policy JSON as the editor builds it, or null for
 * the built-in default; the Worker validates it with core either way.
 */
export type WorkerRequest =
  /** Opens a report in place of the current one. */
  | { readonly type: 'open'; readonly requestId: number; readonly input: ReportInput; readonly policyText: string | null }
  /** Compares the open report with another one; null removes the baseline. */
  | { readonly type: 'baseline'; readonly requestId: number; readonly input: ReportInput | null; readonly policyText: string | null }
  /** Adds earlier runs: reports, or a history file that the CLI wrote. */
  | { readonly type: 'history'; readonly requestId: number; readonly input: ReportInput; readonly policyText: string | null }
  /** Judges the open report again, after the policy changed. */
  | { readonly type: 'judge'; readonly requestId: number; readonly policyText: string | null }
  /** Errors, steps, and attachments of one test, by its index in the model. */
  | { readonly type: 'details'; readonly requestId: number; readonly report: number; readonly test: number }
  /** The content of an attachment, by its path in the details. */
  | { readonly type: 'attachment'; readonly requestId: number; readonly report: number; readonly test: number; readonly path: string }
  | { readonly type: 'policy'; readonly requestId: number; readonly input: PolicyInput }
  | { readonly type: 'scan-spec'; readonly requestId: number; readonly source: string };

/** Where the open report and what it is compared with came from. */
export interface SourcesView {
  readonly sample: SampleName | null;
  readonly current: string;
  readonly baseline: string | null;
  /** What the app chose or left out, in sentences. */
  readonly notes: readonly string[];
}

/** A rejected input or an unexpected failure, ready to show inline. */
export interface ErrorView {
  readonly kind: ParseErrorKind | 'internal' | 'input';
  readonly message: string;
  /** JSON path of the offending value; null when the problem is not inside a file. */
  readonly path: string | null;
  /** For an HTML report: the data entry the path is in (`report.json`, `<fileId>.json`); null otherwise. */
  readonly entry: string | null;
}

export type WorkerResponse =
  | {
      readonly type: 'report';
      readonly requestId: number;
      /** Changes when another report is opened, so late questions about the previous one are recognized. */
      readonly report: number;
      readonly model: ReportModel;
      readonly sources: SourcesView;
    }
  | { readonly type: 'details'; readonly requestId: number; readonly details: TestDetails }
  /** Null when the files that were opened do not hold the attachment. */
  | { readonly type: 'attachment'; readonly requestId: number; readonly file: Blob | null }
  /** A complete, validated policy and its version 1 file text, ready to download. */
  | { readonly type: 'policy'; readonly requestId: number; readonly policy: Policy; readonly fileText: string }
  | { readonly type: 'spec-scan'; readonly requestId: number; readonly result: SpecScanResult }
  | { readonly type: 'error'; readonly requestId: number; readonly error: ErrorView };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isInputFile(value: unknown): value is InputFile {
  return isRecord(value) && typeof value.path === 'string' && value.file instanceof File;
}

function isReportInput(value: unknown): value is ReportInput {
  if (!isRecord(value)) return false;
  if (value.kind === 'sample') return isSampleName(value.sample);
  return value.kind === 'files' && Array.isArray(value.files) && value.files.every(isInputFile);
}

function isPolicyInput(value: unknown): value is PolicyInput {
  if (!isRecord(value)) return false;
  if (value.kind === 'default') return true;
  if (value.kind === 'text') return typeof value.text === 'string';
  return value.kind === 'file' && value.file instanceof File;
}

function isPolicyText(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

/** Narrows a message that reached the Worker. */
export function isWorkerRequest(value: unknown): value is WorkerRequest {
  if (!isRecord(value) || typeof value.requestId !== 'number') return false;
  switch (value.type) {
    case 'open':
    case 'history':
      return isReportInput(value.input) && isPolicyText(value.policyText);
    case 'baseline':
      return (value.input === null || isReportInput(value.input)) && isPolicyText(value.policyText);
    case 'judge':
      return isPolicyText(value.policyText);
    case 'details':
      return typeof value.report === 'number' && typeof value.test === 'number';
    case 'attachment':
      return typeof value.report === 'number' && typeof value.test === 'number' && typeof value.path === 'string';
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
    case 'report':
      return typeof value.report === 'number' && isRecord(value.model) && isRecord(value.sources);
    case 'details':
      return isRecord(value.details);
    case 'attachment':
      return value.file === null || value.file instanceof Blob;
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
