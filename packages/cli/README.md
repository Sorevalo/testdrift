# testdrift

**The Playwright report that shows what to fix, and a verdict for CI.** Part of [TestDrift](https://github.com/Sorevalo/testdrift).

**[Open a Playwright report online](https://testdrift.sorevalo.com)**: drop the report folder, `index.html`, a JSON report, or the ZIP file from CI. Nothing to install, nothing is uploaded.

![The overview of a TestDrift report](https://raw.githubusercontent.com/Sorevalo/testdrift/main/docs/images/report-overview.png)

- **`testdrift/reporter`** writes an interactive report at the end of every Playwright run, in place of the default HTML report.
- **`testdrift report`** writes the same report from a Playwright report that is there already.
- **`testdrift check`** judges a run by a policy, prints Markdown, JSON, or GitHub annotations, and sets the exit code.

> **Status:** `0.x`. The options, the JSON output, and the policy schema may still change before `1.0.0`. The report and the reporter are new in `0.4.0`.

Node.js `^22.13.0 || >=24`. The only dependency is [`@sorevalo/testdrift-core`](https://www.npmjs.com/package/@sorevalo/testdrift-core). Nothing here makes a network request.

## The report

```bash
npm install --save-dev testdrift
```

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  reporter: [['testdrift/reporter', { title: 'Shop e2e', history: '.testdrift/history.json' }]],
});
```

Or from a report that exists, without changing any configuration:

```bash
npx testdrift report --open
```

Both write `testdrift-report/index.html`. Screenshots, videos, and traces are copied to `testdrift-report/data/`. Add `testdrift-report/` to `.gitignore`. The page opens from disk; its Content-Security-Policy forbids every connection.

**What is in it**

| View | What it answers |
|---|---|
| Overview | The verdict and why; failures grouped into problems, biggest first; where the time went |
| Tests | Search and filters (`status:failed`, `project:`, `file:`, `@tag`, `is:retried`, `-` excludes); each test with its error, code, screenshots, videos, steps, console output, and every attempt |
| Timeline | Which test ran when, on which worker, and how long the end waited for one of them |
| Changes | With a baseline: new failures, fixed tests, new flaky tests, slower and faster ones |
| History | With a history file: runs over time, and the tests that go back and forth |

A test copies as a re-run command, a bug report in Markdown, or a prompt for an AI assistant with the error, the code, the steps, and the page snapshot that Playwright saved. Press `?` in the report for keyboard shortcuts.

### Reporter options

| Option | Default | Meaning |
|---|---|---|
| `outputFolder` | `testdrift-report` | Folder of the report, relative to the config file |
| `title` | folder of the config | Title of the report |
| `baseline` | none | Report of another run, to show what changed |
| `history` | none | File that remembers earlier runs; this run is added |
| `policy` | defaults | Policy file, see [below](#policy) |
| `singleFile` | `false` | Screenshots inside the page, without a `data` folder. Videos and traces are left out |
| `open` | `'never'` | `'on-failure'` or `'always'` opens the report in the browser; never on CI |
| `theme` | `'dark'` | or `'light'` |
| `failOnVerdict` | `false` | Fail the run when the verdict is `FAIL`, for example because of a skip without a reason |

It can stand next to other reporters, and works with `npx playwright merge-reports --reporter=testdrift/reporter ./blob-report`. The folder also holds `report.json`, a small copy of the run, so an earlier `testdrift-report/` can be the `baseline` of the next one.

That copy names every field it holds. On CI Playwright also gives a reporter the author's name and e-mail address and the diff of the pull request; none of it is written, and neither are console output or folders of your machine.

### `testdrift report`

```text
testdrift report [<file|dir>...] [--baseline <file|dir>] [--history <file>]
                 [--policy <file>] [--out <dir>] [--title <text>]
                 [--theme dark|light] [--single-file] [--open]
```

Without a path it looks in `playwright-report/`, `test-results/`, and the current folder. It exits with `0` when the report is written, whatever the tests did, and with `2` for an error. It replaces an earlier TestDrift report in the output folder and refuses to touch a report of another tool.

An untrusted report cannot make it copy other files of your machine: attachments of an HTML report come from its `data/` folder only, those of a JSON report from the current folder or the folder of the report.

### Shards

Several paths are the parts of one run. They need no blob reports and no merge step; any mix of JSON and HTML reports will do, as long as no test is in two of them:

```bash
npx testdrift report shard-1 shard-2 shard-3
npx testdrift check shard-1 shard-2 shard-3
```

When JSON reports say which shard they are, a missing one is named in the report, in the summary, and on standard error, because an incomplete run can look better than it is.

With more shards than test files, one can end up without tests. It is named on standard error, and the rest is judged. A report in which Playwright found no tests to run is an error (exit code `2`), because a filter that matches nothing must not pass.

### History

![Nine runs over time, and the tests that fail in some of them](https://raw.githubusercontent.com/Sorevalo/testdrift/main/docs/images/report-history.png)

The history file is small JSON: one letter and one duration per test and run, at most 50 runs. Keep it wherever the next run can read it, for example in a CI cache:

```yaml
- uses: actions/cache/restore@v6
  with:
    path: .testdrift
    key: testdrift-${{ github.run_id }}
    restore-keys: testdrift-
- run: npx playwright test
- uses: actions/cache/save@v6
  if: ${{ !cancelled() }}
  with:
    path: .testdrift
    key: testdrift-${{ github.run_id }}
```

The usual `actions/cache` saves only when the job passes, so it would lose every run with a failed test.

## The verdict

```bash
npx testdrift check --baseline main-report --format github
```

```text
testdrift check [<file|dir>...|-] [--baseline <file|dir>] [--policy <file>]
                [--format md|json|github] [--out <file>] [--strict]
```

| Option | Meaning |
|---|---|
| `<file\|dir>`, `--report <file\|dir\|->` | Playwright report to judge: a JSON report, an HTML report's `index.html`, or its folder; `-` reads standard input. Without one, the default places are searched |
| `--baseline <file\|dir>` | Report of another run, for example of the main branch, in either format; enables the compare rules |
| `--policy <file>` | Policy file (`version: 1`); omitted values use the built-in defaults |
| `--format md\|json\|github` | Output format; default `md` |
| `--out <file>` | Write the verdict to a file instead of standard output |
| `--strict` | Exit with `1` on `WARN` as well |

The verdict goes to standard output (or `--out`); diagnostics, the one-line status, and errors go to standard error. The status line is coloured on a terminal unless `NO_COLOR` is set.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | `PASS`, or `WARN` without `--strict` |
| `1` | `FAIL`, or `WARN` with `--strict` |
| `2` | Usage, file, policy, or parse error |

### Formats

- **`md`:** the summary for a pull request: what happened in one sentence, the problems with their causes and tests (up to 20 problems, 5 tests each), a command that runs the failed tests again, skips without a reason, slow tests, the policy findings, the comparison, and the numbers. Titles and errors are escaped, so they cannot inject Markdown, HTML, links, or `@mentions`.
- **`json`:** a machine-readable object with `formatVersion` (`1`), `verdict`, `rules`, `problems` (since `0.4.0`), `metrics`, `baselineMetrics`, `comparison`, and the effective `policy` (defaults filled in). `metrics.workerLoad` and `metrics.workerRestarts` are `null` for an HTML report.
- **`github`:** annotations at the failing line of the pull request, one per cause: `::error` for `FAIL` rules and `::warning` for `WARN` rules, at most 10 of each, then one summary line. Every value is encoded for workflow commands, so a test title cannot start a command of its own. When `GITHUB_STEP_SUMMARY` is set, the Markdown summary is appended to it.

### GitHub Actions

```yaml
- name: Run Playwright
  run: npx playwright test

- name: TestDrift
  if: ${{ !cancelled() }}
  run: npx testdrift check --format github
```

Playwright exits with a non-zero code when a test fails, so the next step needs `if: ${{ !cancelled() }}` (or `always()`) to run. With the TestDrift reporter in the configuration, let the check read the run that it saved: `npx testdrift check testdrift-report --format github`.

## Report formats

The format is detected from the content, not from the file name, for every input alike. A report and its baseline may use different formats: tests are paired by file, titles, and project.

- **HTML report** (`playwright-report/`, Playwright's default). A folder is read through its `index.html`. Tested with Playwright `1.65.1`; the containers of older versions (`1.54` and before, `1.55` to `1.58`) are read as Playwright's source wrote them. The HTML report does not record `parallelIndex`, so worker load and worker restarts are not available: the Markdown shows "n/a (not recorded in HTML reports)" and JSON has `null`.
- **JSON report** (`--reporter=json`, written to a file with `PLAYWRIGHT_JSON_OUTPUT_NAME`). It holds no steps of Playwright's own actions, so the HTML report gives the richer page.
- **`onlyFailures`:** a report written with this option lists only failing and flaky tests, so every count describes that subset; TestDrift cannot detect it.

The rare differences between the two formats are listed in [`docs/METRICS.md`](https://github.com/Sorevalo/testdrift/blob/main/docs/METRICS.md).

### Size limits

Before reading a report, the CLI compares its size with `limits.maxReportBytes` of the policy (default 100,000,000 bytes) and rejects larger files with exit code `2`. Standard input is counted while it is read. For an HTML report the limit applies to `index.html` and also bounds the unpacked size of its data.

Every real HTML report contains Playwright's viewer, about 517 kB of inlined JavaScript and CSS, so a policy with `limits.maxReportBytes` below about 520,000 rejects every HTML report, while the JSON report of the same run may pass.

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

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
