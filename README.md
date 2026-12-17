# TestDrift

> **Status:** `v0.1` in active development. The core, the ESLint plugin, and the CLI are published on npm (`0.1.1`); the browser analyzer follows. Every number in this README is measured by CI; nothing is projected.

**Playwright test-discipline linting and deterministic JSON report diagnostics, sharing one TypeScript core.**

- **Author:** Milan Ivanović ([`@imilann`](https://github.com/imilann)) · Senior QA Engineer / QA Lead
- **Contact:** `support@sorevalo.com` · **License:** MIT
- **Web app:** `https://testdrift.sorevalo.com` *(not live yet)*

---

## Why TestDrift Exists

Test suites rarely break overnight; they drift:

1. **In the code.** Fixed waits come back through `new Promise(r => setTimeout(...))` or `sleep()` helpers once `waitForTimeout` is banned; module-level mutable state leaks between tests and breaks parallel runs; `test.describe.serial` appears without an explanation; tautological assertions such as `expect(true).toBe(true)` pad tests. AI coding assistants can produce these patterns quickly, so a lint gate matters more than it used to.
2. **In CI.** Retries pass quietly, one parallel worker becomes the bottleneck, skipped tests pile up without tickets, or a filter mistake produces a green run with zero tests.

TestDrift addresses both:

1. **`@sorevalo/eslint-plugin-testdrift`:** flat-config presets (`recommended`, `strict`, `typed`) built on top of `eslint-plugin-playwright`, plus 4 rules for patterns it does not cover.
2. **`@sorevalo/testdrift` (CLI):** evaluates a Playwright `--reporter=json` report, optionally against a baseline report, using a versioned `testdrift.policy.json`. It prints Markdown, JSON, or a GitHub Step Summary and exits with:
   - `0`: `PASS` (or `WARN` without `--strict`)
   - `1`: `FAIL` (or `WARN` with `--strict`)
   - `2`: usage, file, policy, or parse error
3. **TestDrift Web:** runs the same `@sorevalo/testdrift-core` engine inside a browser Web Worker. Its security policy forbids every network connection (Content-Security-Policy `connect-src 'none'`), so reports never leave the device.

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
│  @sorevalo/testdrift CLI  │     │  TestDrift Web             │
│  testdrift check          │     │  Web Worker + strict CSP   │
│  exit 0 / 1 / 2           │     │  no network access         │
└───────────────────────────┘     └────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│  @sorevalo/eslint-plugin-testdrift                           │
│  presets over eslint-plugin-playwright + 4 custom rules      │
└──────────────────────────────────────────────────────────────┘
```

The CLI and the web app produce identical verdicts and Markdown for every report in `fixtures/reports/`; a parity test in real Chromium checks this.

---

## Why Not Just `eslint-plugin-playwright`, the HTML Report, or a Dashboard?

- **`eslint-plugin-playwright`** already provides rules such as `no-wait-for-timeout`, `no-networkidle`, `no-raw-locators`, `no-nth-methods`, `no-unnecessary-assertions`, `require-tags`, and `require-annotation-reason`. TestDrift configures them in its presets and adds only `no-sleep-bypass`, `no-module-state`, `serial-needs-reason`, and `no-trivial-assertions`. Which preset enables which rule, and a bug-zoo table of antipatterns, are in [`docs/RULES.md`](docs/RULES.md).
- **The Playwright HTML report** is the right tool for debugging one failure with screenshots and traces; it does not gate CI on a policy or compare two runs.
- **Hosted dashboards** (Allure TestOps, Currents, ReportPortal) keep history on a server. TestDrift is stateless and local, for teams whose reports cannot leave their machines or CI runners.

---

## Quickstart

### From npm (no clone)

Judge a Playwright JSON report with the CLI:

```bash
PLAYWRIGHT_JSON_OUTPUT_NAME=report.json npx playwright test --reporter=json
npx @sorevalo/testdrift check --report report.json
```

`npx @sorevalo/testdrift check --report <file>` prints the Markdown verdict and exits `0`, `1`, or `2`. Options, formats, policy files, and a GitHub Actions example are in the [CLI README](packages/cli/README.md).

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

Requires Node `22.18.x` for development. The published packages support Node `^22.13.0 || >=24` (the same range as ESLint 10).

---

## Metrics & Limitations

A single Playwright JSON report cannot measure a historical flake rate. TestDrift separates single-run signals from cross-run comparison; exact definitions are in [`docs/METRICS.md`](docs/METRICS.md).

- **Flaky in this run:** `status === 'flaky'`, or several attempts ending in a pass.
- **P50 / P95:** nearest-rank over the last attempt of each executed test, computed only when at least `limits.minSampleForPercentiles` tests ran (default 20); otherwise shown as "n/a".
- **Worker load:** latency per `parallelIndex`, valid for one unmerged report. **Worker restarts** mostly follow failing tests and are informational only.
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
- **Releases:** `0.1.1` of all three packages is published on npm: [`@sorevalo/testdrift-core`](https://www.npmjs.com/package/@sorevalo/testdrift-core), [`@sorevalo/eslint-plugin-testdrift`](https://www.npmjs.com/package/@sorevalo/eslint-plugin-testdrift), and [`@sorevalo/testdrift`](https://www.npmjs.com/package/@sorevalo/testdrift). The first `0.1.0` of each package was a manual bootstrap publish, because a trusted publisher can only be configured for a package that already exists; it has no provenance attestation. `0.1.1` was published from GitHub Actions ([`release.yml`](.github/workflows/release.yml), run on `main`) with npm Trusted Publishing and carries an npm provenance attestation.
- **Measured status** (CI on `main`, end of the CLI phase; updated at the end of each development phase):
  - **Tests:** 620 Vitest tests in 26 files across the core, the ESLint plugin, the CLI, and the repository scripts.
  - **Dogfooding:** the 25 demo tests are linted with `configs.strict` (0 findings), and the demo run is gated with `testdrift check --format github` (`PASS`).
  - **Packages:** `publint --strict` and `@arethetypeswrong/cli` pass for all three packages; packed sizes: core 27.4 kB, ESLint plugin 15.9 kB, CLI 12.8 kB.
  - **Consumer smoke:** the packed tarballs install and run on Node `22.13.0` and the latest Node 24 (CLI, ESM and CommonJS ESLint configs without `typescript-eslint`, then a TypeScript spec with `typescript-eslint`).
  - **`npm audit`:** 0 vulnerabilities.
  - **Bundle sizes:** the web app is not built yet.
