// What the terminal shows after a report was written: the problems, not the
// list of failures, and where the report is.
import path from 'node:path';
import { formatDuration, rerunCommand } from '@sorevalo/testdrift-core';
import type { WrittenReport } from './write.js';

const PROBLEMS_SHOWN = 5;
const MAX_LINE = 160;

type Color = 'red' | 'yellow' | 'green';

export interface SummaryOptions {
  /** The report's path as the user should type it. */
  readonly path: string;
  readonly paint: (text: string, color: Color) => string;
}

function plural(count: number, singular: string): string {
  return `${String(count)} ${count === 1 ? singular : `${singular}s`}`;
}

/** Titles and errors are untrusted: control characters could move the cursor or fake lines. */
function printable(text: string, max = MAX_LINE): string {
  // eslint-disable-next-line no-control-regex -- the point is to match control characters.
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ');
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function reportSummary(written: WrittenReport, options: SummaryOptions): string {
  const { model } = written;
  const { counts, verdict } = model;
  const color: Color = verdict === 'PASS' ? 'green' : verdict === 'WARN' ? 'yellow' : 'red';
  const totals = [
    counts.failed > 0 ? options.paint(`${String(counts.failed)} failed`, 'red') : null,
    counts.flaky > 0 ? options.paint(`${String(counts.flaky)} flaky`, 'yellow') : null,
    `${String(counts.passed)} passed`,
    counts.skipped > 0 ? `${String(counts.skipped)} skipped` : null,
    `in ${formatDuration(model.run.wallMs)}`,
  ].filter((part) => part !== null);
  const lines = ['', `  ${options.paint(verdict, color)}  ${totals.join(', ')}`];
  const failing = model.problems.filter((problem) => problem.failed.length > 0);
  if (failing.length > 0) {
    lines.push('', `  ${failing.length === 1 ? 'The problem' : `${String(failing.length)} problems`} to fix:`);
    for (const problem of failing.slice(0, PROBLEMS_SHOWN)) {
      const isNew = problem.newFailures !== null && problem.newFailures > 0 ? ' (new)' : '';
      lines.push(`  ${String(problem.failed.length).padStart(4)} ×  ${printable(problem.title)}${isNew}`);
    }
    if (failing.length > PROBLEMS_SHOWN) lines.push(`         and ${String(failing.length - PROBLEMS_SHOWN)} more`);
    const tests = failing.flatMap((problem) => problem.failed).flatMap((index) => model.tests[index] ?? []);
    lines.push('', '  Run the failed tests again:', `    ${printable(rerunCommand(tests.map((test) => ({ file: test.file, line: test.line, project: test.project }))), Infinity)}`);
  }
  lines.push('', `  Report: ${path.normalize(options.path)}`);
  if (written.missing > 0) lines.push(`  ${plural(written.missing, 'attachment')} could not be found and ${written.missing === 1 ? 'is' : 'are'} not in the report.`);
  if (written.refused > 0) lines.push(`  ${plural(written.refused, 'attachment')} outside this folder ${written.refused === 1 ? 'was' : 'were'} not copied.`);
  return `${lines.join('\n')}\n\n`;
}
