// Answers one Worker request with core and never throws: every problem
// becomes an ErrorView that the page shows inline.
// - open / baseline / history / judge change the session, so they run one
//   after another, in the order they were sent;
// - details / attachment read from it;
// - policy: validate the default, the editor's text, or an imported file, and
//   return the complete policy plus its version 1 file text for export;
// - scan-spec: run scanSpecLite (heuristic; the ESLint plugin is authoritative).
import { DEFAULT_POLICY, MAX_POLICY_CHARS, POLICY_SCHEMA, ParseError, parsePolicy, scanSpecLite, type Policy } from '@sorevalo/testdrift-core';
import type { ErrorView, PolicyInput, SampleName, WorkerRequest, WorkerResponse } from '../protocol.js';
import { InputProblem } from './problem.js';
import type { Sample } from './samples.js';
import { Session } from './session.js';

/**
 * A UTF-8 policy file with more bytes than this has more than
 * MAX_POLICY_CHARS UTF-16 code units, which core rejects anyway (as in the CLI).
 */
export const MAX_POLICY_BYTES = MAX_POLICY_CHARS * 3;

/** `$schema` of an exported policy: the published schema's own `$id`. */
export const POLICY_SCHEMA_ID = typeof POLICY_SCHEMA.$id === 'string' ? POLICY_SCHEMA.$id : './testdrift.policy.schema.json';

function errorView(error: unknown): ErrorView {
  if (error instanceof ParseError) return { kind: error.kind, message: error.message, path: error.path, entry: error.entry ?? null };
  if (error instanceof InputProblem) return { kind: 'input', message: error.message, path: null, entry: null };
  return { kind: 'internal', message: `Unexpected error: ${error instanceof Error ? error.message : String(error)}`, path: null, entry: null };
}

async function readPolicy(input: PolicyInput): Promise<Policy> {
  if (input.kind === 'default') return DEFAULT_POLICY;
  if (input.kind === 'text') return parsePolicy(input.text);
  const { file } = input;
  if (file.size > MAX_POLICY_BYTES) {
    throw new ParseError(`The policy file is ${String(file.size)} bytes, above the policy size limit (${String(MAX_POLICY_BYTES)} bytes).`, { kind: 'size', path: '$' });
  }
  return parsePolicy(await file.text());
}

/** A complete version 1 policy file: `$schema`, then every value in core's order. */
export function policyFileText(policy: Policy): string {
  return `${JSON.stringify({ $schema: POLICY_SCHEMA_ID, ...policy }, null, 2)}\n`;
}

const policyOf = (text: string | null): Policy => (text === null ? DEFAULT_POLICY : parsePolicy(text));

export class RequestHandler {
  readonly #session: Session;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(samples: Readonly<Record<SampleName, Sample>>) {
    this.#session = new Session(samples);
  }

  async handle(request: WorkerRequest): Promise<WorkerResponse> {
    try {
      return await this.#respond(request);
    } catch (error) {
      return { type: 'error', requestId: request.requestId, error: errorView(error) };
    }
  }

  async #respond(request: WorkerRequest): Promise<WorkerResponse> {
    const { requestId } = request;
    const session = this.#session;
    switch (request.type) {
      case 'open':
        return { type: 'report', requestId, ...(await this.#inOrder(() => session.open(request.input, policyOf(request.policyText)))) };
      case 'baseline':
        return { type: 'report', requestId, ...(await this.#inOrder(() => session.setBaseline(request.input, policyOf(request.policyText)))) };
      case 'history':
        return { type: 'report', requestId, ...(await this.#inOrder(() => session.addHistory(request.input, policyOf(request.policyText)))) };
      case 'judge':
        return { type: 'report', requestId, ...(await this.#inOrder(() => session.judge(policyOf(request.policyText)))) };
      case 'details':
        return { type: 'details', requestId, details: await session.details(request.report, request.test) };
      case 'attachment':
        return { type: 'attachment', requestId, file: await session.attachment(request.report, request.test, request.path) };
      case 'policy': {
        const policy = await readPolicy(request.input);
        return { type: 'policy', requestId, policy, fileText: policyFileText(policy) };
      }
      case 'scan-spec':
        return { type: 'spec-scan', requestId, result: scanSpecLite(request.source) };
    }
  }

  /** Runs `work` after everything that was queued before it, whether that succeeded or not. */
  #inOrder<T>(work: () => T | Promise<T>): Promise<T> {
    const result = this.#queue.then(work);
    this.#queue = result.catch(() => undefined);
    return result;
  }
}
