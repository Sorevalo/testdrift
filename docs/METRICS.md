# Metrics

TestDrift computes every metric from one Playwright report, plus an optional baseline report for comparisons. The report is the JSON report (`--reporter=json`) or the HTML report (`playwright-report/index.html`); see [Input formats](#input-formats). The definitions below are the contract: `@sorevalo/testdrift-core` implements them exactly, and each one has a golden test in `packages/core/test/`.

A **test** is one spec in one project. Its identity within a run is `spec.id` + `projectName` (in the HTML report: `testId` + `projectName`). Between runs it is recognized by file, titles, and project; see [Comparing with a baseline](#comparing-with-a-baseline). An **attempt** is one entry of the test's `results` array; retries add attempts.

## Definitions

| Metric | Definition |
|---|---|
| Status | From `test.status`: `expected` → passed, `unexpected` → failed, `flaky` → flaky, `skipped` → skipped. When missing, derived from the last result. |
| Executed | Tests whose status is not skipped. |
| Latency | Duration of the **last attempt**. Used for P50, P95, and outliers. |
| CI time | Sum of all attempts. Reported separately; never used for percentiles. |
| Percentile | Nearest-rank over executed latencies: index `ceil(p/100 × n) − 1` of the ascending sort. If `n < limits.minSampleForPercentiles`, the value is `null`, shown as "n/a", and the P95 rule cannot trigger. |
| Median | Odd `n`: the middle value. Even `n`: `Math.floor` of the mean of the two middle values. |
| Slow outlier | Latency `> 3 ×` its file's median **and** `> 2000 ms`; computed only for files with at least 3 executed tests. Informational; not part of the verdict. |
| Retried | More than one attempt. `retriedShare = retried / executed` (0 when executed is 0). |
| Flaky in this run | `test.status === 'flaky'`, or more than one attempt with the last one passed. A single report measures retries within one run only. |
| Skipped without reason | A skipped test where no `skip` / `fixme` annotation on the test or its results has a non-empty trimmed description. |
| Empty run | `executed === 0` (covers zero tests and all-skipped runs, each with its own message). |
| Worker load | Sum of latency per `parallelIndex`. Valid for reports that Playwright did not merge, because its merged shards reuse indexes; reports that TestDrift joins itself keep the workers of each machine apart. JSON reports only: `null` for HTML reports, which do not record `parallelIndex`. |
| Worker restarts | Attempts where `workerIndex > parallelIndex`. Playwright replaces a worker after a failing test, so this mostly mirrors failures. Labelled "worker restarts (usually after failures)"; informational only. JSON reports only: `null` for HTML reports, shown as "n/a (not recorded in HTML reports)". |
| Paths | `\` normalized to `/` before grouping. |

## Worked examples

The numbers in these examples are made-up inputs chosen to show each rule, not measurements.

### Status

| `test.status` | Results (oldest first) | Status |
|---|---|---|
| `expected` | passed | passed |
| `unexpected` | failed, failed | failed |
| `flaky` | failed, passed | flaky |
| `skipped` | skipped | skipped |
| missing | failed, passed | flaky (last passed after a retry) |
| missing | passed, timedOut | failed (last attempt did not pass) |
| missing | none | skipped |

When `test.status` is missing, the last result decides: `passed` gives passed (or flaky when there were earlier attempts), `skipped` or no results give skipped, and `failed`, `timedOut`, or `interrupted` give failed.

### Executed

A report has 25 tests: 21 passed, 1 failed, 1 flaky, 2 skipped. Executed = 25 − 2 = **23**.

### Latency and CI time

A test fails after 5,000 ms and passes on retry after 300 ms. Its latency is **300 ms** (last attempt) and its CI time is 5,000 + 300 = **5,300 ms**. The run's CI time is the sum over all tests; P50 and P95 only ever see the 300 ms.

### Percentile

20 executed tests with latencies 10, 20, …, 200 ms (ascending), and the default `minSampleForPercentiles` of 20:

- P95: `ceil(95/100 × 20) − 1 = 19 − 1 = 18`, so P95 is the 19th value, **190 ms**.
- P50: `ceil(50/100 × 20) − 1 = 9`, so P50 is the 10th value, **100 ms**.

With 21 tests (10 … 210 ms), P95 is index `ceil(19.95) − 1 = 19`, **200 ms**. With 19 executed tests, both are **n/a** and the `warnOn.p95DurationMs` rule cannot trigger. The rank is computed in integers, so 95 % of 100 tests is exactly rank 95.

### Median

- Odd: 500, 700, 2,101 ms → **700 ms**.
- Even: 100, 201 ms → `Math.floor((100 + 201) / 2)` = **150 ms**.

### Slow outlier

A file has three executed tests with latencies 500, 700, and 2,101 ms. Its median is 700 ms, so the limit is 3 × 700 = 2,100 ms. The 2,101 ms test is above 2,100 ms and above 2,000 ms: it is a **slow outlier**. In a file with 500, 700, and 2,100 ms, nothing is (2,100 is not greater than 3 × 700). In a file with 400, 500, and 1,900 ms, 1,900 ms is above 3 × 500 but not above 2,000 ms, so again nothing is. A file with only two executed tests is never checked.

### Retried

23 executed tests, 2 of them with more than one attempt: `retriedShare` = 2 / 23 ≈ **8.7 %**, above the default `warnOn.retriedShare` of 5 %. In a run where every test was skipped, executed is 0 and `retriedShare` is **0**.

### Flaky in this run

A test with `status: "flaky"` is flaky. So is a test with two attempts, `failed` then `passed`, even if `test.status` says otherwise. A test with `failed`, `failed` is retried but **not** flaky: it failed. One report cannot tell whether a test is flaky over time; it only sees the retries of this run.

### Skipped without reason

| Annotations (on the test or any result) | Skipped without reason? |
|---|---|
| `{ "type": "skip" }` | yes |
| `{ "type": "skip", "description": "   " }` | yes (blank after trimming) |
| `{ "type": "issue", "description": "DEMO-7" }` only | yes (not a skip or fixme annotation) |
| `{ "type": "skip", "description": "DEMO-7" }` | no |
| `{ "type": "fixme", "description": "flaky on CI" }` | no |

Playwright 1.65 records a skip made inside the test body (`testInfo.skip()`) as a `skip` annotation on both the test and the result; TestDrift reads both places.

### Empty run

- A report whose suites contain no tests (for example, a `--grep` that matched nothing): executed = 0, reported as "contains no tests".
- A report with 2 tests, both skipped: executed = 0, reported as "all 2 tests were skipped".

Both trigger `failOn.emptyRun` under the default policy.

### Worker load

Four executed tests whose last attempts ran in parallel slots 0, 1, 0, 1 with latencies 100, 250, 50, and 40 ms: slot 0 = 100 + 50 = **150 ms** over 2 tests, slot 1 = 250 + 40 = **290 ms** over 2 tests. Reports merged by Playwright reuse slot numbers, so worker load is not meaningful for them.

### Worker restarts

A test fails in worker 1 (slot 1), and its retry runs in a new worker 3 that took over slot 1. The retry attempt has `workerIndex` 3 > `parallelIndex` 1: **1 worker restart**. The first attempt (1 = 1) is not counted.

### Paths

`tests\cart\a.spec.ts` and `tests/cart/a.spec.ts` are the same file, `tests/cart/a.spec.ts`, for grouping, medians, and outliers.

## Input formats

TestDrift reads two of Playwright's report formats and tells them apart by content, not by file name: a report whose first significant character is `<` and that holds Playwright's data block is an HTML report; everything else is read as JSON. A report and its baseline may use different formats, because test identities are the same in both.

- **JSON report** (`--reporter=json`): every metric above.
- **HTML report** (`playwright-report/index.html`, the default reporter of `npm init playwright`): TestDrift reads the data block that Playwright appends to `index.html` (a base64 ZIP archive with `report.json` and one entry per spec file). Three containers are known: a `<template>` element (Playwright 1.60 and later), a `<script type="application/zip">` element (1.55 to 1.58), and an assignment in a script (1.54 and earlier). The first is tested with real reports of Playwright **1.65.1**, the older two with reports built after Playwright's source. Anything else is rejected with "This Playwright HTML report format is not supported (tested with Playwright 1.65.1). Use the JSON reporter: `--reporter=json`." No metric needs the `data/` folder (attachments, traces); the report viewer shows its files.

For the same run, both formats give the same tests, statuses, durations, retries, annotations, errors, and stats, so every metric, every problem, and every policy rule has the same value, **except worker load and worker restarts**: the HTML report does not record `parallelIndex`, so both are `null` for an HTML report. The Markdown shows "n/a (not recorded in HTML reports)" in the worker-restarts row, and the JSON output (`--format json`) writes `"workerLoad": null` and `"workerRestarts": null`. The paired fixtures in `fixtures/reports-html/` check this for single runs, an empty run, an all-skipped run, a compare pair, and a merged (sharded) report.

### Known differences between the two reporters

Playwright's two reporters do not describe every test the same way. TestDrift maps what each format contains and does not try to reconstruct what the other one dropped:

| Case | JSON report | HTML report | Visible in |
|---|---|---|---|
| Anonymous `test.describe('')` | the empty title is kept: label `file ›  › test` | the empty title is dropped: label `file › test` | Markdown test labels, and the order of listed tests |
| A test with the same tag twice | the tag is listed twice | the tag is listed once | the web app's test table only |
| A `test.fail()` that passed; an interrupted attempt | the raw error, often none | the message Playwright writes: `Expected to fail, but passed.` / `Test was interrupted.` | the web app's test table only |

Tags carry a leading `@` in the HTML report (`@smoke`) and none in the JSON report; TestDrift removes one leading `@`, so both read `smoke`.

### Limitations

- **`onlyFailures`:** an HTML report written with `onlyFailures` (in the reporter config or through `PLAYWRIGHT_HTML_ONLY_FAILURES`) lists only the failing and flaky tests, and its stats count only those. Every count and percentile then describes that subset, and TestDrift cannot detect it, because Playwright does not record the option in the report. The same is true for a JSON report written with `PLAYWRIGHT_JSON_ONLY_FAILURES`.
- **Size:** every real HTML report holds Playwright's viewer (about 517 KB of inlined JavaScript and CSS) next to the data, so even an empty run's `index.html` is about 517 KB. A policy with `limits.maxReportBytes` below about 520,000 rejects every HTML report with a size error, while the JSON report of the same run may pass. The limit also bounds the unpacked size of the data block.

## Comparing with a baseline

With `--baseline`, tests are paired by **file, titles, and project** (empty describe titles are left out; repeated tests are paired in order). `spec.id` is not used: Playwright's JSON reporter gives a test the id it has in the first project of that run, while the HTML reporter gives every project its own, so two formats, or two runs with different projects, disagree about the id of one test. A renamed or moved test is a removed and an added one.

- **New failures**: tests that fail now and were absent from the baseline or not failed there. A test that failed in both runs is not new.
- **New flaky**: tests flaky in this run that were absent from the baseline or not flaky there.
- **P95 regression**: triggers only when both P95 values are known (not n/a) and the increase exceeds **both** `p95RegressionMinMs` and `p95RegressionPct`. With the defaults (1,000 ms and 20 %), a P95 going from 5,000 to 6,000 ms does not trigger (+1,000 ms and +20 % are not above the limits); 5,000 to 6,001 ms does.

## Problems

Failed tests are grouped by cause. A failed test is described by its last attempt that has an error, a flaky one by its first failed attempt. From the error text TestDrift takes the matcher or action, the locator, and the expected and received values, and writes them as one line:

`getByTestId('total') toHaveText: expected "30.60", received "34.00"`

Two tests are the same problem when the parts that name the cause are equal:

| Kind of failure | Parts that name the cause |
|---|---|
| Assertion | Matcher, custom message, locator, expected value; without a locator and a message, the failing line of code |
| Element not found, ambiguous locator | Locator |
| Element not ready (hidden, disabled, covered, moving) | Locator and the reason |
| Screenshot or snapshot | Matcher and the name of the snapshot |
| Network | Error code and origin |
| Timeout | Action and locator |
| Everything else | First line of the error, and the failing line of code |

The received value is shown but does not count, because it often differs from test to test. Before the comparison, what changes from run to run is masked: numbers, dates and times, UUIDs, and long hexadecimal ids. The rule is a heuristic: it can join two causes that look the same, and split one cause that shows itself in several ways. Problems never influence the verdict.

## Time

Informational; no policy rule depends on it.

| Value | Definition |
|---|---|
| Retries | Duration of every attempt except the last one of each test. |
| Fixed waits | Duration of the steps "Wait for timeout" (`page.waitForTimeout()`), counted once per nesting. Only HTML reports and the TestDrift reporter record Playwright's own steps; otherwise the value is absent, not 0. |
| Lanes | Attempts that overlap in time are in different lanes. Lanes are the parallel slots when the report records them; otherwise a worker's attempts stay together and a replacement worker takes over a free lane. |
| Busy | Sum of all attempts divided by lanes × time from the first start to the last end. |
| Tail | How long only one lane was still busy at the end of the run. |

## History

A history file holds one outcome (passed, failed, flaky, skipped) and one latency per test and run, oldest run first. A run with the same start time as an earlier one replaces it.

| Value | Definition |
|---|---|
| Flip | An executed run whose result (failed or not) differs from the executed run before it. |
| Unstable | Share of executed runs that were flaky or flipped. The first flip does not count, because a single break or fix is a change, not flakiness. |
| New failure | Fails in the latest run and did not fail the last time it ran. |
| Failing | Failed in the latest run and in the one before. |
| Fixed | Passes now, failed the last time it ran, and changed only once. |

## Joining shards

Several reports given at once are the parts of one run when they have no common test, started within six hours of each other, and, if they are numbered, belong to the same split. The joined run has every test, the added counts, and the time from the first start to the last end. Shards that no report covers are named; they do not change the verdict.

A shard can end up without any test, for example when there are more shards than test files. Its JSON report has a shard number, an HTML report has none. A report without tests and without a number is a part of the only run that started around the same time, or of the only one in the same format when every shard wrote two. It is named, and the verdict is that of the joined run. It stays a run of its own when Playwright recorded an error in it: "No tests found" means that a filter matched nothing, and no other report may hide that. It also stays on its own when several runs are around it.

## Verdict

Each policy rule compares an observed value with its threshold and triggers when the value is **greater than** the threshold. The verdict is `FAIL` when any `failOn` rule triggered, otherwise `WARN` when any `warnOn` rule triggered, otherwise `PASS`; compare rules join in only when a baseline is given. The policy format and its defaults are described by [`testdrift.policy.schema.json`](../testdrift.policy.schema.json).
