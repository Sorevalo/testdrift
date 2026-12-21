# TestDrift

> **Status:** `v0.3` in active development. The core, the ESLint plugin, and the CLI (`testdrift`) are published on npm (`0.3.0`); the browser analyzer runs at [testdrift.sorevalo.com](https://testdrift.sorevalo.com) on Cloudflare Pages. Every number in this README is measured; nothing is projected.

**Playwright test-discipline linting and deterministic diagnostics for JSON or HTML reports, sharing one TypeScript core.**

- **Author:** Milan Ivanović ([`@imilann`](https://github.com/imilann)) · Senior QA Engineer / QA Lead
- **Contact:** `support@sorevalo.com` · **License:** MIT
- **Web app:** [testdrift.sorevalo.com](https://testdrift.sorevalo.com)

---

## Why TestDrift Exists

Test suites rarely break overnight; they drift:

1. **In the code.** Fixed waits come back through `new Promise(r => setTimeout(...))` or `sleep()` helpers once `waitForTimeout` is banned; module-level mutable state leaks between tests and breaks parallel runs; `test.describe.serial` appears without an explanation; tautological assertions such as `expect(true).toBe(true)` pad tests. AI coding assistants can produce these patterns quickly, so a lint gate matters more than it used to.
2. **In CI.** Retries pass quietly, one parallel worker becomes the bottleneck, skipped tests pile up without tickets, or a filter mistake produces a green run with zero tests.

TestDrift addresses both:

1. **`@sorevalo/eslint-plugin-testdrift`:** flat-config presets (`recommended`, `strict`, `typed`) built on top of `eslint-plugin-playwright`, plus 4 rules for patterns it does not cover.
2. **`testdrift` (CLI):** evaluates a Playwright JSON report (`--reporter=json`) or HTML report (`playwright-report/`), optionally against a baseline report, using a versioned `testdrift.policy.json`. It prints Markdown, JSON, or a GitHub Step Summary and exits with:
   - `0`: `PASS` (or `WARN` without `--strict`)
   - `1`: `FAIL` (or `WARN` with `--strict`)
   - `2`: usage, file, policy, or parse error
3. **TestDrift Web:** reads a Playwright JSON or HTML report and runs the same `@sorevalo/testdrift-core` engine inside a browser Web Worker. Its security policy forbids every network connection (Content-Security-Policy `connect-src 'none'`), so reports never leave the device.

---

## Architecture

```text
                ┌──────────────────────────────┐
                │   @sorevalo/testdrift-core   │
                │  Pure TypeScript, 0 deps,    │
                │  no Node or DOM globals      │
                └──────────────┬───────────────┘
                               │
              ┌────────────────┴────────────────┐
              ▼                                 ▼
┌───────────────────────────┐     ┌────────────────────────────┐
│  testdrift CLI            │     │  TestDrift Web             │
│  testdrift check          │     │  Web Worker + strict CSP   │
│  exit 0 / 1 / 2           │     │  no network access         │
└───────────────────────────┘     └────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│  @sorevalo/eslint-plugin-testdrift                           │
│  presets over eslint-plugin-playwright + 4 custom rules      │
└──────────────────────────────────────────────────────────────┘
```

The CLI and the web app produce identical verdicts and Markdown for every JSON report in `fixtures/reports/` and every HTML report in `fixtures/reports-html/`; a parity test in real Chromium checks this. Design decisions: [one core and presets](docs/adr/0001-single-core-and-presets.md), [no WebAssembly and a strict CSP](docs/adr/0002-no-wasm-strict-csp.md), [deterministic output and SVG charts](docs/adr/0003-determinism-and-svg-charts.md), [HTML report input](docs/adr/0004-html-report-input.md).

---

## Why Not Just `eslint-plugin-playwright`, the HTML Report, or a Dashboard?

- **`eslint-plugin-playwright`** already provides rules such as `no-wait-for-timeout`, `no-networkidle`, `no-raw-locators`, `no-nth-methods`, `no-unnecessary-assertions`, `require-tags`, and `require-annotation-reason`. TestDrift configures them in its presets and adds only `no-sleep-bypass`, `no-module-state`, `serial-needs-reason`, and `no-trivial-assertions`. Which preset enables which rule, and a bug-zoo table of antipatterns, are in [`docs/RULES.md`](docs/RULES.md).
- **The Playwright HTML report** is the right tool for debugging one failure with screenshots and traces; it does not gate CI on a policy or compare two runs. TestDrift does not replace it: the CLI and the web app read the data inside the HTML report you already have, so the same `playwright-report/` folder can be judged and compared without adding the JSON reporter.
- **Hosted dashboards** (Allure TestOps, Currents, ReportPortal) keep history on a server. TestDrift is stateless and local, for teams whose reports cannot leave their machines or CI runners.

---

## Quickstart

### From npm (no clone)

Judge a Playwright JSON report with the CLI:

```bash
npm i -D testdrift
PLAYWRIGHT_JSON_OUTPUT_NAME=report.json npx playwright test --reporter=json
npx testdrift check --report report.json
```

Already have `playwright-report/` from Playwright's HTML reporter? Pass the folder:

```bash
npx testdrift check --report playwright-report
```

`npx testdrift check --report <file|dir>` prints the Markdown verdict and exits `0`, `1`, or `2`. Options, formats, policy files, and a GitHub Actions example are in the [CLI README](packages/cli/README.md).

To try it without installing anything, open [testdrift.sorevalo.com](https://testdrift.sorevalo.com) and choose or drop `playwright-report/index.html` or a JSON report; the file stays in your browser.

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

A single Playwright report cannot measure a historical flake rate. TestDrift separates single-run signals from cross-run comparison; exact definitions are in [`docs/METRICS.md`](docs/METRICS.md).

- **Flaky in this run:** `status === 'flaky'`, or several attempts ending in a pass.
- **P50 / P95:** nearest-rank over the last attempt of each executed test, computed only when at least `limits.minSampleForPercentiles` tests ran (default 20); otherwise shown as "n/a".
- **Worker load:** latency per `parallelIndex`, valid for one unmerged report. **Worker restarts** mostly follow failing tests and are informational only. Both need a JSON report: the HTML report does not record `parallelIndex`, so they show as "n/a".
- **HTML reports** (tested with Playwright `1.65.1`): read from their data, not from the viewer, so even an empty run's `index.html` is about 517 KB and `limits.maxReportBytes` must stay above about 520,000. An HTML report written with `onlyFailures` lists only failing and flaky tests, and TestDrift cannot tell.
- **Compare mode:** pairs tests by `spec.id` + project and reports new failures, new flaky tests, added and removed tests, and P95 regressions above both an absolute and a relative threshold.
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
- **Releases:** published on npm from GitHub Actions ([`release.yml`](.github/workflows/release.yml)) with npm Trusted Publishing and provenance: [`@sorevalo/testdrift-core`](https://www.npmjs.com/package/@sorevalo/testdrift-core), [`@sorevalo/eslint-plugin-testdrift`](https://www.npmjs.com/package/@sorevalo/eslint-plugin-testdrift), and [`testdrift`](https://www.npmjs.com/package/testdrift).
- **Measured status** (release `0.3.0`; the same commands run in CI on every pull request; updated at each release):
  - **Tests:** 1053 Vitest tests in 40 files across the core, the ESLint plugin, the CLI, the web app, and the repository scripts.
  - **End-to-end:** 84 Playwright tests of the built web app in Chromium, served with the production headers: theme, the "Analyzing…" indicator, security headers, no network connections from the page or its Worker, every bundled sample, policy import and export (a real download), drag and drop, "Copy PR Markdown", XSS payloads and a 20,000-test report as JSON and as HTML, an unsupported HTML report, 390 px and 1440 px layouts, and an axe-core gate (no serious or critical violations, Night and Day).
  - **Parity:** the web app and the CLI give the same verdict and byte-identical Markdown for all 7 JSON and 7 HTML report fixtures, 6 compare pairs (2 JSON, 2 HTML, 2 mixed), and a custom policy.
  - **Dogfooding:** the 25 demo tests and the web app's e2e specs are linted with `configs.strict` (0 findings); the demo run (its JSON report and its unmodified HTML report) and the e2e run are gated with `testdrift check` (`PASS`).
  - **Packages:** `publint --strict` and `@arethetypeswrong/cli` pass for all three packages; packed sizes: core 43.5 kB, ESLint plugin 15.9 kB, CLI 14.6 kB.
  - **Consumer smoke:** the packed tarballs install and run on Node `22.13.0` and the latest Node 24 (CLI on JSON and HTML reports, ESM and CommonJS ESLint configs without `typescript-eslint`, then a TypeScript spec with `typescript-eslint`).
  - **`npm audit`:** 0 vulnerabilities.
  - **Bundle sizes** (web app, checked by `scripts/verify-dist.mjs`): `index.html` 17.6 kB; JavaScript 35.8 kB gzip in total (page 7.4 kB, Worker with the core and the six sample reports 27.8 kB); CSS 3.5 kB gzip. Budgets: 30 kB, 45 kB, and 12 kB.
