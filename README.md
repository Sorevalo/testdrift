# TestDrift

**The Playwright report that shows what to fix. Plus a verdict for CI and lint rules that keep tests honest.**

**[Open a Playwright report online](https://testdrift.sorevalo.com)**: drop the report folder, `index.html`, a JSON report, or the ZIP file from CI. Nothing to install, nothing is uploaded.

![The overview of a TestDrift report: 14 failed tests come down to 7 problems, each with its cause](docs/images/report-overview.png)

Playwright's own HTML report lists every failed test. TestDrift reads the same run and answers the questions that come first:

- **What is broken?** Tests that fail for the same reason are one problem, with the cause in one line: the locator, what was expected, and what was there.
- **What is new?** Compare with the main branch or any earlier run: new failures, fixed tests, tests that became slower.
- **What is flaky?** A small history file shows which tests go back and forth, and since when a test has been failing.
- **Where did the time go?** A timeline per worker, the slowest tests, the time spent in retries and fixed waits.

Every failure opens with its code, screenshots, steps, and console output, and copies as a re-run command, a bug report, or a prompt for an AI assistant.

- **Author:** Milan Ivanović ([`@imilann`](https://github.com/imilann)) · Senior QA Engineer / QA Lead
- **Contact:** `support@sorevalo.com` · **License:** MIT

> **Status:** `0.x`, so options and output may still change before `1.0.0`. The core, the ESLint plugin, and the CLI are published on npm (`0.4.2`; the report and the Playwright reporter came with `0.4.0`). Every number in this README is measured; nothing is projected.

---

## Get the report

**On every run**, in place of the default HTML report:

```bash
npm install --save-dev testdrift
```

```ts
// playwright.config.ts
export default defineConfig({
  reporter: [['testdrift/reporter', { history: '.testdrift/history.json' }]],
});
```

**From a report that is there already.** No setup, and reports of older Playwright versions work too:

```bash
npx testdrift report
```

Both write `testdrift-report/`: a page that opens from disk, from a CI artifact, or from any web server and never connects to anything, with the screenshots next to it (or inside it, with `--single-file`). For the 25 tests of this repository's demo the page is 94 kB; Playwright's `index.html` of the same run is 534 kB.

**Without installing anything**, drop the `playwright-report` folder, its `index.html`, a JSON report, or the ZIP file of a CI artifact on [testdrift.sorevalo.com](https://testdrift.sorevalo.com). It is analyzed in the page itself.

**From shards.** Several reports of one run become one report, without blob reports and `merge-reports`. A missing shard is named:

```bash
npx testdrift report shard-1/playwright-report shard-2/playwright-report shard-3/playwright-report
```

![One failed test: its cause, the failing line in its code, and buttons that copy a re-run command, a bug report, or an AI prompt](docs/images/report-test.png)

All options are in the [CLI README](packages/cli/README.md).

---

## Gate pull requests

`testdrift check` turns the same report into an exit code: `0` for `PASS` (and `WARN`), `1` for `FAIL`, `2` when it could not decide. A policy file sets the limits.

```yaml
- name: TestDrift
  if: ${{ !cancelled() }}
  run: npx testdrift check --format github
```

On GitHub the summary of the job starts with the problems and the command that runs them again, and annotations appear at the failing line in the pull request, one per cause. A run with zero tests is a `FAIL`, not a green check.

---

## Why TestDrift Exists

Test suites rarely break overnight; they drift:

1. **In the code.** Fixed waits come back through `new Promise(r => setTimeout(...))` or `sleep()` helpers once `waitForTimeout` is banned; module-level mutable state leaks between tests and breaks parallel runs; `test.describe.serial` appears without an explanation; tautological assertions such as `expect(true).toBe(true)` pad tests. AI coding assistants can produce these patterns quickly, so a lint gate matters more than it used to.
2. **In CI.** Retries pass quietly, one parallel worker becomes the bottleneck, skipped tests pile up without tickets, or a filter mistake produces a green run with zero tests.

TestDrift addresses both:

1. **`testdrift` (CLI and Playwright reporter):** `testdrift report` writes the interactive report; `testdrift check` judges a run, optionally against a baseline, by a versioned `testdrift.policy.json`, and prints Markdown, JSON, or GitHub annotations with an exit code.
2. **TestDrift Web:** the same report viewer and the same `@sorevalo/testdrift-core` engine in a browser. Its security policy forbids every network connection (Content-Security-Policy `connect-src 'none'`), so reports never leave the device. Once the page has loaded it asks for nothing more, its examples included: a test in CI switches the network off, uses every view, and expects no request.
3. **`@sorevalo/eslint-plugin-testdrift`:** flat-config presets (`recommended`, `strict`, `typed`) built on top of `eslint-plugin-playwright`, plus 4 rules for patterns it does not cover.

---

## Architecture

```text
                ┌──────────────────────────────┐
                │   @sorevalo/testdrift-core   │
                │  Pure TypeScript, 0 deps,    │
                │  no Node or DOM globals      │
                └──────────────┬───────────────┘
                               │ report model, verdict, Markdown
              ┌────────────────┴────────────────┐
              ▼                                 ▼
┌───────────────────────────┐     ┌────────────────────────────┐
│  testdrift                │     │  TestDrift Web             │
│  report · check           │     │  Web Worker + strict CSP   │
│  testdrift/reporter       │     │  no network access         │
└─────────────┬─────────────┘     └──────────────┬─────────────┘
              │          ┌───────────────┐       │
              └─────────▶│ report viewer │◀──────┘
                         └───────────────┘
┌──────────────────────────────────────────────────────────────┐
│  @sorevalo/eslint-plugin-testdrift                           │
│  presets over eslint-plugin-playwright + 4 custom rules      │
└──────────────────────────────────────────────────────────────┘
```

The CLI and the web app produce identical verdicts and Markdown for every JSON report in `fixtures/reports/` and every HTML report in `fixtures/reports-html/`; a parity test in real Chromium checks this. Design decisions: [one core and presets](docs/adr/0001-single-core-and-presets.md), [no WebAssembly and a strict CSP](docs/adr/0002-no-wasm-strict-csp.md), [deterministic output and SVG charts](docs/adr/0003-determinism-and-svg-charts.md), [HTML report input](docs/adr/0004-html-report-input.md), [an own report viewer](docs/adr/0005-report-viewer.md).

---

## Why Not Just the HTML Report, `eslint-plugin-playwright`, or a Dashboard?

- **The Playwright HTML report** shows one run, test by test. It does not say that eighteen failures are eight problems, compare two runs, remember earlier ones, or decide whether a pull request may merge. TestDrift does, and reads the data inside the report you already have. What it leaves to Playwright is the trace viewer: a trace is copied next to the report, together with the `npx playwright show-trace` command that opens it.

- **`eslint-plugin-playwright`** already provides rules such as `no-wait-for-timeout`, `no-networkidle`, `no-raw-locators`, `no-nth-methods`, `no-unnecessary-assertions`, `require-tags`, and `require-annotation-reason`. TestDrift configures them in its presets and adds only `no-sleep-bypass`, `no-module-state`, `serial-needs-reason`, and `no-trivial-assertions`. Which preset enables which rule, and a bug-zoo table of antipatterns, are in [`docs/RULES.md`](docs/RULES.md).
- **Hosted dashboards** (Allure TestOps, Currents, ReportPortal) keep history on a server. TestDrift keeps it in a file that you store where you like, for teams whose reports cannot leave their machines or CI runners.

---

## Quickstart

### From npm (no clone)

Judge the report that Playwright's HTML reporter wrote, or a JSON report:

```bash
npm install --save-dev testdrift
npx playwright test
npx testdrift check --report playwright-report
```

It prints the Markdown verdict and exits `0`, `1`, or `2`. Options, formats, policy files, and a GitHub Actions example are in the [CLI README](packages/cli/README.md).

Lint Playwright specs with the ESLint plugin:

```bash
npm install --save-dev eslint @sorevalo/eslint-plugin-testdrift
# for TypeScript specs:
npm install --save-dev typescript-eslint
```

```js
// eslint.config.mjs
import testdrift from '@sorevalo/eslint-plugin-testdrift';

export default [{ ...testdrift.configs.recommended, files: ['tests/**/*.js'] }];
```

TypeScript specs, the `strict` and `typed` presets, and CommonJS configs are covered in the [ESLint plugin README](packages/eslint-plugin/README.md).

### From source

```bash
git clone https://github.com/Sorevalo/testdrift.git
cd testdrift
npm ci
npm run build
node packages/cli/dist/cli.js check --report fixtures/reports/flaky.json --format md
# prints the Markdown verdict and exits 1 (this sample is designed to FAIL)
node packages/cli/dist/cli.js report fixtures/showcase --baseline fixtures/showcase/baseline.html --open
# writes the report in the pictures above and opens it
```

Run the web app from source:

```bash
npm run build:web
```

```bash
npm run serve:web
```

`build:web` builds `apps/web/dist` and checks it with `scripts/verify-dist.mjs`; `serve:web` serves it at `http://127.0.0.1:47318` with the production headers from `apps/web/public/_headers`. The end-to-end tests need Chromium (`npx playwright install chromium`) and run with `npm run e2e`.

Requires Node `22.18.x` for development. The published packages support Node `^22.13.0 || >=24` (the same range as ESLint 10).

---

## Metrics & Limitations

Exact definitions are in [`docs/METRICS.md`](docs/METRICS.md).

- **Flaky in this run:** `status === 'flaky'`, or several attempts ending in a pass. One report cannot measure a flake rate; a history file (`--history`) can.
- **Problems:** failures with the same matcher or action, locator, and expected value, after numbers, ids, and times are masked. It is a heuristic: two causes that look the same are one problem. Problems never influence the verdict.
- **P50 / P95:** nearest-rank over the last attempt of each executed test, computed only when at least `limits.minSampleForPercentiles` tests ran (default 20); otherwise shown as "n/a".
- **Worker load:** latency per `parallelIndex`. **Worker restarts** mostly follow failing tests and are informational only. Both need JSON reports: the HTML report does not record `parallelIndex`, so they show as "n/a". The timeline works for both.
- **HTML reports:** read from their data, not from the viewer. Tested with Playwright `1.65.1`; the older containers (`1.54` and before, `1.55` to `1.58`) are read as Playwright's source wrote them. Even an empty run's `index.html` is about 517 kB, so `limits.maxReportBytes` must stay above about 520,000. A report written with `onlyFailures` lists only failing and flaky tests, and TestDrift cannot tell.
- **Compare mode:** pairs tests by file, titles, and project, so a JSON report can be compared with an HTML report.
- **Spec Scan (Lite)** in the web app is a heuristic preview; the ESLint plugin is authoritative.
- **Versioning:** `0.x`; the API and the policy schema (`version: 1`) may still change before `1.0.0`.

---

## Engineering Standards & AI Governance

- Engineering rules, TypeScript strictness, determinism contracts, and CSP invariants: [`AGENTS.md`](AGENTS.md).
- How AI assistance is used and reviewed in this repository: [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md). Architecture decisions: [`docs/adr/`](docs/adr/).
- The rules shipped here lint this repository's own tests in CI.

---

## Privacy, NDA & Trademarks

All reports, specs, and demo tests in this repository are synthetic. No employer or client code, domains, or telemetry appear anywhere in it.

*Playwright is a trademark of Microsoft Corporation. TestDrift is an independent open-source project and is not affiliated with or endorsed by Microsoft.*

---

## Supply Chain

- **Pin cutoff:** dev dependencies published on or before `2026-11-23` (UTC), enforced by `scripts/check-pins.mjs`; security exceptions are listed with advisory links in `scripts/pin-exceptions.json`.
- **npm settings:** `save-exact`, `ignore-scripts`, `engine-strict`, `audit-level=high`; CI installs with `npm ci`.
- **Releases:** published on npm from GitHub Actions ([`release.yml`](.github/workflows/release.yml)) with npm Trusted Publishing and provenance: [`@sorevalo/testdrift-core`](https://www.npmjs.com/package/@sorevalo/testdrift-core), [`@sorevalo/eslint-plugin-testdrift`](https://www.npmjs.com/package/@sorevalo/eslint-plugin-testdrift), and [`testdrift`](https://www.npmjs.com/package/testdrift). From `0.4.1` on, every release has a tag and [notes on GitHub](https://github.com/Sorevalo/testdrift/releases).
- **Measured status** (release `0.4.2`; the same commands run in CI on every pull request; updated at each release):
  - **Tests:** 1388 Vitest tests in 58 files across the core, the ESLint plugin, the CLI and its reporter, the report viewer, the web app, and the repository scripts.
  - **End-to-end:** 168 Playwright tests in Chromium: the built web app, served with the production headers, and the page that `testdrift report` writes, opened from disk. They cover every view, the keyboard, addresses and the back button, report folders, ZIP artifacts, several runs at once, history, screenshots, the policy panel, copying, no network connections from the page or its Worker, no request at all while everything is used with the network switched off, XSS payloads and 20,000-test reports, 390 px and 1440 px layouts, the guides, the pages without JavaScript, what search engines and shared links read, and an axe-core gate (no serious or critical violations, Night and Day).
  - **Parity:** the web app and the CLI give the same verdict and byte-identical Markdown for all 7 JSON and 8 HTML report fixtures, 6 compare pairs (2 JSON, 2 HTML, 2 mixed), and a custom policy.
  - **Dogfooding:** the 25 demo tests and the web app's e2e specs are linted with `configs.strict` (0 findings); the demo run (its JSON report and its unmodified HTML report) and the e2e run are gated with `testdrift check` (`PASS`).
  - **Speed:** a 20,000-test JSON report (6.4 MB) is analyzed in 66 ms, the same tests as an HTML report in 169 ms (median of 7 runs, Node `22.18.0`, darwin arm64; `npm run bench`).
  - **Packages:** `publint --strict` and `@arethetypeswrong/cli` pass for all three packages; packed sizes: core 78.3 kB, ESLint plugin 15.9 kB, CLI with the report viewer 61.0 kB.
  - **Consumer smoke:** the packed tarballs install and run on Node `22.13.0` and the latest Node 24 (CLI on JSON and HTML reports, `testdrift report`, `testdrift/reporter` without Playwright installed, ESM and CommonJS ESLint configs without `typescript-eslint`, then a TypeScript spec with `typescript-eslint`).
  - **`npm audit`:** 0 vulnerabilities.
  - **Bundle sizes** (web app, checked by `scripts/verify-dist.mjs`): `index.html` 17.1 kB; JavaScript 143.5 kB gzip in total (page with the report viewer 25.4 kB, Worker with the core and the four examples 118.2 kB, of which 45 kB are the screenshots of an example); CSS 9.7 kB gzip. Budgets: 30 kB, 150 kB, and 12 kB.
