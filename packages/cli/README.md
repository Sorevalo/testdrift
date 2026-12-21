# testdrift

Command-line interface of [TestDrift](https://github.com/Sorevalo/testdrift): evaluates a Playwright JSON report (`--reporter=json`) or, from `0.3.0`, a Playwright HTML report, optionally against a baseline report, under a versioned policy, and prints an explainable `PASS` / `WARN` / `FAIL` verdict as Markdown, JSON, or GitHub Actions annotations with a step summary.

> **Status:** `0.x`. The options, the JSON output, and the policy schema may still change before `1.0.0`.

## Requirements

Node.js `^22.13.0 || >=24`. The only dependency is [`@sorevalo/testdrift-core`](https://github.com/Sorevalo/testdrift/tree/main/packages/core). The CLI makes no network requests and never runs ESLint.

## Usage

```bash
npm i -D testdrift
PLAYWRIGHT_JSON_OUTPUT_NAME=report.json npx playwright test --reporter=json
npx testdrift check --report report.json
```

`PLAYWRIGHT_JSON_OUTPUT_NAME` makes Playwright's JSON reporter write to a file; a `json` reporter with `outputFile` in `playwright.config` works as well.

```text
testdrift check --report <file|dir|-> [--baseline <file|dir>] [--policy <file>]
                [--format md|json|github] [--out <file>] [--strict]
testdrift --version
testdrift --help
```

| Option | Meaning |
|---|---|
| `--report <file\|dir\|->` | Playwright report to judge: a JSON report, an HTML report's `index.html`, or an HTML report directory; `-` reads standard input |
| `--baseline <file\|dir>` | Baseline report (for example from the main branch), in either format; enables the compare rules |
| `--policy <file>` | Policy file (`version: 1`); omitted values use the built-in defaults |
| `--format md\|json\|github` | Output format; default `md` |
| `--out <file>` | Write the report to a file instead of standard output |
| `--strict` | Exit with `1` on `WARN` as well |

### Playwright HTML reports (on `main`, planned for `0.3.0`)

Already have a `playwright-report/` folder from Playwright's default HTML reporter? Pass the folder or its `index.html`:

```bash
npx testdrift check --report playwright-report
```

- **Detection:** the format is detected from the content, not from the file name, for `--report`, `--baseline`, and standard input alike. A report and its baseline may use different formats.
- **Directories:** a directory given to `--report` or `--baseline` is read through its `index.html`, and messages name that path, for example `The report file "playwright-report/index.html" is … bytes, above limits.maxReportBytes (… bytes).` A directory without `index.html` is an error (exit code `2`): `Cannot read the report directory "playwright-report": it has no index.html. Pass a Playwright HTML report directory or the JSON report file itself.` `--policy` always needs a file.
- **Tested with Playwright `1.65.1`.** A report in another HTML layout is rejected with exit code `2` and asks for the JSON reporter instead.
- **Worker metrics:** the HTML report does not record `parallelIndex`, so worker load and worker restarts are not available. The Markdown shows "n/a (not recorded in HTML reports)", and `--format json` writes `null` for `metrics.workerLoad` and `metrics.workerRestarts` (and the same fields of `baselineMetrics` for an HTML baseline). Every other metric, rule, and test list is the same as for the JSON report of the same run; the rare differences are listed in [`docs/METRICS.md`](https://github.com/Sorevalo/testdrift/blob/main/docs/METRICS.md).
- **`onlyFailures`:** an HTML report written with `onlyFailures` (or `PLAYWRIGHT_HTML_ONLY_FAILURES`) lists only failing and flaky tests, so every count describes that subset; TestDrift cannot detect this. The same holds for a JSON report written with `PLAYWRIGHT_JSON_ONLY_FAILURES`.

The report goes to standard output (or `--out`); diagnostics, the one-line verdict status, and errors go to standard error. The status line is coloured on a terminal unless `NO_COLOR` is set.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | `PASS`, or `WARN` without `--strict` |
| `1` | `FAIL`, or `WARN` with `--strict` |
| `2` | Usage, file, policy, or parse error |

### Formats

- **`md`:** the PR summary: verdict, metrics table, triggered rules with up to 20 offending tests each, the comparison with the baseline, and slow outliers. Test titles are escaped, so a title cannot inject Markdown, HTML, links, or `@mentions`.
- **`json`:** a machine-readable object with `formatVersion` (`1`), `verdict`, `rules`, `metrics`, `baselineMetrics`, `comparison`, and the effective `policy` (defaults filled in). `metrics.workerLoad` and `metrics.workerRestarts` are `null` when the report is an HTML report.
- **`github`:** one `::error` annotation per offending test of a `FAIL` rule and one `::warning` per offending test of a `WARN` rule, at most 10 of each, followed by one summary line. Every value is encoded for workflow commands, so a test title cannot start a command of its own. When `GITHUB_STEP_SUMMARY` is set, the Markdown summary is appended to it.

### Size limits

Before reading a report or baseline file, the CLI compares its size with `limits.maxReportBytes` of the policy (default 100,000,000 bytes) and rejects larger files with exit code `2`. Standard input is counted while it is read. For an HTML report the limit applies to `index.html` and also bounds the unpacked size of its data.

Every real HTML report contains Playwright's viewer, about 517 KB of inlined JavaScript and CSS, so even the `index.html` of an empty run is about 517 KB. A policy with `limits.maxReportBytes` below about 520,000 rejects every HTML report, while the JSON report of the same run may pass.

## Policy

A policy file sets thresholds; numeric thresholds trigger when the observed value is greater than the threshold. Every section is optional; omitted values use the defaults shown here:

```json
{
  "$schema": "./node_modules/testdrift/testdrift.policy.schema.json",
  "version": 1,
  "failOn": { "failedTests": 0, "emptyRun": true, "skippedWithoutReason": 0 },
  "warnOn": { "flakyTests": 0, "retriedShare": 0.05, "p95DurationMs": 30000 },
  "compare": {
    "failOn": { "newFailures": 0 },
    "warnOn": { "newFlaky": 0, "p95RegressionPct": 20, "p95RegressionMinMs": 1000 }
  },
  "limits": { "minSampleForPercentiles": 20, "maxReportBytes": 100000000 }
}
```

The JSON Schema ships with the package as `testdrift.policy.schema.json` (also importable as `testdrift/testdrift.policy.schema.json`). An unknown key, a wrong type, or a value out of range is an error with its JSON path (exit code `2`). The metric definitions are in [`docs/METRICS.md`](https://github.com/Sorevalo/testdrift/blob/main/docs/METRICS.md).

## GitHub Actions

```yaml
- name: Run Playwright
  run: npx playwright test --reporter=json
  env:
    PLAYWRIGHT_JSON_OUTPUT_NAME: playwright-report.json

- name: TestDrift verdict
  if: ${{ !cancelled() }}
  run: npx testdrift check --report playwright-report.json --format github
```

Playwright exits with a non-zero code when a test fails, so the TestDrift step needs `if: ${{ !cancelled() }}` (or `always()`) to run after a failed test run.

With Playwright's HTML reporter (from `0.3.0`), which writes to `playwright-report/` by default, point the step at that folder:

```yaml
- name: Run Playwright
  run: npx playwright test --reporter=html

- name: TestDrift verdict
  if: ${{ !cancelled() }}
  run: npx testdrift check --report playwright-report --format github
```

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
