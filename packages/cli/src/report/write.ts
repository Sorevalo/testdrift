// Turns an analysis into a report folder. Shared by `testdrift report` and
// the Playwright reporter.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildReportModel, buildTestDetails, findRootDir, type Analysis, type History, type ReportModel } from '@sorevalo/testdrift-core';
import { InputError, SAVED_RUN, isTestDriftReport } from '../input.js';
import { quote } from '../args.js';
import { FilePlacer, type AttachmentSource } from './files.js';
import { renderPage, type ReportTheme } from './page.js';

export interface WriteReportOptions {
  readonly analysis: Analysis;
  readonly title: string;
  readonly history: History | undefined;
  /** Where the attachments of a test may come from, by its identity. */
  readonly sourceOf: (testId: string) => AttachmentSource;
  /** Absolute output folder. */
  readonly outDir: string;
  /** The folder as the user wrote it, for messages. */
  readonly displayDir: string;
  /** Put images into the page instead of a `data/` folder. */
  readonly embed: boolean;
  readonly theme: ReportTheme;
}

export interface WrittenReport {
  readonly model: ReportModel;
  readonly indexPath: string;
  readonly copied: number;
  readonly missing: number;
  readonly refused: number;
}

/**
 * Clears an earlier TestDrift report. A folder with anything else in the
 * places TestDrift writes to is left alone: it could be Playwright's report.
 */
async function prepareFolder(dir: string, displayDir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  const entries = await readdir(dir);
  if (!entries.includes('index.html') && !entries.includes('data')) return;
  if (!(await isTestDriftReport(dir))) throw new InputError(`The folder ${quote(displayDir)} holds another report. Choose an empty folder with --out.`);
  await rm(path.join(dir, 'data'), { recursive: true, force: true });
  await rm(path.join(dir, SAVED_RUN), { force: true });
}

export async function writeReport(options: WriteReportOptions): Promise<WrittenReport> {
  const { analysis, title, history, outDir } = options;
  const model = buildReportModel(analysis, { title, history });
  const { run } = analysis.current;
  const rootDir = findRootDir(run);
  const testById = new Map(run.tests.map((test) => [test.id, test]));
  const details = model.tests.flatMap((view) => {
    const test = testById.get(view.id);
    return test === undefined ? [] : [buildTestDetails(test, rootDir)];
  });
  await prepareFolder(outDir, options.displayDir);
  const placed = await new FilePlacer({ sourceOf: options.sourceOf, outDir, embed: options.embed }).place(details);
  const indexPath = path.join(outDir, 'index.html');
  await writeFile(indexPath, await renderPage({ model, details: placed.details, theme: options.theme }), 'utf8');
  return { model, indexPath, copied: placed.copied, missing: placed.missing, refused: placed.refused };
}
