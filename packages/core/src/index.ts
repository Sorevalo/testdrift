// Public API of @sorevalo/testdrift-core: deterministic Playwright JSON or HTML
// report parsing, metrics, policy evaluation, run comparison, Markdown
// rendering, and a heuristic spec scan. No Node or browser APIs and no runtime
// dependencies.
export { analyzeReports, analyzeRuns, type AnalyzeInput, type Analysis, type AnalyzedRun } from './analyze.js';
export { ANNOTATION_REASON_PATTERN } from './annotation.js';
export { rerunCommand, shellQuote, type RerunTarget } from './commands.js';
export { compareRuns, type CompareOptions, type LatencyChange, type P95Change, type RunComparison } from './compare.js';
export {
  type Attachment,
  type AttemptDetails,
  type AttemptError,
  type SourceLocation,
  type TestStep,
} from './details.js';
export { detectReportFormat, parseReport } from './detect.js';
export { describeFailure, type CodeFrameLine, type FailureDescription, type FailureKind } from './error-text.js';
export { ParseError, type ParseErrorDetails, type ParseErrorKind } from './errors.js';
export {
  MAX_LISTED_TESTS,
  evaluatePolicy,
  type EvaluateInput,
  type Evaluation,
  type RuleId,
  type RuleLevel,
  type RuleUnit,
  type TriggeredRule,
  type Verdict,
} from './evaluate.js';
export { formatDuration, formatPercent, formatSignedDuration, formatSignedPercent } from './format.js';
export { buildTimeline, measureHealth, type FileTime, type FixedWait, type RunHealth, type Timeline, type TimelineBar } from './health.js';
export {
  DEFAULT_HISTORY_RUNS,
  EMPTY_HISTORY,
  MAX_HISTORY_RUNS,
  addToHistory,
  analyzeHistory,
  mergeHistories,
  parseHistory,
  renderHistory,
  type History,
  type HistoryEntry,
  type HistoryOutcome,
  type HistoryRun,
  type TestTrend,
  type TrendKind,
} from './history.js';
export { parsePlaywrightHtmlReport } from './html-report.js';
export { matchKeys } from './identity.js';
export { JSON_FORMAT_VERSION, renderJson, toJsonReport, type JsonReport } from './json-output.js';
export { MAX_LABEL_CHARS, MAX_MARKDOWN_CHARS, escapeMarkdown, renderMarkdown, type MarkdownInput } from './markdown.js';
export { groupReports, mergeRuns } from './merge.js';
export {
  SLOW_OUTLIER_FACTOR,
  SLOW_OUTLIER_MIN_FILE_TESTS,
  SLOW_OUTLIER_MIN_MS,
  ciTimeMs,
  compareTests,
  computeMetrics,
  isExecuted,
  isFlakyInRun,
  isRetried,
  isSkippedWithoutReason,
  latencyMs,
  median,
  nearestRankPercentile,
  testLabel,
  toTestRef,
  type EmptyRunKind,
  type FileLatency,
  type MetricsOptions,
  type RunMetrics,
  type SlowOutlier,
  type TestRef,
  type WorkerLoad,
} from './metrics.js';
export {
  buildReportModel,
  buildTestDetails,
  failingPlace,
  findRootDir,
  shownStatus,
  type AttachmentKind,
  type AttachmentView,
  type AttemptView,
  type ChangeKind,
  type ChangeView,
  type ChangesView,
  type CountsView,
  type ErrorView,
  type FilePlace,
  type HealthView,
  type HistoryView,
  type ProblemView,
  type ReportModel,
  type ReportModelOptions,
  type RuleView,
  type RunView,
  type StepView,
  type TestChange,
  type TestDetails,
  type TestView,
  type TimelineBarView,
  type TimelineView,
} from './model.js';
export { DEFAULT_POLICY, MAX_POLICY_CHARS, POLICY_SCHEMA, parsePolicy, validatePolicy, type Policy } from './policy.js';
export { groupProblems, type Problem } from './problems.js';
export {
  MAX_SUITE_DEPTH,
  parsePlaywrightReport,
  readPlaywrightReport,
  type Annotation,
  type Attempt,
  type AttemptStatus,
  type ParseReportOptions,
  type PlaywrightRun,
  type ReportFormat,
  type RunInfo,
  type RunStats,
  type Shard,
  type TestCase,
  type TestStatus,
} from './report.js';
export {
  MAX_SPEC_SCAN_CHARS,
  MAX_SPEC_SCAN_LINE_CHARS,
  scanSpecLite,
  type SpecScanFinding,
  type SpecScanOptions,
  type SpecScanResult,
  type SpecScanRule,
} from './scan.js';
export { MAX_HTML_REPORT_ENTRIES } from './zip.js';
