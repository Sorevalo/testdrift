# testdrift

Command-line interface of [TestDrift](https://github.com/Sorevalo/testdrift): evaluates a Playwright `--reporter=json` report, optionally against a baseline report, under a versioned policy, and prints an explainable `PASS` / `WARN` / `FAIL` verdict as Markdown, JSON, or GitHub Actions annotations with a step summary.

> **Status:** `0.x`. The options, the JSON output, and the policy schema may still change before `1.0.0`.
>
> **Package name:** this package was published as `@sorevalo/testdrift` up to `0.1.1`; that name is deprecated, so install `testdrift`. `testdrift@0.1.1` is a manual bootstrap publish without an npm provenance attestation (a trusted publisher can only be configured for a package that already exists); releases after it are published from GitHub Actions with provenance.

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
testdrift check --report <file|-> [--baseline <file>] [--policy <file>]
                [--format md|json|github] [--out <file>] [--strict]
testdrift --version
testdrift --help
```

| Option | Meaning |
|---|---|
| `--report <file\|->` | Playwright JSON report to judge; `-` reads standard input |
| `--baseline <file>` | Baseline report (for example from the main branch); enables the compare rules |
| `--policy <file>` | Policy file (`version: 1`); omitted values use the built-in defaults |
| `--format md\|json\|github` | Output format; default `md` |
| `--out <file>` | Write the report to a file instead of standard output |
| `--strict` | Exit with `1` on `WARN` as well |

The report goes to standard output (or `--out`); diagnostics, the one-line verdict status, and errors go to standard error. The status line is coloured on a terminal unless `NO_COLOR` is set.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | `PASS`, or `WARN` without `--strict` |
| `1` | `FAIL`, or `WARN` with `--strict` |
| `2` | Usage, file, policy, or parse error |

### Formats

- **`md`:** the PR summary: verdict, metrics table, triggered rules with up to 20 offending tests each, the comparison with the baseline, and slow outliers. Test titles are escaped, so a title cannot inject Markdown, HTML, links, or `@mentions`.
- **`json`:** a machine-readable object with `formatVersion` (`1`), `verdict`, `rules`, `metrics`, `baselineMetrics`, `comparison`, and the effective `policy` (defaults filled in).
- **`github`:** one `::error` annotation per offending test of a `FAIL` rule and one `::warning` per offending test of a `WARN` rule, at most 10 of each, followed by one summary line. Every value is encoded for workflow commands, so a test title cannot start a command of its own. When `GITHUB_STEP_SUMMARY` is set, the Markdown summary is appended to it.

### Size limits

Before reading a report or baseline file, the CLI compares its size with `limits.maxReportBytes` of the policy (default 100,000,000 bytes) and rejects larger files with exit code `2`. Standard input is counted while it is read.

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

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
