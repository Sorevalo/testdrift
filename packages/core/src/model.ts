// The report model: everything the report viewer shows, as plain JSON-safe
// data. The CLI writes it into the generated report and the web app's Worker
// sends it to the page, so both show the same facts. Tests are referred to by
// their index in `tests`. Details of one test (errors, steps, attachments) are
// built separately with buildTestDetails, because large runs load them on
// demand.
import type { Analysis } from './analyze.js';
import { stripAnsi } from './ansi.js';
import { isAbsoluteDir, type Attachment, type AttemptError, type TestStep } from './details.js';
import { describeFailure, parseCodeFrame, primaryError, splitError, type CodeFrameLine, type ErrorParts, type FailureKind } from './error-text.js';
import type { RuleId, RuleLevel, Verdict } from './evaluate.js';
import { formatDuration } from './format.js';
import { measureHealth } from './health.js';
import { analyzeHistory, type History, type TrendKind } from './history.js';
import { byMatchKey, keyLabel, matchKeys } from './identity.js';
import { compareTests, ciTimeMs, isExecuted, isFlakyInRun, isRetried, isSkippedWithoutReason, latencyMs } from './metrics.js';
import type { Annotation, AttemptStatus, PlaywrightRun, ReportFormat, TestCase, TestStatus } from './report.js';
import { failingAttempt } from './problems.js';
import { describeRun } from './summary.js';
import { formatUtcTime } from './time.js';

/** What happened to a test since the baseline. */
export type TestChange = 'new-failure' | 'still-failing' | 'fixed' | 'new-flaky' | 'slower' | 'faster' | 'added';

export interface TestView {
  readonly id: string;
  /** Describe titles and the test title, joined with ` › `. */
  readonly title: string;
  readonly file: string;
  readonly line: number | null;
  readonly project: string;
  /** Status as shown: a test that passed on a retry is flaky. */
  readonly status: TestStatus;
  readonly tags: readonly string[];
  /** Latency of the last attempt; null for a skipped test. */
  readonly latencyMs: number | null;
  /** Every attempt together. */
  readonly totalMs: number;
  readonly attempts: number;
  /** Index of its problem; null for tests that neither failed nor were flaky. */
  readonly problem: number | null;
  /** One line that explains the status, or null when there is nothing to say. */
  readonly note: string | null;
  readonly skippedWithoutReason: boolean;
  /** Much slower than the other tests of its file. */
  readonly slowOutlier: boolean;
  /** Null without a baseline and for unchanged tests. */
  readonly change: TestChange | null;
}

export interface ProblemView {
  readonly id: string;
  readonly kind: FailureKind;
  readonly title: string;
  readonly failed: readonly number[];
  readonly flaky: readonly number[];
  readonly files: readonly string[];
  readonly projects: readonly string[];
  /** Failed tests that did not fail in the baseline; null without a baseline. */
  readonly newFailures: number | null;
}

export interface RuleView {
  readonly id: RuleId;
  readonly level: RuleLevel;
  readonly message: string;
}

export interface CountsView {
  readonly total: number;
  readonly executed: number;
  readonly passed: number;
  readonly failed: number;
  readonly flaky: number;
  readonly skipped: number;
  readonly skippedWithoutReason: number;
  readonly retried: number;
}

export interface RunView {
  readonly format: ReportFormat;
  readonly startMs: number | null;
  readonly startText: string | null;
  readonly wallMs: number;
  readonly projects: readonly string[];
  readonly workers: number | null;
  readonly shard: string | null;
  /** How many reports were joined; 1 for a plain report. */
  readonly reports: number;
  /** Shards without a report: the run is not complete. */
  readonly missingShards: readonly number[];
  readonly playwrightVersion: string | null;
  readonly branch: string | null;
  readonly commit: string | null;
  readonly commitSubject: string | null;
  readonly pullRequestTitle: string | null;
  readonly pullRequestUrl: string | null;
  readonly buildUrl: string | null;
}

export interface HealthView {
  /** Every attempt of every test. */
  readonly ciTimeMs: number;
  readonly retryMs: number;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
  readonly minSampleForPercentiles: number;
  /** Replacement workers; null when the report does not record slots. */
  readonly workerRestarts: number | null;
  /** Total time in fixed waits; null when the report does not record Playwright's own steps. */
  readonly fixedWaitMs: number | null;
  readonly fixedWaits: readonly { readonly test: number; readonly durationMs: number; readonly calls: number }[];
  /** Slowest executed tests, by the latency of their last attempt. */
  readonly slowest: readonly number[];
  readonly files: readonly { readonly file: string; readonly durationMs: number; readonly tests: number }[];
}

/** Test, attempt, lane, start offset, duration, and 1 when the attempt did not pass. */
export type TimelineBarView = readonly [test: number, attempt: number, lane: number, offsetMs: number, durationMs: number, failed: 0 | 1];

export interface TimelineView {
  readonly lanes: number;
  readonly spanMs: number;
  readonly utilization: number;
  readonly tailMs: number;
  readonly bars: readonly TimelineBarView[];
}

export type ChangeKind = 'new-failure' | 'still-failing' | 'new-flaky' | 'fixed' | 'slower' | 'faster' | 'status' | 'added' | 'removed';

export interface ChangeView {
  /** Index in `tests`; null for a test that only the baseline has. */
  readonly test: number | null;
  readonly title: string;
  readonly file: string;
  readonly project: string;
  readonly kind: ChangeKind;
  readonly before: TestStatus | null;
  readonly after: TestStatus | null;
  readonly beforeMs: number | null;
  readonly afterMs: number | null;
}

export interface ChangesView {
  readonly inBoth: number;
  readonly p95BaselineMs: number | null;
  readonly p95CurrentMs: number | null;
  /** The latency change a test needs to be listed as slower or faster. */
  readonly latencyThresholdMs: number;
  /** What got worse first. */
  readonly rows: readonly ChangeView[];
}

export interface HistoryView {
  /** Oldest first. */
  readonly runs: readonly {
    /** Branch, commit, or file name; "this run" for the open one without any of them, null for another one. */
    readonly label: string | null;
    readonly startText: string | null;
    readonly verdict: Verdict;
    readonly wallMs: number;
    readonly passed: number;
    readonly failed: number;
    readonly flaky: number;
    readonly skipped: number;
  }[];
  /** Tests that failed, were flaky, or changed in these runs; stable tests are only counted. */
  readonly trends: readonly {
    readonly test: number | null;
    readonly label: string;
    readonly kind: TrendKind;
    readonly outcomes: string;
    readonly executed: number;
    readonly failed: number;
    readonly flaky: number;
    readonly flakeRate: number;
    readonly failingSince: number | null;
  }[];
  readonly stableTests: number;
}

export interface ReportModel {
  readonly modelVersion: 1;
  readonly title: string;
  readonly run: RunView;
  readonly verdict: Verdict;
  /** What happened, in one or two sentences. */
  readonly summary: string;
  /** FAIL rules before WARN rules, then by rule id. */
  readonly rules: readonly RuleView[];
  readonly counts: CountsView;
  readonly problems: readonly ProblemView[];
  /** Every test in canonical order: file, title, project, identity. */
  readonly tests: readonly TestView[];
  readonly health: HealthView;
  readonly timeline: TimelineView | null;
  readonly changes: ChangesView | null;
  readonly history: HistoryView | null;
  /** The PR summary, identical to `testdrift check --format md`. */
  readonly markdown: string;
}

export interface ReportModelOptions {
  readonly title?: string;
  /** Earlier runs, with this run already added. */
  readonly history?: History | undefined;
}

const MAX_SLOWEST = 50;
const MAX_FILES = 200;
const MAX_WAITS = 100;
const MAX_TRENDS = 1000;

/** The status a person sees: a test that passed on a retry is flaky, whatever Playwright called it. */
export function shownStatus(test: TestCase): TestStatus {
  return test.status === 'passed' && isFlakyInRun(test) ? 'flaky' : test.status;
}

/** The first non-empty `skip` / `fixme` description on the test or its attempts. */
export function skipReason(test: TestCase): string | null {
  for (const annotation of [...test.annotations, ...test.attempts.flatMap((attempt) => attempt.annotations)]) {
    if (annotation.type !== 'skip' && annotation.type !== 'fixme') continue;
    const description = (annotation.description ?? '').trim();
    if (description !== '') return description;
  }
  return null;
}

const CHANGE_ORDER: Readonly<Record<ChangeKind, number>> = {
  'new-failure': 0,
  'still-failing': 1,
  'new-flaky': 2,
  slower: 3,
  removed: 4,
  added: 5,
  status: 6,
  fixed: 7,
  faster: 8,
};

function changeKind(before: TestCase | undefined, after: TestCase | undefined, thresholdMs: number): ChangeKind | null {
  if (before === undefined || after === undefined) {
    if (after === undefined) return 'removed';
    return after.status === 'failed' ? 'new-failure' : shownStatus(after) === 'flaky' ? 'new-flaky' : 'added';
  }
  const [was, is] = [shownStatus(before), shownStatus(after)];
  if (is === 'failed') return was === 'failed' ? 'still-failing' : 'new-failure';
  if (is === 'flaky' && was !== 'flaky') return 'new-flaky';
  if (was === 'failed' || (was === 'flaky' && is === 'passed')) return is === 'passed' ? 'fixed' : 'status';
  if (was !== is) return 'status';
  if (!isExecuted(before) || !isExecuted(after)) return null;
  const deltaMs = latencyMs(after) - latencyMs(before);
  if (Math.abs(deltaMs) <= thresholdMs) return null;
  return deltaMs > 0 ? 'slower' : 'faster';
}

function buildChanges(analysis: Analysis, indexOf: ReadonlyMap<string, number>): ChangesView | null {
  const { baseline, comparison, current, policy } = analysis;
  if (baseline === null || comparison === null) return null;
  const thresholdMs = policy.compare.warnOn.p95RegressionMinMs;
  const beforeByKey = byMatchKey(baseline.run.tests);
  const keys = matchKeys(current.run.tests);
  const present = new Set(keys.values());
  const pairs = [
    ...current.run.tests.map((after) => ({ test: after, before: beforeByKey.get(keys.get(after) ?? ''), after })),
    ...[...beforeByKey].filter(([key]) => !present.has(key)).map(([, before]) => ({ test: before, before, after: undefined })),
  ];
  const latencyOf = (test: TestCase | undefined): number | null => (test === undefined || !isExecuted(test) ? null : latencyMs(test));
  const rows = pairs.flatMap(({ test, before, after }) => {
    const kind = changeKind(before, after, thresholdMs);
    if (kind === null) return [];
    const row: ChangeView = {
      test: after === undefined ? null : (indexOf.get(after.id) ?? null),
      title: test.titlePath.join(' › '),
      file: test.file,
      project: test.projectName,
      kind,
      before: before === undefined ? null : shownStatus(before),
      after: after === undefined ? null : shownStatus(after),
      beforeMs: latencyOf(before),
      afterMs: latencyOf(after),
    };
    return [{ test, row }];
  });
  const deltaOf = (row: ChangeView): number => Math.abs((row.afterMs ?? 0) - (row.beforeMs ?? 0));
  rows.sort(
    (a, b) =>
      CHANGE_ORDER[a.row.kind] - CHANGE_ORDER[b.row.kind] ||
      (a.row.kind === 'slower' || a.row.kind === 'faster' ? deltaOf(b.row) - deltaOf(a.row) : 0) ||
      compareTests(a.test, b.test),
  );
  return {
    inBoth: comparison.inBoth,
    p95BaselineMs: comparison.p95.baselineMs,
    p95CurrentMs: comparison.p95.currentMs,
    latencyThresholdMs: thresholdMs,
    rows: rows.map((entry) => entry.row),
  };
}

/** `indexByKey` holds the place of every test of this run by its match key, which the history uses. */
function buildHistory(history: History | undefined, thisStart: number | null, indexByKey: ReadonlyMap<string, number>): HistoryView | null {
  if (history === undefined || history.runs.length < 2) return null;
  const trends = analyzeHistory(history);
  const notable = trends.filter((trend) => trend.kind !== 'stable' || trend.failed > 0);
  return {
    runs: history.runs.map((run) => {
      const count = { P: 0, F: 0, K: 0, S: 0 };
      for (const entry of run.tests.values()) count[entry.outcome]++;
      return {
        label: run.label ?? (run.startMs !== null && run.startMs === thisStart ? 'this run' : null),
        startText: run.startMs === null ? null : formatUtcTime(run.startMs),
        verdict: run.verdict,
        wallMs: run.wallMs,
        passed: count.P,
        failed: count.F,
        flaky: count.K,
        skipped: count.S,
      };
    }),
    trends: notable.slice(0, MAX_TRENDS).map(({ key, kind, outcomes, executed, failed, flaky, flakeRate, failingSince }) => ({
      test: indexByKey.get(key) ?? null,
      label: keyLabel(key),
      kind,
      outcomes,
      executed,
      failed,
      flaky,
      flakeRate,
      failingSince,
    })),
    stableTests: trends.length - notable.length,
  };
}

const TEST_CHANGES: ReadonlySet<ChangeKind> = new Set<ChangeKind>(['new-failure', 'still-failing', 'fixed', 'new-flaky', 'slower', 'faster', 'added']);

function isTestChange(kind: ChangeKind): kind is TestChange {
  return TEST_CHANGES.has(kind);
}

/** Builds the model of an analysis. Parse the report with `details` first to get fixed waits and commit data. */
export function buildReportModel(analysis: Analysis, options: ReportModelOptions = {}): ReportModel {
  const { metrics, run } = analysis.current;
  const sorted = [...run.tests].sort(compareTests);
  const indexOf = new Map(sorted.map((test, index) => [test.id, index]));
  const at = (test: TestCase): number => indexOf.get(test.id) ?? -1;
  const { problems } = analysis;
  const problemOf = new Map(problems.flatMap((problem, index) => [...problem.failed, ...problem.flaky].map((test): [string, number] => [test.id, index])));
  const outliers = new Map(metrics.slowOutliers.map((outlier) => [outlier.test.id, outlier]));
  const changes = buildChanges(analysis, indexOf);
  const changeOf = new Map((changes?.rows ?? []).flatMap((row): [number, TestChange][] => (row.test !== null && isTestChange(row.kind) ? [[row.test, row.kind]] : [])));

  const noteOf = (test: TestCase): string | null => {
    const status = shownStatus(test);
    if (status === 'skipped') return skipReason(test) ?? 'Skipped without a reason';
    const problem = problems[problemOf.get(test.id) ?? -1];
    if (problem !== undefined) {
      const attempt = test.attempts.filter((entry) => entry.status !== 'passed' && entry.status !== 'skipped').at(status === 'failed' ? -1 : 0);
      return attempt === undefined ? problem.title : describeFailure(attempt.errors, attempt.status).headline;
    }
    const outlier = outliers.get(test.id);
    return outlier === undefined ? null : `${formatDuration(outlier.latencyMs)}, while the median of this file is ${formatDuration(outlier.fileMedianMs)}`;
  };
  const tests = sorted.map((test, index): TestView => {
    const status = shownStatus(test);
    return {
      id: test.id,
      title: test.titlePath.join(' › '),
      file: test.file,
      line: test.line,
      project: test.projectName,
      status,
      tags: test.tags,
      latencyMs: status === 'skipped' ? null : latencyMs(test),
      totalMs: ciTimeMs(test),
      attempts: test.attempts.length,
      problem: problemOf.get(test.id) ?? null,
      note: noteOf(test),
      skippedWithoutReason: isSkippedWithoutReason(test),
      slowOutlier: outliers.has(test.id),
      change: changeOf.get(index) ?? null,
    };
  });

  const count = (status: TestStatus): number => tests.filter((test) => test.status === status).length;
  const health = measureHealth(run);
  const { timeline } = health;
  const { info } = run;
  return {
    modelVersion: 1,
    title: options.title ?? 'Playwright run',
    run: {
      format: run.format,
      startMs: info.startMs,
      startText: info.startMs === null ? null : formatUtcTime(info.startMs),
      wallMs: metrics.wallTimeMs,
      projects: [...new Set(sorted.map((test) => test.projectName))].filter((project) => project !== '').sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      workers: info.workers,
      shard: run.shard === null ? null : `${String(run.shard.current)}/${String(run.shard.total)}`,
      reports: info.reports,
      missingShards: info.missingShards,
      playwrightVersion: info.playwrightVersion,
      branch: info.branch,
      commit: info.commit,
      commitSubject: info.commitSubject,
      pullRequestTitle: info.pullRequestTitle,
      pullRequestUrl: info.pullRequestUrl,
      buildUrl: info.buildUrl,
    },
    verdict: analysis.evaluation.verdict,
    summary: describeRun(run, problems),
    rules: analysis.evaluation.rules.map(({ id, level, message }) => ({ id, level, message })),
    counts: {
      total: tests.length,
      executed: metrics.executed,
      passed: count('passed'),
      failed: count('failed'),
      flaky: count('flaky'),
      skipped: count('skipped'),
      skippedWithoutReason: metrics.skippedWithoutReason,
      retried: sorted.filter((test) => isExecuted(test) && isRetried(test)).length,
    },
    problems: problems.map((problem) => {
      const members = [...problem.failed, ...problem.flaky];
      const failed = problem.failed.map(at);
      return {
        id: problem.id,
        kind: problem.kind,
        title: problem.title,
        failed,
        flaky: problem.flaky.map(at),
        files: [...new Set(members.map((test) => test.file))],
        projects: [...new Set(members.map((test) => test.projectName))],
        newFailures: changes === null ? null : failed.filter((index) => changeOf.get(index) === 'new-failure').length,
      };
    }),
    tests,
    health: {
      ciTimeMs: metrics.ciTimeMs,
      retryMs: health.retryMs,
      p50Ms: metrics.p50Ms,
      p95Ms: metrics.p95Ms,
      minSampleForPercentiles: metrics.minSampleForPercentiles,
      workerRestarts: metrics.workerRestarts,
      fixedWaitMs: health.fixedWaits === null ? null : health.fixedWaits.reduce((sum, wait) => sum + wait.durationMs, 0),
      fixedWaits: (health.fixedWaits ?? []).slice(0, MAX_WAITS).map((wait) => ({ test: at(wait.test), durationMs: wait.durationMs, calls: wait.calls })),
      slowest: tests
        .map((test, index) => ({ index, latency: test.latencyMs }))
        .filter((entry): entry is { index: number; latency: number } => entry.latency !== null)
        .sort((a, b) => b.latency - a.latency || a.index - b.index)
        .slice(0, MAX_SLOWEST)
        .map((entry) => entry.index),
      files: health.files.slice(0, MAX_FILES),
    },
    timeline:
      timeline === null
        ? null
        : {
            lanes: timeline.lanes,
            spanMs: timeline.spanMs,
            utilization: timeline.utilization,
            tailMs: timeline.tailMs,
            bars: timeline.bars.map((bar): TimelineBarView => [
              at(bar.test),
              bar.attempt,
              bar.lane,
              Math.round(bar.offsetMs),
              Math.round(bar.durationMs),
              bar.test.attempts[bar.attempt]?.status === 'passed' ? 0 : 1,
            ]),
          },
    changes,
    history: buildHistory(options.history, info.startMs, new Map([...matchKeys(run.tests)].map(([test, key]) => [key, at(test)]))),
    markdown: analysis.markdown,
  };
}

export interface ErrorView {
  readonly kind: FailureKind;
  readonly headline: string;
  /** Message without call log, code frame, and stack; may contain colour (SGR) sequences. */
  readonly body: string;
  readonly locator: string | null;
  readonly expected: string | null;
  readonly received: string | null;
  readonly callLog: readonly string[];
  readonly frame: readonly CodeFrameLine[];
  /** `file:line` of the failing line. */
  readonly location: string | null;
  readonly stack: readonly string[];
}

export interface StepView {
  readonly title: string;
  readonly subtitle: string | null;
  readonly durationMs: number;
  /** From the start of the attempt; null when unknown. */
  readonly offsetMs: number | null;
  readonly failed: boolean;
  readonly skipped: boolean;
  readonly count: number;
  readonly location: string | null;
  readonly steps: readonly StepView[];
}

export type AttachmentKind = 'image' | 'video' | 'trace' | 'text' | 'file';

export interface AttachmentView {
  readonly name: string;
  readonly contentType: string;
  readonly kind: AttachmentKind;
  /** As the report gives it; the host decides whether and how it can be opened. */
  readonly path: string | null;
  readonly text: string | null;
  readonly base64: string | null;
}

export interface AttemptView {
  readonly status: AttemptStatus;
  readonly durationMs: number;
  readonly startMs: number | null;
  readonly worker: number | null;
  readonly errors: readonly ErrorView[];
  readonly steps: readonly StepView[];
  readonly attachments: readonly AttachmentView[];
  readonly stdout: string;
  readonly stderr: string;
}

export interface TestDetails {
  readonly id: string;
  readonly annotations: readonly Annotation[];
  readonly attempts: readonly AttemptView[];
}

/** A line of a file. */
export interface FilePlace {
  /** With `/` between folders: relative to the root directory, or absolute when the report says so. */
  readonly file: string;
  readonly line: number;
}

/** The place in a stack line such as `at fn (/work/tests/a.spec.ts:3:5)`. */
function stackPlace(text: string): FilePlace | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('at ')) return null;
  const open = trimmed.lastIndexOf('(');
  const place = open === -1 ? trimmed.slice(3) : trimmed.slice(open + 1).replace(/\)$/, '');
  const [, path, line] = /^(.*):(\d+):\d+$/.exec(place) ?? [];
  return path === undefined || path === '' ? null : { file: path.replaceAll('\\', '/'), line: Number(line) };
}

/**
 * The directory that test files are relative to: recorded in a JSON report,
 * and read off a stack line that ends with a test's file in an HTML report.
 */
export function findRootDir(run: PlaywrightRun): string | null {
  if (run.info.rootDir !== null) return run.info.rootDir.replaceAll('\\', '/').replace(/\/+$/, '');
  for (const test of run.tests) {
    for (const error of test.attempts.flatMap((attempt) => attempt.errors)) {
      for (const line of stripAnsi(error.message).split('\n')) {
        const path = stackPlace(line)?.file;
        if (path?.endsWith(`/${test.file}`) === true) return path.slice(0, -test.file.length - 1);
      }
    }
  }
  return null;
}

/** Cuts the root directory and its parent out of a text, so a shared report names no local folder. */
function pathShortener(rootDir: string | null): (text: string) => string {
  if (!isAbsoluteDir(rootDir)) return (text) => text;
  const parent = rootDir.slice(0, Math.max(0, rootDir.lastIndexOf('/')));
  const prefixes = [rootDir, ...(parent.split('/').length > 2 ? [parent] : [])].flatMap((dir) => [`${dir}/`, `${dir.replaceAll('/', '\\')}\\`]);
  return (text) => prefixes.reduce((result, prefix) => result.replaceAll(prefix, ''), text);
}

/** Hides whose machine it was: a stack also names files outside the project, such as `/Users/ana/shared/click.ts`. */
function hideHome(line: string): string {
  // The name of a home folder may hold a space.
  return line.replace(/\/(?:Users|home)\/[^/:()]+(?=\/)/g, '~').replace(/\b[A-Za-z]:\\Users\\[^\\:()]+(?=\\)/g, '~');
}

/** The place that Playwright names, else the first stack line in the project; with a code frame, the one that the frame shows. */
function errorPlace(error: AttemptError, parts: ErrorParts): FilePlace | null {
  if (error.location !== null) return { file: error.location.file, line: error.location.line };
  const marked = parts.frame.find((line) => line.marked)?.number ?? null;
  const places = parts.stack.map(stackPlace).filter((place) => place !== null && !place.file.includes('/node_modules/'));
  return places.find((place) => marked === null || place?.line === marked) ?? null;
}

/** Where a failed or flaky test failed, in the attempt that explains it; null when the report does not say. */
export function failingPlace(test: TestCase): FilePlace | null {
  const error = primaryError(failingAttempt(test)?.errors ?? []);
  return error === undefined ? null : errorPlace(error, splitError(error));
}

function attachmentKind(attachment: Attachment): AttachmentKind {
  if (attachment.name === 'trace' || attachment.path?.endsWith('trace.zip') === true) return 'trace';
  if (/^image\/(?:png|jpeg|gif|webp|avif|svg\+xml)\b/.test(attachment.contentType)) return 'image';
  if (/^video\/(?:webm|mp4)\b/.test(attachment.contentType)) return 'video';
  return attachment.text !== null || /^(?:text\/|application\/(?:json|xml))/.test(attachment.contentType) ? 'text' : 'file';
}

/** Everything about one test. `rootDir` comes from {@link findRootDir}. */
export function buildTestDetails(test: TestCase, rootDir: string | null): TestDetails {
  const shorten = pathShortener(rootDir);
  const stepView = (step: TestStep, attemptStart: number | null): StepView => ({
    title: shorten(step.title),
    subtitle: step.subtitle,
    durationMs: step.durationMs,
    offsetMs: step.startMs === null || attemptStart === null ? null : Math.max(0, step.startMs - attemptStart),
    failed: step.error !== null,
    skipped: step.skipped,
    count: step.count,
    location: step.location === null ? null : `${hideHome(shorten(step.location.file))}:${String(step.location.line)}`,
    steps: step.steps.map((child) => stepView(child, attemptStart)),
  });
  return {
    id: test.id,
    annotations: test.annotations,
    attempts: test.attempts.map((attempt): AttemptView => ({
      status: attempt.status,
      durationMs: attempt.durationMs,
      startMs: attempt.startMs,
      worker: attempt.workerIndex >= 0 ? attempt.workerIndex : null,
      errors: attempt.errors.map((error): ErrorView => {
        const parts = splitError(error);
        const { kind, headline, locator, expected, received } = describeFailure([error], attempt.status);
        const place = errorPlace(error, parts);
        return {
          kind,
          headline: shorten(headline),
          body: shorten(parts.body),
          locator,
          expected,
          received,
          callLog: parts.callLog.map(shorten),
          frame: parts.frame.length > 0 ? parts.frame : parseCodeFrame(error.snippet ?? ''),
          location: place === null ? null : `${hideHome(shorten(place.file))}:${String(place.line)}`,
          stack: parts.stack.map((line) => hideHome(shorten(line))),
        };
      }),
      steps: (attempt.details?.steps ?? []).map((step) => stepView(step, attempt.startMs)),
      attachments: (attempt.details?.attachments ?? []).map((attachment) => ({
        name: attachment.name,
        contentType: attachment.contentType,
        kind: attachmentKind(attachment),
        path: attachment.path,
        text: attachment.text === null ? null : shorten(attachment.text),
        base64: attachment.base64,
      })),
      stdout: shorten(attempt.details?.stdout ?? ''),
      stderr: shorten(attempt.details?.stderr ?? ''),
    })),
  };
}
