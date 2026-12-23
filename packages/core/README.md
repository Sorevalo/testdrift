# @sorevalo/testdrift-core

Shared engine of [TestDrift](https://github.com/Sorevalo/testdrift): Playwright report parsing (JSON and HTML reports), metrics, policy evaluation, run comparison, failure grouping, history, Markdown rendering, and the model behind the report viewer.

- Pure TypeScript (ES2023), ESM only.
- No Node or browser APIs and no runtime dependencies, so the same code runs in the CLI and in a browser Web Worker.
- Deterministic: identical inputs produce byte-identical output.

> **Status:** `0.x`. It is the engine of the [`testdrift`](https://www.npmjs.com/package/testdrift) CLI and the TestDrift web app; its API may change before `1.0.0`.

## Usage

```js
import { analyzeReports, buildReportModel } from '@sorevalo/testdrift-core';

const analysis = analyzeReports({ reportText, baselineText, policyText });

analysis.evaluation.verdict; // 'PASS' | 'WARN' | 'FAIL'
analysis.problems; // failures grouped by cause: { title, kind, failed, flaky }
analysis.markdown; // the pull request summary
buildReportModel(analysis, { title: 'Shop e2e' }); // everything the report viewer shows, as plain data
```

`reportText` and `baselineText` are the text of a Playwright JSON report or of an HTML report's `index.html`; the format is detected from the content. Every problem with an input is a `ParseError` with its JSON path.

| Function | What it does |
|---|---|
| `analyzeReports(input)` | Parse, measure, compare, judge, and render, in one call |
| `analyzeRuns(run, baseline, policy)` | The same for runs that are parsed already |
| `parseReport(text, options?)` | One report as a `PlaywrightRun`; `details: true` also reads steps, attachments, and console output |
| `groupReports(runs)`, `mergeRuns(runs)` | Tell shards of one run from separate runs, and join them |
| `buildReportModel`, `buildTestDetails` | The data of the report viewer, and of one test in it |
| `failingPlace(test)` | The exact file and line where a test failed |
| `addToHistory`, `mergeHistories`, `parseHistory`, `renderHistory`, `analyzeHistory` | Outcomes over several runs |
| `rerunCommand(targets)` | A quoted `npx playwright test …` command |
| `scanSpecLite(source)` | A line-based scan of a spec file; heuristic |

## Changes for TypeScript consumers

**In `0.4.2`:** `RunInfo` has `errors`, the number of errors that Playwright recorded outside of tests. Code that builds this object itself must set it.

**In `0.4.0`** (allowed in `0.x`; the verdict and the metrics of a report do not change):

- `renderMarkdown` needs `run` and `problems`, and its layout is new: problems first, numbers last.
- `Analysis.problems` is new. `renderJson` writes `problems` and keeps `formatVersion: 1`.
- `Attempt` has `startMs`, `errors`, and `details`; `TestCase` has `line`; `PlaywrightRun` has `info`. Code that builds these objects itself must set them.
- `compareRuns` pairs tests by file, titles, and project instead of `spec.id`.
- HTML reports of Playwright 1.58 and earlier are read as well.

**In `0.3.0`:** `Attempt.parallelIndex`, `RunMetrics.workerLoad`, and `RunMetrics.workerRestarts` can be `null` (for HTML reports, which do not record parallel slots), `PlaywrightRun.format` is required, and `ParseError` gained the kind `'container'` and the property `entry` (the HTML report entry an error is in).

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
