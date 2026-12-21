# @sorevalo/testdrift-core

Shared engine of [TestDrift](https://github.com/Sorevalo/testdrift): Playwright report parsing (JSON, and on `main` also the HTML report), metrics, policy evaluation, run comparison, and Markdown rendering.

- Pure TypeScript (ES2023), ESM only.
- No Node or browser APIs and no runtime dependencies, so the same code runs in the CLI and in a browser Web Worker.
- Deterministic: identical inputs produce byte-identical output.

> **Status:** `0.x`. It is the engine of the [`testdrift`](https://www.npmjs.com/package/testdrift) CLI and the TestDrift web app; its API is not documented yet and may change before `1.0.0`.

## Playwright HTML report input (on `main`, planned for `0.3.0`)

Not in a published version yet. On `main`, `analyzeReports` also accepts the Playwright HTML report (`playwright-report/index.html`) for `reportText` and `baselineText`; the format is detected from the content. Only the data-block format of Playwright **1.65.1** is supported. The HTML report does not record parallel slots, so worker load and worker restarts are `null` for it.

- `detectReportFormat(text): 'json' | 'html'` decides from the first significant character: text that does not start with `<` is JSON. It **throws** a `ParseError` (kind `container`) for a `<`-document that names Playwright's data block only in an unsupported form.
- `parseReport(text, options?)` detects the format and parses either one; `parsePlaywrightHtmlReport(text, options?)` parses the HTML report only; `parsePlaywrightReport` stays JSON-only.
- `MAX_HTML_REPORT_ENTRIES` (65 534) is the most archive entries accepted: `report.json` plus one per spec file.
- `ParseError.kind` gains `'container'` (the data block or archive is unreadable or not in the supported layout). `ParseError.path` stays a JSON path inside one JSON document, starting at `$`; the new `ParseError.entry` names the HTML report entry it is in (`report.json` or `<fileId>.json`) and is `undefined` for JSON input and for container errors about the archive as a whole.

**Breaking for TypeScript consumers in `0.3.0`** (allowed in `0.x`; JSON input values and output bytes do not change):

- `Attempt.parallelIndex` is `number | null`.
- `RunMetrics.workerLoad` is `readonly WorkerLoad[] | null` and `RunMetrics.workerRestarts` is `number | null` (`null` only for HTML reports). The `renderJson` output keeps `formatVersion: 1` and writes `null` for them.
- `PlaywrightRun.format: 'json' | 'html'` is a new required field, so code that builds `PlaywrightRun` objects itself must set it.

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
