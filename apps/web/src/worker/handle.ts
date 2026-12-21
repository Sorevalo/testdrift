// Answers one Worker request with the shared core pipeline and never throws:
// every problem becomes an inline-ready ErrorView with its JSON path.
// - analyze / compare: validate the policy first (it sets the size limit),
//   apply the byte-size guard to each file before reading it (AGENTS.md §8),
//   then run analyzeReports, the same pipeline as the CLI.
// - policy: validate the default, the editor's text, or an imported file, and
//   return the complete policy plus its version 1 file text for export.
// - scan-spec: run scanSpecLite (heuristic; the ESLint plugin is authoritative).
import {
  DEFAULT_POLICY,
  MAX_POLICY_CHARS,
  POLICY_SCHEMA,
  ParseError,
  analyzeReports,
  parsePolicy,
  scanSpecLite,
  type Policy,
} from '@sorevalo/testdrift-core';
import type { ErrorView, InputFile, PolicyInput, ReportInput, SampleName, SourceView, WorkerRequest, WorkerResponse } from '../protocol.js';
import { buildCompareView } from './compare-view.js';
import { buildView } from './view.js';

export interface HandlerContext {
  readonly samples: Readonly<Record<SampleName, string>>;
}

/**
 * A UTF-8 policy file with more bytes than this has more than
 * MAX_POLICY_CHARS UTF-16 code units, which core rejects anyway (as in the CLI).
 */
export const MAX_POLICY_BYTES = MAX_POLICY_CHARS * 3;

/** `$schema` of an exported policy: the published schema's own `$id`. */
export const POLICY_SCHEMA_ID = typeof POLICY_SCHEMA.$id === 'string' ? POLICY_SCHEMA.$id : './testdrift.policy.schema.json';

function errorView(error: unknown): ErrorView {
  if (error instanceof ParseError) return { kind: error.kind, message: error.message, path: error.path, entry: error.entry ?? null };
  const detail = error instanceof Error ? error.message : String(error);
  return { kind: 'internal', message: `Unexpected error: ${detail}`, path: '$', entry: null };
}

function sizeError(subject: string, size: number, limitName: string, maxBytes: number): ParseError {
  return new ParseError(`The ${subject} file is ${String(size)} bytes, above ${limitName} (${String(maxBytes)} bytes).`, { kind: 'size', path: '$' });
}

/** Reads a file after checking its byte size, so an oversized file is never read. */
async function readCapped(file: InputFile, maxBytes: number, subject: string, limitName: string): Promise<string> {
  if (file.size > maxBytes) throw sizeError(subject, file.size, limitName, maxBytes);
  return file.text();
}

function sourceOf(input: ReportInput): SourceView {
  return input.kind === 'sample' ? { kind: 'sample', name: input.sample } : { kind: 'file', name: input.file.name };
}

function readReport(input: ReportInput, context: HandlerContext, policy: Policy, subject: string): Promise<string> {
  if (input.kind === 'sample') return Promise.resolve(context.samples[input.sample]);
  return readCapped(input.file, policy.limits.maxReportBytes, subject, 'limits.maxReportBytes');
}

async function readPolicy(input: PolicyInput): Promise<Policy> {
  switch (input.kind) {
    case 'default':
      return DEFAULT_POLICY;
    case 'text':
      return parsePolicy(input.text);
    case 'file':
      return parsePolicy(await readCapped(input.file, MAX_POLICY_BYTES, 'policy', 'the policy size limit'));
  }
}

/** A complete version 1 policy file: `$schema`, then every value in core's order. */
export function policyFileText(policy: Policy): string {
  return `${JSON.stringify({ $schema: POLICY_SCHEMA_ID, ...policy }, null, 2)}\n`;
}

async function respond(request: WorkerRequest, context: HandlerContext): Promise<WorkerResponse> {
  const { requestId } = request;
  switch (request.type) {
    case 'analyze': {
      const policy = request.policyText === null ? DEFAULT_POLICY : parsePolicy(request.policyText);
      const reportText = await readReport(request.report, context, policy, 'report');
      const analysis = analyzeReports({ reportText, policyText: request.policyText ?? undefined });
      return { type: 'analysis', requestId, source: sourceOf(request.report), view: buildView(analysis) };
    }
    case 'compare': {
      const policy = request.policyText === null ? DEFAULT_POLICY : parsePolicy(request.policyText);
      const baselineText = await readReport(request.baseline, context, policy, 'baseline report');
      const reportText = await readReport(request.current, context, policy, 'report');
      const analysis = analyzeReports({ reportText, baselineText, policyText: request.policyText ?? undefined });
      return {
        type: 'comparison',
        requestId,
        baseline: sourceOf(request.baseline),
        current: sourceOf(request.current),
        view: buildCompareView(analysis),
      };
    }
    case 'policy': {
      const policy = await readPolicy(request.input);
      return { type: 'policy', requestId, policy, fileText: policyFileText(policy) };
    }
    case 'scan-spec':
      return { type: 'spec-scan', requestId, result: scanSpecLite(request.source) };
  }
}

export async function handleRequest(request: WorkerRequest, context: HandlerContext): Promise<WorkerResponse> {
  try {
    return await respond(request, context);
  } catch (error) {
    return { type: 'error', requestId: request.requestId, error: errorView(error) };
  }
}
