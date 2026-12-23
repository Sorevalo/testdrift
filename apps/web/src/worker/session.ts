// The open report. The page asks for a model, then for the details of single
// tests; this keeps the parsed runs in between, so a changed policy or an
// added baseline does not read the files again.
import {
  EMPTY_HISTORY,
  ParseError,
  addToHistory,
  analyzeRuns,
  buildReportModel,
  buildTestDetails,
  findRootDir,
  groupReports,
  mergeHistories,
  mergeRuns,
  parseHistory,
  parseReport,
  type AttachmentView,
  type History,
  type PlaywrightRun,
  type Policy,
  type ReportModel,
  type TestCase,
  type TestDetails,
} from '@sorevalo/testdrift-core';
import type { InputFile, ReportInput, SampleName, SourcesView } from '../protocol.js';
import { AttachmentFiles, findReports, type FoundReport } from './find.js';
import { InputProblem } from './problem.js';
import type { Sample } from './samples.js';

/** Text attachments up to this size are shown in the page, as in a generated report. */
const MAX_INLINE_TEXT_BYTES = 200_000;
/** The same run written in two formats starts within the same second. */
const SAME_RUN_MS = 1000;
/** What a browser may show in place; everything else is only offered as a download. */
const SHOWN_TYPES = /^(?:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)|video\/(?:webm|mp4))$/;

interface OpenRun {
  readonly name: string;
  /** Shown in the history when the report names no commit. */
  readonly label: string;
  readonly run: PlaywrightRun;
  /** The files that came with the report of a test. */
  readonly attachmentsOf: ReadonlyMap<string, AttachmentFiles>;
}

interface Current extends OpenRun {
  readonly sample: SampleName | null;
  readonly rootDir: string | null;
  readonly testById: ReadonlyMap<string, TestCase>;
}

interface Parsed {
  readonly found: FoundReport;
  readonly run: PlaywrightRun;
}

export interface SessionReport {
  readonly report: number;
  readonly model: ReportModel;
  readonly sources: SourcesView;
}

const count = (value: number, noun: string): string => `${String(value)} ${value === 1 ? noun : `${noun}s`}`;

/** Names the reports without tests, in case they were meant to have some. */
function emptyNote(reports: readonly Parsed[]): readonly string[] {
  const names = reports.filter(({ run }) => run.tests.length === 0).map(({ found }) => found.name);
  if (names.length === 0) return [];
  const list = names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1) ?? ''}`;
  return [`${list} ${names.length === 1 ? 'has' : 'have'} no tests.`];
}

function openRun(parts: readonly Parsed[], label?: string): OpenRun {
  const run = mergeRuns(parts.map((part) => part.run));
  const attachmentsOf = new Map<string, AttachmentFiles>();
  // mergeRuns keeps the order of reports and tests, and may rename identities.
  let at = 0;
  for (const part of parts) {
    for (let index = 0; index < part.run.tests.length; index++) {
      const test = run.tests[at++];
      if (test !== undefined) attachmentsOf.set(test.id, part.found.attachments);
    }
  }
  const [first] = parts;
  const name = first === undefined ? '' : parts.length === 1 ? first.found.name : `${first.found.name} and ${count(parts.length - 1, 'more report')}`;
  return { name, label: label ?? name, run, attachmentsOf };
}

/** Commit data when the report has it, as `testdrift report --history` writes it. */
function historyLabel({ run, label }: OpenRun): string {
  const { branch, commit } = run.info;
  if (branch !== null && commit !== null) return `${branch}@${commit}`;
  return branch ?? commit ?? label;
}

interface Read {
  /** Runs oldest first, each from one report or several. */
  readonly runs: readonly (readonly Parsed[])[];
  /** Whether the reports were read with steps and attachments. */
  readonly detailed: boolean;
  readonly recorded: History;
  readonly notes: readonly string[];
}

/** @param details read a single report in full at once; of several it is not known yet which one will be open */
async function readInput(files: readonly InputFile[], policy: Policy, subject: string, details = false): Promise<Read> {
  const { maxReportBytes } = policy.limits;
  const found = await findReports(files, maxReportBytes, subject);
  const notes = [...found.notes];
  const recorded = found.histories.reduce((history, file) => mergeHistories(history, parseHistory(file.text)), EMPTY_HISTORY);

  const detailed = details && found.reports.length === 1;
  const byRun = new Map<PlaywrightRun, Parsed>();
  for (const report of found.reports) {
    try {
      const run = parseReport(report.text, { maxReportBytes, subject, details: detailed });
      byRun.set(run, { found: report, run });
    } catch (error) {
      if (!(error instanceof ParseError) || found.reports.length === 1) throw error;
      notes.push(`${report.name} was left out: ${error.message}`);
    }
  }
  if (found.reports.length > 0 && byRun.size === 0) throw new InputProblem(notes.join(' '));

  const runs: (readonly Parsed[])[] = [];
  for (const group of groupReports([...byRun.keys()])) {
    const parts = group.flatMap((run) => byRun.get(run) ?? []);
    const [previous, start] = [runs.at(-1), parts[0]?.run.info.startMs ?? null];
    const before = previous?.[0]?.run.info.startMs ?? null;
    // One run with a JSON and an HTML report: the HTML report knows more.
    if (previous !== undefined && start !== null && before !== null && Math.abs(start - before) <= SAME_RUN_MS) {
      const keepNew = previous[0]?.run.format === 'json' && parts[0]?.run.format === 'html';
      if (keepNew) runs[runs.length - 1] = parts;
      const [kept, dropped] = keepNew ? [parts, previous] : [previous, parts];
      notes.push(`${dropped[0]?.found.name ?? ''} is the same run as ${kept[0]?.found.name ?? ''}, so it was left out.`);
      continue;
    }
    runs.push(parts);
  }
  return { runs, detailed, recorded, notes };
}

export class Session {
  readonly #samples: Readonly<Record<SampleName, Sample>>;
  #id = 0;
  #current: Current | null = null;
  #baseline: OpenRun | null = null;
  /** Earlier runs that were opened as reports; their verdict depends on the policy. */
  #earlier: readonly OpenRun[] = [];
  /** Earlier runs from history files. */
  #recorded: History = EMPTY_HISTORY;
  #notes: readonly string[] = [];
  /** Tests in the order of the last model. */
  #testIds: readonly string[] = [];

  constructor(samples: Readonly<Record<SampleName, Sample>>) {
    this.#samples = samples;
  }

  async open(input: ReportInput, policy: Policy): Promise<SessionReport> {
    if (input.kind === 'sample') return this.#openSample(input.sample, policy);
    const { runs, detailed, recorded, notes } = await readInput(input.files, policy, 'report', true);
    const newest = runs.at(-1);
    if (newest === undefined) throw new InputProblem('This is a history file. Open a report first, then add the file in the History view.');
    const inFull = ({ found }: Parsed): Parsed => ({ found, run: parseReport(found.text, { maxReportBytes: policy.limits.maxReportBytes, subject: 'report', details: true }) });
    const parts = detailed ? newest : newest.map(inFull);
    const earlier = runs.slice(0, -1).map((group) => openRun(group));
    const about = [...notes];
    // An open run without tests says so itself.
    if (newest.some(({ run }) => run.tests.length > 0)) about.unshift(...emptyNote(runs.flat()));
    if (parts.length > 1) about.unshift(`${count(parts.length, 'report')} without a common test are shown as one run.`);
    const previous = earlier.at(-1);
    if (previous !== undefined) about.unshift(`The newest of ${count(runs.length, 'run')} is open, compared with the one before it.`);
    this.#replace(openRun(parts), null, previous ?? null, earlier, recorded, about);
    return this.judge(policy);
  }

  #openSample(name: SampleName, policy: Policy): SessionReport {
    const sample = this.#samples[name];
    const read = (title: string, text: string, details: boolean): OpenRun =>
      openRun([{ found: { name: title, text, attachments: new AttachmentFiles(sample.files ?? [], '') }, run: parseReport(text, { maxReportBytes: Math.max(policy.limits.maxReportBytes, text.length), details }) }], title.split(', ').at(-1));
    const baseline = sample.baseline === undefined ? null : read(sample.baseline.name, sample.baseline.report, false);
    this.#replace(read(sample.name, sample.report, true), name, baseline, [], sample.history === undefined ? EMPTY_HISTORY : parseHistory(sample.history), []);
    return this.judge(policy);
  }

  #replace(opened: OpenRun, sample: SampleName | null, baseline: OpenRun | null, earlier: readonly OpenRun[], recorded: History, notes: readonly string[]): void {
    this.#id += 1;
    this.#current = { ...opened, sample, rootDir: findRootDir(opened.run), testById: new Map(opened.run.tests.map((test) => [test.id, test])) };
    this.#baseline = baseline;
    this.#earlier = earlier;
    this.#recorded = recorded;
    this.#notes = notes;
  }

  async setBaseline(input: ReportInput | null, policy: Policy): Promise<SessionReport> {
    this.#open();
    if (input === null) {
      this.#baseline = null;
      this.#notes = [];
      return this.judge(policy);
    }
    if (input.kind === 'sample') throw new InputProblem('An example cannot be a baseline.');
    const { runs, notes } = await readInput(input.files, policy, 'baseline report');
    const newest = runs.at(-1);
    if (newest === undefined) throw new InputProblem('This is a history file, not a report. Add it in the History view.');
    this.#baseline = openRun(newest);
    this.#notes = runs.length > 1 ? [`The newest of ${count(runs.length, 'run')} is the baseline.`, ...notes] : notes;
    return this.judge(policy);
  }

  async addHistory(input: ReportInput, policy: Policy): Promise<SessionReport> {
    const { run } = this.#open();
    if (input.kind === 'sample') throw new InputProblem('An example has no place in a history.');
    const { runs, recorded, notes } = await readInput(input.files, policy, 'report');
    const start = run.info.startMs;
    const added = runs.map((group) => openRun(group));
    const startsBefore = (other: number | null): boolean => start === null || other === null || other < start;
    const earlier = added.filter((entry) => startsBefore(entry.run.info.startMs));
    const recordedEarlier = recorded.runs.filter((entry) => startsBefore(entry.startMs));
    if (earlier.length + recordedEarlier.length === 0) throw new InputProblem('These runs are not older than the open one. Open the newest report, then add the earlier ones here.');
    const later = added.length - earlier.length + (recorded.runs.length - recordedEarlier.length);
    this.#earlier = [...this.#earlier, ...earlier];
    this.#recorded = mergeHistories(this.#recorded, { runs: recordedEarlier });
    // A history file normally ends with the run that is open.
    this.#notes = later > 0 && added.length > 0 ? [`${count(later, 'run')} not older than the open one ${later === 1 ? 'was' : 'were'} left out.`, ...notes] : notes;
    return this.judge(policy);
  }

  /** The model of the open report under a policy. */
  judge(policy: Policy): SessionReport {
    const current = this.#open();
    const analysis = analyzeRuns(current.run, this.#baseline?.run ?? null, policy);
    const start = current.run.info.startMs;
    const past = this.#earlier.reduce(
      (history, entry) => addToHistory(history, entry.run, { verdict: analyzeRuns(entry.run, null, policy).evaluation.verdict, label: historyLabel(entry) }),
      this.#recorded,
    );
    const before = past.runs.filter((run) => start === null || run.startMs === null || run.startMs < start);
    const history = addToHistory({ runs: before }, current.run, { verdict: analysis.evaluation.verdict, label: historyLabel(current) });
    const model = buildReportModel(analysis, { title: current.name, history });
    this.#testIds = model.tests.map((test) => test.id);
    return { report: this.#id, model, sources: { sample: current.sample, current: current.name, baseline: this.#baseline?.name ?? null, notes: this.#notes } };
  }

  async details(report: number, index: number): Promise<TestDetails> {
    const { current, test } = this.#testAt(report, index);
    const details = buildTestDetails(test, current.rootDir);
    const files = current.attachmentsOf.get(test.id);
    const attempts = [];
    for (const attempt of details.attempts) {
      attempts.push({ ...attempt, attachments: await Promise.all(attempt.attachments.map((attachment) => inlineText(attachment, files))) });
    }
    return { ...details, attempts };
  }

  /** The content of an attachment that a test really has; null when its file was not opened. */
  async attachment(report: number, index: number, path: string): Promise<Blob | null> {
    const { current, test } = this.#testAt(report, index);
    const attachment = test.attempts.flatMap((attempt) => attempt.details?.attachments ?? []).find((entry) => entry.path === path);
    const file = attachment === undefined ? undefined : current.attachmentsOf.get(test.id)?.find(path);
    if (attachment === undefined || file === undefined || file === null) return null;
    const type = attachment.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
    // Never a type that a browser would run, such as an HTML attachment.
    return new Blob([await file.read()], { type: SHOWN_TYPES.test(type) ? type : 'application/octet-stream' });
  }

  #open(): Current {
    if (this.#current === null) throw new InputProblem('Open a report first.');
    return this.#current;
  }

  #testAt(report: number, index: number): { current: Current; test: TestCase } {
    const current = this.#open();
    const test = report === this.#id ? current.testById.get(this.#testIds[index] ?? '') : undefined;
    if (test === undefined) throw new InputProblem('This report is not open any more.');
    return { current, test };
  }
}

async function inlineText(attachment: AttachmentView, files: AttachmentFiles | undefined): Promise<AttachmentView> {
  if (attachment.kind !== 'text' || attachment.path === null || attachment.text !== null) return attachment;
  const file = files?.find(attachment.path) ?? null;
  if (file === null || file.size > MAX_INLINE_TEXT_BYTES) return attachment;
  return { ...attachment, path: null, text: await (await file.read()).text() };
}
