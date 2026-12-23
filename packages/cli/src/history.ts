// The history file of `testdrift report --history` and the reporter: read,
// extend with the current run, and write back.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { EMPTY_HISTORY, addToHistory, parseHistory, renderHistory, type Analysis, type History } from '@sorevalo/testdrift-core';
import { quote } from './args.js';
import { InputError, decodeUtf8, fileExists, readFileCapped } from './input.js';

const MAX_HISTORY_BYTES = 100_000_000;

/** Branch and commit when the report has them, else the given name, if there is one. */
export function runLabel(analysis: Analysis, fallback: string | null): string | null {
  const { branch, commit } = analysis.current.run.info;
  if (branch !== null && commit !== null) return `${branch}@${commit}`;
  return branch ?? commit ?? fallback;
}

/** Adds the analysis to the history at `file`, which is created when it is missing, and returns the new history. */
export async function updateHistory(file: string, displayPath: string, analysis: Analysis, fallbackLabel: string | null): Promise<History> {
  const earlier = (await fileExists(file)) ? parseHistory(decodeUtf8(await readFileCapped(file, MAX_HISTORY_BYTES, { subject: 'history', displayPath, limitName: 'the history size limit' }))) : EMPTY_HISTORY;
  const history = addToHistory(earlier, analysis.current.run, { verdict: analysis.evaluation.verdict, label: runLabel(analysis, fallbackLabel) });
  // Written next to the file and renamed, so an interrupted run never leaves half a history.
  const temporary = `${file}.${String(process.pid)}.tmp`;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(temporary, renderHistory(history), 'utf8');
    await rename(temporary, file);
  } catch (error) {
    throw new InputError(`Cannot write the history file ${quote(displayPath)}: ${error instanceof Error ? error.message : String(error)}.`);
  }
  return history;
}
