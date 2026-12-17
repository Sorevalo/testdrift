// Answers one Worker request: reads the report (sample text or file), applies
// the byte-size guard before reading a file (AGENTS.md §8), runs the shared
// core pipeline, and returns a view or an inline-ready error. Never throws.
import { DEFAULT_POLICY, ParseError, analyzeReports } from '@sorevalo/testdrift-core';
import type { ErrorView, SampleName, SourceView, WorkerRequest, WorkerResponse } from '../protocol.js';
import { buildView } from './view.js';

export interface HandlerContext {
  readonly samples: Readonly<Record<SampleName, string>>;
}

function errorView(error: unknown): ErrorView {
  if (error instanceof ParseError) return { kind: error.kind, message: error.message, path: error.path };
  const detail = error instanceof Error ? error.message : String(error);
  return { kind: 'internal', message: `Unexpected error while analyzing the report: ${detail}`, path: '$' };
}

async function readReport(request: WorkerRequest, context: HandlerContext): Promise<string> {
  if (request.type === 'analyze-sample') return context.samples[request.sample];
  // The web app has no policy editor yet, so the built-in default applies.
  const maxBytes = DEFAULT_POLICY.limits.maxReportBytes;
  const { file } = request;
  if (file.size > maxBytes) {
    throw new ParseError(`The report file is ${String(file.size)} bytes, above limits.maxReportBytes (${String(maxBytes)} bytes).`, {
      kind: 'size',
      path: '$',
    });
  }
  return file.text();
}

export async function handleRequest(request: WorkerRequest, context: HandlerContext): Promise<WorkerResponse> {
  const source: SourceView =
    request.type === 'analyze-sample' ? { kind: 'sample', name: request.sample } : { kind: 'file', name: request.file.name };
  try {
    const reportText = await readReport(request, context);
    const view = buildView(analyzeReports({ reportText }));
    return { type: 'analysis', requestId: request.requestId, source, view };
  } catch (error) {
    return { type: 'error', requestId: request.requestId, source, error: errorView(error) };
  }
}
