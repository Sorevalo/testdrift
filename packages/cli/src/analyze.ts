// Reads the inputs of a command and runs the shared pipeline.
import { resolve } from 'node:path';
import { DEFAULT_POLICY, MAX_POLICY_CHARS, analyzeReports, parsePolicy, type Analysis } from '@sorevalo/testdrift-core';
import { STDIN_PATH } from './args.js';
import { decodeUtf8, readCapped, readFileCapped, readReportCapped, type InputSource } from './input.js';

/**
 * A UTF-8 policy file with more bytes than this has more than
 * MAX_POLICY_CHARS UTF-16 code units, which core rejects anyway.
 */
const MAX_POLICY_BYTES = MAX_POLICY_CHARS * 3;

export interface AnalyzeInputsOptions {
  readonly cwd: string;
  /** File, HTML report directory, or `-`. */
  readonly report: string;
  readonly baseline: string | undefined;
  readonly policy: string | undefined;
  /** Read steps, attachments, and console output as well. */
  readonly details: boolean;
  readonly stdin: () => AsyncIterable<Uint8Array | string>;
}

export interface AnalyzedInputs {
  readonly analysis: Analysis;
  readonly reportText: string;
}

/** The text of a policy file; undefined when none is given. */
export async function readPolicyText(cwd: string, policy: string | undefined): Promise<string | undefined> {
  if (policy === undefined) return undefined;
  return decodeUtf8(await readFileCapped(resolve(cwd, policy), MAX_POLICY_BYTES, { subject: 'policy', displayPath: policy, limitName: 'the policy size limit' }));
}

/** The text of a baseline report; undefined when none is given. */
export async function readBaselineText(cwd: string, baseline: string | undefined, maxBytes: number): Promise<string | undefined> {
  if (baseline === undefined) return undefined;
  return decodeUtf8(await readReportCapped(resolve(cwd, baseline), maxBytes, { subject: 'baseline report', displayPath: baseline, limitName: 'limits.maxReportBytes' }));
}

export async function analyzeInputs(options: AnalyzeInputsOptions): Promise<AnalyzedInputs> {
  const { cwd, report } = options;
  const policyText = await readPolicyText(cwd, options.policy);
  // The policy decides the report size limit, so it is parsed first.
  const maxBytes = (policyText === undefined ? DEFAULT_POLICY : parsePolicy(policyText)).limits.maxReportBytes;
  const source: InputSource = { subject: 'report', displayPath: report, limitName: 'limits.maxReportBytes' };
  const bytes = report === STDIN_PATH ? await readCapped(options.stdin(), maxBytes, source) : await readReportCapped(resolve(cwd, report), maxBytes, source);
  const reportText = decodeUtf8(bytes);
  const baselineText = await readBaselineText(cwd, options.baseline, maxBytes);
  return { analysis: analyzeReports({ reportText, baselineText, policyText, details: options.details }), reportText };
}
