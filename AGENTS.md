# TestDrift — Engineering Standard & Coding Conventions

This file is the canonical engineering standard for **TestDrift**. It applies equally to human contributors and to AI coding agents. If a rule here cannot be satisfied without a workaround, **stop and ask** instead of inventing a silent workaround.

---

## 1. Product & Scope

- **Product:** **TestDrift** (`https://testdrift.sorevalo.com`, repo `https://github.com/Sorevalo/testdrift`, MIT license). One clear job: turn Playwright JSON or HTML reports into a report that shows what to fix and an explainable **`PASS` / `WARN` / `FAIL`** verdict and PR summary, and lint Playwright test source for discipline leaks (including patterns AI assistants commonly produce).
- **Six workspaces, one shared core (npm workspaces monorepo):**
  1. `packages/core` (`@sorevalo/testdrift-core`): pure TypeScript, `lib: ["ES2023"]`. **Zero Node APIs (`node:*`, `fs`, `path`, `process`), zero DOM/browser globals, zero runtime dependencies.** Owns report parsing, metrics, `compareRuns`, failure grouping, joining shards, history, the report model, policy validation and evaluation, Markdown rendering, `scanSpecLite`, and the shared `ANNOTATION_REASON_PATTERN` constant.
  2. `packages/eslint-plugin` (`@sorevalo/eslint-plugin-testdrift`): flat-config presets (`recommended`, `strict`, `typed`) + exactly 4 custom AST rules (§5).
  3. `packages/cli` (`testdrift`, unscoped, `bin: { "testdrift": "./dist/cli.js" }`): writes reports, evaluates them, and exits `0`, `1`, or `2` (§6). Also exports the Playwright reporter `testdrift/reporter`. The library packages keep the `@sorevalo` scope.
  4. `apps/report-viewer` (`private: true`): the interface of the report, in TypeScript and CSS without a framework or a runtime dependency. Vite builds it into one script and one stylesheet in `packages/cli/viewer/`, which the CLI writes into generated pages; `apps/web` bundles the same sources (§8).
  5. `apps/web` (`private: true`): static, browser-only analyzer on Cloudflare Pages. Reports are parsed and judged **only inside a Web Worker**. The main thread's own modules import core **types only** (`import type`) plus a small typed message protocol; the viewer additionally uses core's formatting and command helpers.
  6. `examples/demo` (`private: true`): small synthetic Playwright project. **Default mode** is clean and must `PASS` in CI dogfooding. **Fixture mode** (`TESTDRIFT_FIXTURE_MODE=1`) enables deliberate faults (a retry-dependent failure, slow tests, an unreasoned skip, an outage, an overlay, a lost shipping cost) and is used only to generate fixtures; `TESTDRIFT_SHOWCASE=1` runs it in two projects with screenshots.
- **Strictly forbidden:** any employer or client code, names, domains, or reports (even sanitized); runtime network calls; analytics; cookies; `localStorage` / `sessionStorage` / IndexedDB; WASM parsers (`'wasm-unsafe-eval'` is forbidden); inline `<script>` / `<style>` / `style=` (one exception: the page that the CLI generates, §6); Cloudflare Functions, D1, or KV.
- **Public content rules:** the author's name and the public contact `support@sorevalo.com` may appear in public files. Never commit private emails, street addresses, account identifiers, tokens, or local machine paths. Never publish a number, benchmark, or claim that was not measured in this repository.
- **No price wording in `apps/web` copy:** never use `price`, `pricing`, `free`, `cost`, `euro`, `eur`, `usd`, `rsd`, `€`, `$` in `apps/web` HTML, meta tags, JSON-LD, or legal pages (write "zero-dependency", not "dependency-free"). This check applies to HTML and copy only, never to bundled JS or fixture data.

## 2. TypeScript & Packaging

- **Compiler flags (all workspaces):** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `noImplicitOverride`. `any` is banned (`@typescript-eslint/no-explicit-any: error`); untrusted data enters as `unknown` and is narrowed by typed guards ("parse, don't validate").
- **Publishable packages (`packages/*`):**
  - ESM-only (`"type": "module"`), built with `tsc -b` (no bundler), explicit `"exports"` and `"types"`, `"sideEffects": false`, `"files": ["dist", "README.md", "LICENSE"]` (the CLI also ships `viewer`), `"publishConfig": { "access": "public" }`, and an own `README.md`.
  - **`LICENSE` in every package:** npm packs only the `LICENSE` inside the package directory, never the monorepo root one. Each `packages/*` directory holds an identical copy of the root `LICENSE`, and a CI check fails if any copy differs from the root file.
  - `"engines": { "node": "^22.13.0 || >=24" }` (the same value in all three packages). Rationale: Node 20 is past end-of-life; 22.12 is the first 22.x release where `require()` of ES modules works without a flag, so CommonJS ESLint configs can load the ESM presets; and the `eslint@10` peer itself requires `^20.19.0 || ^22.13.0 || >=24`, which makes 22.13.0 the effective floor and excludes Node 23. The consumer smoke job (below) proves this on Node `22.13.0` (the declared minimum) and the latest Node 24.
  - `"repository": { "type": "git", "url": "git+https://github.com/Sorevalo/testdrift.git", "directory": "packages/<name>" }`, `"license": "MIT"`, and `"author"` set to the natural-person author.
  - `packages/cli` emits `#!/usr/bin/env node` at the top of `dist/cli.js`.
- **Dependency ranges in published packages:**
  - Internal workspace dependencies use the **exact** shared version (e.g. `"0.1.0"`), never `"workspace:*"`.
  - `eslint-plugin-playwright` is a regular `dependency` with a caret range whose minimum equals the pinned dev version (e.g. `"^2.12.2"`). These ranges are edited by hand; `save-exact` applies to the root dev toolchain.
  - `eslint` is a `peerDependency` (`"^10.0.0"` for `0.x`; ESLint 9 support is a roadmap item, not a claim). `typescript-eslint` is an **optional** peer (`peerDependenciesMeta`), needed only by `configs.typed`.
  - **Runtime imports of the published plugin:** only `eslint-plugin-playwright` and `@sorevalo/testdrift-core`. Rule modules are typed with `import type` from `eslint` (a peer). `@typescript-eslint/utils`, `@typescript-eslint/parser`, and `@typescript-eslint/rule-tester` are dev dependencies for tests only: never imported at runtime and never referenced from emitted `.d.ts` files. Importing the plugin must work in a project that has no `typescript-eslint` installed.
- **One version for all three packages.** `scripts/sync-version.mjs` bumps `core`, `eslint-plugin`, and `cli` together and rewrites the internal exact dependencies; CI fails if the versions or the internal dependency pins disagree.
- **Package integrity in CI:** `npm pack --dry-run`, `publint`, `@arethetypeswrong/cli`, plus a **consumer smoke job**: pack all three tarballs, install them into an empty directory on Node `22.13.0` and the latest Node 24 (outside the monorepo's root `engines`), then run `testdrift --help`, run `testdrift check` and `testdrift report` on a fixture, load `testdrift/reporter` without Playwright installed, and lint a `.js` fixture through both an `eslint.config.mjs` and an `eslint.config.cjs` that load `configs.recommended`, **without** `typescript-eslint` installed. A second step installs `typescript-eslint` and lints a `.ts` fixture with `languageOptions.parser` set to `tseslint.parser` plus `configs.recommended`.

## 3. Supply Chain

- **Root toolchain:** root `package.json` is `"private": true` with `"engines": { "node": ">=22.18.0 <23" }`; `.node-version` = `22.18.0`; `.npmrc` = `save-exact=true`, `ignore-scripts=true`, `engine-strict=true`, `audit-level=high`.
- **Pin cutoff `2026-11-23` (UTC, inclusive):** every pinned dev dependency version must have been published on or before the cutoff, i.e. before `2026-11-24T00:00:00Z`. `scripts/check-pins.mjs` verifies this with `npm view <pkg> time --json` and fails otherwise. The lockfile is generated once with `npm install --before=2026-11-24T00:00:00Z` (the same boundary; this covers transitive dependencies), committed, and CI uses `npm ci`.
- **Security exception:** a newer version may bypass the cutoff only when it fixes a published advisory that affects this repository. Each exception lives in `scripts/pin-exceptions.json` with the package, version, advisory link, and reason; `check-pins` reads that file.
- **Intended pins (each confirmed by `check-pins` in Phase 0):** `typescript@6.0.3` (must stay `<6.1.0`; `typescript-eslint` 8.x rejects newer TypeScript with `ERESOLVE`), `eslint@10.15.0`, `eslint-plugin-playwright@2.12.2`, `typescript-eslint` / `@typescript-eslint/utils` / `@typescript-eslint/rule-tester` / `@typescript-eslint/parser` at `8.73.0`, `@playwright/test@1.65.1` (or `1.65.2` only via a documented security exception), `vite@8.3.8`, `vitest@5.1.1`, `@types/node@22.20.5`; `publint`, `@arethetypeswrong/cli`, and `@axe-core/playwright` resolved in Phase 0. **No `jsdom`.**
- **New dependencies:** any dependency not listed above needs a one-line justification in the commit message and follows the same cutoff rule.
- **Playwright browsers:** because `ignore-scripts=true`, browsers are installed explicitly (`npx playwright install --with-deps chromium`) in CI and locally, never inside the Cloudflare Pages build.
- **GitHub Actions:** every action is pinned by full commit SHA; `persist-credentials: false`; workflow-level `permissions: contents: read`; elevated permissions only on the single job that needs them.
- **npm Trusted Publishing (`release.yml`):**
  - Runs on Node `22.18.0` and upgrades npm to an **exact** version, `npm install -g npm@<NPM_RELEASE_VERSION>`, where `NPM_RELEASE_VERSION` is `>=11.5.1`, written in `release.yml`, and checked by `check-pins`. Never `@latest`. There is no Node 24 release job (it would conflict with the root `engines` + `engine-strict`).
  - Trigger: `workflow_dispatch` only. The publish job uses `environment: release` (required reviewer) and is the only job with `permissions: id-token: write`.
  - Steps: `npm ci` → full test, lint, and build → `sync-version` consistency check → abort if the version already exists on the registry → publish in order `core` → `eslint-plugin` → `cli` with `npm publish --provenance --access public`. npm versions are immutable, so a partial publish is fixed forward with the next patch version.
  - After the publish job, `github-release` tags the released commit as `v<version>` and creates a GitHub Release with notes: links to the packages, then GitHub's list of the pull requests since the previous release. It is the only job with `permissions: contents: write`; it has no `id-token`, checks nothing out, installs nothing, and runs only the `gh` of the runner. If it fails, the packages are on npm already, so it is run again alone.
  - Provenance requires a **public** source repository. A trusted publisher can only be configured for a package that already exists, so the first version of a new package is published manually by the owner.

## 4. Repository Workflow & AI Usage

- `main` must always pass `npm run build`, `npm run lint`, and `npm test` (the tests need the build). Once the repository is public, larger features land through a branch and pull request, and `main` is protected by a ruleset that requires green CI.
- Commits are small and focused, use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`), and are authored with `41792960+imilann@users.noreply.github.com`.
- AI-assisted changes are reviewed by the human author before they merge. `docs/AI_WORKFLOW.md` describes only the tools and review steps actually used in this repository. The lint rules shipped here run on this repository's own tests (dogfooding).
- `AGENTS.md` is the only agent instruction file in this repository. There is no `CLAUDE.md`, `CLAUDE.local.md` or tool-specific copy of these rules; agents that support the AGENTS.md standard read this file directly.

## 5. `packages/eslint-plugin`

- **Presets** are exported as single flat-config objects without `files`, so users scope them themselves (`{ ...configs.recommended, files: ['tests/**/*.ts'] }`). A preset never re-lists a rule that `eslint-plugin-playwright`'s `flat/recommended` already enables.
- **No parser in presets.** Presets never set `languageOptions.parser`. ESLint's default parser covers `.js` / `.mjs` / `.cjs`; for TypeScript specs the consumer adds a TypeScript parser (the package README shows `languageOptions: { parser: tseslint.parser }`). The 4 rules are syntactic and must work on ASTs from both the default parser and `@typescript-eslint/parser`.
- **`configs.typed` imports nothing from `typescript-eslint`.** It only adds the rule setting on top of `strict`; the consumer registers the `@typescript-eslint` plugin, the parser, and `parserOptions.projectService` (for example by spreading `tseslint.configs.base` before it). The package README documents this order.
  1. `configs.recommended`: `eslint-plugin-playwright` `flat/recommended` + `playwright/require-annotation-reason` (configured with `ANNOTATION_REASON_PATTERN`) + `playwright/no-skipped-test: off` + all 4 TestDrift rules.
  2. `configs.strict`: `recommended` + `playwright/no-raw-locators`, `no-nth-methods`, `no-magic-timeouts`, `no-action-timeout`, `no-export`, `no-commented-out-tests`, `prefer-ending-with-an-expect`, `require-tags`.
  3. `configs.typed`: `strict` + `@typescript-eslint/no-floating-promises` (requires the consumer's `projectService`).
- **Before configuring any inherited rule,** confirm it exists in the pinned version and read its option schema from the installed package (`docs/` if the package ships it, otherwise the rule's `meta.schema` in `dist`). Never guess option names.
- **`ANNOTATION_REASON_PATTERN`** (single source in `core`, imported by the plugin and by `scanSpecLite`): a ticket key (`[A-Z][A-Z0-9]+-\d+`), an issue reference (`#\d+`), or a URL (`https?://\S+`).
- **Do not reimplement** any existing `eslint-plugin-playwright` rule (`no-wait-for-timeout`, `no-networkidle`, `no-unnecessary-assertions`, `require-tags`, `require-annotation-reason`, and so on).
- **Exactly 4 custom rules** (syntactic only; none requires type information):
  1. `testdrift/no-sleep-bypass`: `new Promise(...)` whose executor calls `setTimeout` with the resolver; `await setTimeout(n)` where `setTimeout` is imported from `timers/promises` or `node:timers/promises` (tracked by import binding, not by name); calls to configurable helper names (option `helperNames`, default `["sleep", "delay", "wait"]`).
  2. `testdrift/no-module-state`: write access inside a `test` or hook callback to a `let` / `var` declared at module scope **or** in a `test.describe` body; mutation of such a `const` array, object, `Map`, or `Set` (`push`, `pop`, `shift`, `unshift`, `splice`, `set`, `add`, `delete`, `clear`, member assignment, the `delete` operator). Read-only access is allowed.
  3. `testdrift/serial-needs-reason`: `test.describe.serial(...)` and `test.describe.configure({ mode: 'serial' })` without a comment directly above the call, or as the first statement inside it, that has at least 10 non-whitespace characters or matches `ANNOTATION_REASON_PATTERN`.
  4. `testdrift/no-trivial-assertions`: `expect(<literal>).<matcher>(<literal>)`; `expect(X).toBe(X)` / `toEqual(X)` / `toStrictEqual(X)` where both sides are the same identifier or member chain; `expect(<non-null literal>).toBeTruthy()` / `toBeDefined()` / `not.toBeNull()`; `test.step(name, async () => {})` with an empty body. API-response guidance (`await expect(response).toBeOK()`) is documented in `docs/RULES.md`, not enforced, because it would need type information.
- **Each rule** has `meta.docs.url` pointing to `docs/rules/<rule>.md`, valid and invalid RuleTester cases, a bad and a good fixture, and a row in `docs/RULES.md`.
- **RuleTester + Vitest:** assign `RuleTester.afterAll`, `RuleTester.describe`, `RuleTester.it`, and `RuleTester.itOnly` from `vitest` before `new RuleTester(...)`.
- **Fixture lint exclusion:** `fixtures/ai-bad-cases/**` and `fixtures/specs/**` are excluded from the green `npm run lint` pass and asserted negatively in tests.

## 6. CLI Contract (`packages/cli`)

- **Usage:** `testdrift check [<file|dir>...|-] [--report <file|dir|->] [--baseline <file|dir>] [--policy <file>] [--format md|json|github] [--out <file>] [--strict]` and `testdrift report [<file|dir>...] [--baseline <file|dir>] [--history <file>] [--policy <file>] [--out <dir>] [--title <text>] [--theme dark|light] [--single-file] [--open]`, plus `--version` and `--help`. Honors `NO_COLOR`. Makes no network calls and never runs ESLint.
- **Report inputs:** reports and `--baseline` take a Playwright JSON report or HTML report; the format is detected from the content (§7.1), never from the file name, so a report and its baseline may use different formats. A directory is read through its `index.html`, and messages name the user's path joined with `index.html` (`path.join`, not an absolute path); a directory without `index.html` → `Cannot read the report directory "<dir>": it has no index.html. Pass a Playwright HTML report directory or the JSON report file itself.` (`baseline report directory` for `--baseline`), exit `2`. A directory with TestDrift's own page is read through the `report.json` that the reporter saves next to it. Without a report, the default places of Playwright's reporters are searched, and the one that is read is named on stderr. `--policy` takes a file only.
- **Several reports** are the parts of one run (§7.6); reports that share a test are an error that points to `--baseline`. A missing shard is a warning on stderr; a shard without tests is named there. A report in which Playwright found no tests to run is an error, never a part of a passing run.
- **Exit codes:** `check`: `0` = `PASS`, or `WARN` without `--strict`; `1` = `FAIL`, or `WARN` with `--strict`. `report`: `0` when the report was written. Both: `2` = usage, file, policy, or parse error.
- **Streams:** the verdict goes to stdout (or to `--out`), the terminal summary of `report` to stdout; diagnostics and errors go to stderr.
- **`--format github`:** appends the Markdown summary to `$GITHUB_STEP_SUMMARY` when that variable is set (truncated well under 1 MiB) and emits at most 10 `::error` and 10 `::warning` workflow commands, followed by one summary line for the rest. Failed and flaky tests with the same cause share one annotation, placed at the failing line (`file=`, `line=`) when the file is inside `$GITHUB_WORKSPACE`. Every value placed into a workflow command is encoded (`%` → `%25`, `\r` → `%0D`, `\n` → `%0A`, plus `:` and `,` inside properties), because test titles are untrusted and could otherwise inject workflow commands.
- **Size guard:** the CLI checks the file's byte size (`stat`) against `limits.maxReportBytes` before reading it (for a directory, the size of its `index.html`).
- **The generated page** is one HTML file. It is the only place with an inline `<script>` and `<style>`: a page opened from disk cannot load modules or read other files. A `<meta>` Content-Security-Policy comes before both, starts from `default-src 'none'`, and allows exactly these two by SHA-256, plus `img-src` / `media-src` `'self' data: file:`; no `connect-src`. Report data is compressed, base64-encoded, and escapes `<` as `\u003c`. The output folder is emptied only when it holds an earlier TestDrift page.
- **Attachments are untrusted paths.** For an HTML report only `data/<name>` in its folder is copied, for a JSON report only files below the working directory or the report's folder, checked before and after resolving links. The reporter copies what its own run attached.
- **The reporter saves named facts only.** `report.json` beside the page is passed on with it, so `report/run-json.ts` names every field that it writes: tests, outcomes, errors with their place and those outside of tests, and of the metadata what the report shows (workers, branch, short commit and its subject, title and address of the pull request, address of the build). On CI Playwright also hands a reporter the author, e-mail addresses, the commit message, and the diff; none of that is written, nor are steps, console output, attachments, or a folder of the machine (paths are relative to the root directory, a home folder is `~`). A test lists every field, so that a new one is a decision.
- **`testdrift/reporter`** describes Playwright's types itself (no import, no dependency); a test checks them against the installed version. It never changes the result of the tests unless `failOnVerdict` is set, and a report that cannot be written is a message on stderr. `node:child_process` is used in `open.ts` only, to open the page.

## 7. `packages/core`: Parsing, Metrics, Policy

### 7.1 Input
- `parsePlaywrightReport(text)` applies a secondary size guard on `text.length` (UTF-16 code units; the byte-size check happens in the CLI and the web app before reading). JSON syntax errors → `ParseError` with the parser position. Shape errors → `ParseError` with the exact JSON path. Unknown extra fields are ignored; missing required fields are errors. Golden fixtures come from Playwright `1.65.x`.
- Walk `suites → (nested suites) → specs → tests → results`. Read `stats`, `config.shard`, `spec.id`, `spec.file`, `spec.title`, `spec.tags`, `test.projectName`, `test.status`, `test.annotations`, `result.status`, `result.duration`, `result.retry`, `result.workerIndex`, `result.parallelIndex`, `result.annotations`, and `result.error.message`. Of the top-level `errors` only their number (0 when the list is missing). Never assume `result.shardIndex` exists.
- **Test identity** within a run: `spec.id` + `projectName`. **Between runs** (baseline, history, shards) tests are matched by file, titles, and project (`identity.ts`): the two reporters, and runs with different projects, disagree about `spec.id`.
- Errors are read in full; `steps`, `attachments`, `stdout`, `stderr`, and an allow-list of commit and pull request fields of `metadata` only with `ParseReportOptions.details`, leniently and with caps: Playwright changes them between versions, and no verdict depends on them.

#### HTML report input (tested with Playwright `1.65.1`)
- **Detection:** `detectReportFormat(text)` decides from the first significant character (after one U+FEFF and ASCII whitespace). Anything that does not start with `<` is JSON, without scanning the rest. A `<`-document that contains the exact marker of a known container is HTML: `<template id="playwrightReportBase64">data:application/zip;base64,` (Playwright 1.60 and later), `<script id="playwrightReportBase64" type="application/zip">data:application/zip;base64,` (1.55 to 1.58), or `window.playwrightReportBase64 = "data:application/zip;base64,` in a script (1.54 and earlier); one that contains only `playwrightReportBase64` is rejected (`ParseError` kind `container`: "This Playwright HTML report format is not supported (tested with Playwright 1.65.1). Use the JSON reporter: `--reporter=json`."); anything else goes to the JSON parser unchanged. `parseReport` and `analyzeReports` dispatch on it, so a report and its baseline may use different formats. `parsePlaywrightReport` stays JSON-only.
- **Container:** the `text.length` guard runs first. The marker must occur exactly once; the payload ends at the first end of its container. Base64 is strict and canonical (standard alphabet, length % 4 = 0, `=` only as 1–2 trailing characters, zero padding bits, no whitespace). The ZIP reader accepts only the layout Playwright 1.65.1 writes: the end record is exactly the last 22 bytes, without a comment, on disk 0; no ZIP64; 1 to `MAX_HTML_REPORT_ENTRIES` (65 534) entries; `cdOffset + cdSize` = end-record offset and the central headers fill the directory; flags exactly `0x0800`; method 8 only; ASCII names `report.json` or 20 lowercase hex characters + `.json`, without duplicates; each local header equal to its central header (name, flags, method, CRC-32, sizes); contiguous entry data from byte 0 to the central directory. The sum of declared uncompressed sizes must be `≤ limits.maxReportBytes` before anything is inflated (`size`).
- **Entries:** inflate (RFC 1951, in core) must produce exactly the declared size; CRC-32 is compared unsigned; UTF-8 is strict (no U+FFFD). `report.json` must exist; its `files[]` `fileId`s must be well-formed and unique, each with its entry, and each entry's `fileName` must equal `files[i].fileName`. Entries are read one at a time in `files[]` order.
- **Mapping** (into the same model as JSON): `test.testId` → `specId`; `projectName`; the entry's `fileName` → `file`; `test.path` + `test.title` → `titlePath`; `test.tags` with one leading `@` removed; `test.outcome` → status (same table as `test.status`); `test.annotations`; per attempt `status`, `duration`, `retry`, `workerIndex`, `annotations`, and the first line of `errors[0]` (an object with `message`, or a string up to Playwright 1.54; `null` when `errors` is empty); `workerIndex` is `-1` when it is not recorded (before 1.60); `parallelIndex` is `null`. `stats` come from `report.json` (`duration`, `stats.expected/skipped/unexpected/flaky`); `stats.startTime` and `shard` are `null` (`info.startMs` has the start time); `PlaywrightRun.format` is `'html'`.
- **Errors:** `ParseError.path` is a JSON path inside one document, never prefixed with an entry name; `ParseError.entry` names the entry (`report.json`, `<fileId>.json`) for entry-level errors and is `undefined` for JSON input and container-level errors. Messages read `Invalid report (HTML entry <name>) at <path>: …` and `Invalid HTML report: <detail>.`

### 7.2 Metric definitions (mirrored in `docs/METRICS.md`; each covered by a golden test)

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
| Worker load | Sum of latency per `parallelIndex`. Valid for reports that Playwright did not merge, because its merged shards reuse indexes; `mergeRuns` keeps workers apart. JSON reports only: `null` for HTML reports, which do not record `parallelIndex`. |
| Worker restarts | Attempts where `workerIndex > parallelIndex`. Playwright replaces a worker after a failing test, so this mostly mirrors failures. Labelled "worker restarts (usually after failures)"; informational only. JSON reports only: `null` for HTML reports and shown as "n/a (not recorded in HTML reports)". |
| Paths | `\` normalized to `/` before grouping. |

### 7.3 Policy (`version: 1`, mirrored in `testdrift.policy.schema.json`)

```json
{
  "$schema": "./testdrift.policy.schema.json",
  "version": 1,
  "failOn":  { "failedTests": 0, "emptyRun": true, "skippedWithoutReason": 0 },
  "warnOn":  { "flakyTests": 0, "retriedShare": 0.05, "p95DurationMs": 30000 },
  "compare": {
    "failOn": { "newFailures": 0 },
    "warnOn": { "newFlaky": 0, "p95RegressionPct": 20, "p95RegressionMinMs": 1000 }
  },
  "limits":  { "minSampleForPercentiles": 20, "maxReportBytes": 100000000 }
}
```

- The values above are the **built-in default** used when `--policy` is omitted. A user policy may omit sections; missing values fall back to the defaults.
- `$schema` is the only extra key allowed. Any other unknown key, a wrong type, a negative number, or a `retriedShare` outside `0..1` → `ParseError` with the JSON path (CLI exit `2`; inline error in the web app).
- Numeric thresholds trigger when the observed value is **greater than** the threshold.
- **Compare** rules apply only when a baseline is given. `newFailures` counts tests that fail now and were absent or not failed in the baseline; `newFlaky` works the same way. The P95 regression triggers only when both P95 values are non-null and the delta exceeds **both** `p95RegressionMinMs` and `p95RegressionPct`.
- **Final verdict** = the worse of the single-run and compare results. Each triggered rule reports its id, observed value, threshold, and up to 20 offending test identities plus a count of the rest. Order: `FAIL` rules before `WARN` rules, then by rule id.

### 7.4 Determinism
- Banned in `packages/core` and enforced by ESLint (`no-restricted-globals`, `no-restricted-properties`, `no-restricted-syntax`): `Intl`, `toLocaleString` / `toLocaleDateString` / `toLocaleTimeString`, `localeCompare`, `Date`, `Math.random`. `Number.prototype.toFixed` is allowed (its output is defined by the language spec).
- Every sort uses an explicit comparator with a final tie-breaker on test identity, compared by UTF-16 code units.
- Output depends only on the input text and the policy; identical inputs produce byte-identical Markdown and JSON in Node and in Chromium.

### 7.5 Untrusted input
- Dictionaries keyed by titles or paths use `Map` (or `Object.create(null)`), never plain objects.
- `renderMarkdown` leads with the problems and a command that runs the failed tests again (left out when a file or project name holds anything but plain characters). It escapes Markdown and HTML metacharacters, neutralizes `@mentions` (inserts U+200B after `@`), never emits raw links or images taken from input, and truncates cleanly below 60,000 characters with "…and K more".
- HTML report input is bounded before any work: the `text.length` guard, the declared-size budget, exact inflate output sizes, unique `fileId`s (one entry cannot be read many times), at most 65 534 entries, bounds checks on every bit and byte read, no recursion. Base64, ZIP, inflate, CRC-32, and UTF-8 live in core as pure integer code (no `node:zlib`, no `DecompressionStream`).
- `check` output (Markdown, JSON, annotations) never contains steps, attachments, console output, code frames, or metadata; those are read only with `details` and shown only by the report viewer. Never read `options`, `machines`, authors, or e-mail addresses. Links from `metadata` must be `https:`.
- Paths of the machine that ran the tests are cut from everything the viewer shows (`findRootDir`, `buildTestDetails`), so a shared report names no local folder. Places and stacks outside the project start with `~` instead of a home folder, and a headline that quotes a system message keeps only the end of such a path. Values that a test compares are never rewritten.
- An annotation points at `failingPlace`, the exact file, never at a path that was shortened for display.
- `rerunCommand` quotes file and project names for a shell and escapes what Playwright reads as a regular expression.
- `scanSpecLite` uses linear, non-backtracking patterns only (no nested quantifiers, no `.*` followed by more pattern on the same line); input is capped at 512 KB; lines over 10,000 characters are skipped with a notice; module-state detection only looks at indentation 0; results are labelled as heuristic (the ESLint plugin is authoritative); multi-line constructs are a documented blind spot. It runs in the Worker in the web app.

### 7.6 Problems, shards, and history (defined in `docs/METRICS.md`)
- `groupProblems` groups failed and flaky tests by cause; it never influences the verdict. `groupReports` decides which reports are parts of one run (no common test, close in time, same split) and `mergeRuns` joins them; runs that share a test are compared, never joined. Missing shards are named in every output. A report without tests joins the only run around it, unless Playwright recorded an error in it: a run in which nothing ran is never hidden behind another report.
- A history file (`version: 1`) holds outcomes and latencies by match key and nothing else about a run than its start, label, verdict, and duration.
- `buildReportModel` / `buildTestDetails` are the only source of what the viewer shows; the viewer computes no metric of its own.

## 8. `apps/web`, `apps/report-viewer` & Cloudflare Pages

- **Pages:** root directory `/`, build command `npm run build:web` (builds `core` first, then the web app), output directory `apps/web/dist`.
- **Vite:** `build.assetsInlineLimit: 0`, `build.modulePreload: { polyfill: false }`, `worker.format: 'es'`; the Worker is created with `new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })`. Never `?worker&inline`.
- **The page:** a start screen (what TestDrift is, the drop zone, how to use TestDrift on every run, examples) above the report viewer. Its heading is the only `h1` that is visible; the paragraph below it says what TestDrift is and does, with the verdict and the privacy promise. An example is titled "Example report: …" and is an `h2`. A report of one's own replaces the start screen, and its title becomes the `h1`; the logo leads back. The baseline is chosen in the Changes view, earlier runs in the History view, and the policy in a panel beside the report, which is judged again at once. Spec Scan has its own address (`#/spec-scan`).
- **Report inputs:** the file picker (`accept=".html,.htm,.json,.zip,text/html,application/json,application/zip"`), a folder picker, and files or folders dropped anywhere on the page. A drop may hold a report file, a report folder with its attachments, the ZIP file of a CI artifact, or several of them; the format is detected from the content (§7.1). Reports of one run are joined (§7.6); of several runs the newest is opened, compared with the one before it, and the rest is its history. What the page chose or left out is said in words. A blob report or a trace is named as such, with the command to use. The policy input is JSON-only.
- **Archives** are read in the Worker from their central directory, entry by entry, with `DecompressionStream`; an entry never yields more bytes than its declared size. Screenshots and videos are shown through `blob:` URLs; every other type is handed out as `application/octet-stream`, so an attachment can never run in the page.
- **Bundled examples (never fetched; `connect-src 'none'` blocks same-origin `fetch`):** `broken` (the showcase run with its baseline and history) → `FAIL`; `healthy` → `PASS`; `slow` → `WARN` (at least 20 executed tests, at least 2 above 31 s, no failures, no flaky tests); `empty` → `FAIL`. Golden tests bind the fixtures, including the compare pair, to their verdicts under the default policy. The showcase's screenshots are inside the Worker's script, as small WebP files (`fixtures/showcase/small/`), and open like those of a picked folder.
- **No request after loading.** Once the page has loaded, neither it nor its Worker asks for anything, not even from our own site, whatever is opened, an example included. `apps/web/e2e/no-requests.spec.ts` switches the network off, uses everything, and expects an empty list; in every other e2e test the `guard` fixture rejects a request that is not part of the page; `verify-dist` allows only scripts and stylesheets in `assets/`.
- **The viewer** (`apps/report-viewer`) gets its data through `ReportHost`, builds rows only near the screen, and works without a mouse: every view, test, and filter has an address after `#`, `?` lists the keys. Status is never colour alone: icon shapes and words say the same. Selection is indigo; vermilion is kept for the logo and the primary button.
- **DOM safety (source-level ESLint in `apps/web` and `apps/report-viewer`):** ban `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `Function`, `.style`, `setAttribute('style', …)`, `fetch`, `XMLHttpRequest`, `localStorage`, `sessionStorage`, and `alert`. Build the DOM with `createElement` / `textContent`; draw charts as SVG via `createElementNS`, positioned with presentation attributes.
- **Errors** (invalid JSON, an unsupported or damaged HTML report, oversized file via `File.size`, bad policy) are shown inline with the JSON path, after the entry name for an error inside an HTML report (`report.json › $.files[0].fileName`), never via `alert`.
- **Copy:** user-facing text explains privacy in plain words ("Runs locally · nothing uploaded"; "the page cannot make network requests"). CSP directive names such as `connect-src` appear only in headers, docs, and tests, never in the UI.
- **Logo:** `apps/web/public/favicon.svg` is the "Worker Bars" logo and the only source of that artwork; the header uses the same file. `favicon.png` (96×96) is made from it by `scripts/gen-favicon.mjs`, because Google does not list SVG among the formats of the icon next to a search result; an e2e test fails when the two differ. The picture for shared links (`og.png`) shows the logo too.
- **Theme:** Night is the default for everyone: `<html data-theme="dark">` in the markup, independent of `prefers-color-scheme`. The theme control is a switch (`role="switch"`, `aria-checked`, sun / moon icon in a sliding knob) that only flips `data-theme` between `"dark"` and `"light"`. Nothing is stored, so a reload returns to Night.
- **Accessibility:** WAI-ARIA tabs pattern for the views of a report (`role="tablist"` / `tab` / `tabpanel`, `aria-selected`, `aria-controls`, roving `tabindex`, arrow keys), labelled inputs, visible focus, `prefers-reduced-motion` respected, and an axe-core gate with zero serious or critical violations.
- **Search engines and shared links:** every page except `404.html` (`noindex`) has
  - its content in the HTML, readable without JavaScript, and one visible `h1`;
  - a title of its own with the site name (at most 70 characters), a description of its own (at most 155), and its clean address on `https://testdrift.sorevalo.com` as the canonical one;
  - Open Graph data that says the same as the title and the description, with a 1200×630 PNG (`public/og.png`);
  - a link from another page, and a place in `public/sitemap.xml` with the date of its last change. `npm run sitemap` writes that file: a page gets a new date only when its title, description, or main content changes, and the checksum behind a date lets `verify-dist` find one that was left behind. A page that shows a date ("Last updated: …") shows the same one: the sitemap takes it from the page, and `npm run sitemap` refuses a page that has changed and still shows its old date.

  `public/robots.txt` lets every crawler in and names the sitemap. The start page has JSON-LD (`WebSite`, `WebApplication`, publisher Sorevalo), without an offer or a rating; what it says about TestDrift is also on the page. None of this loads anything or runs in the page.
- **Static pages:** `/terms`, `/privacy`, `404.html`; footer `© 2026 TestDrift` with links to `/terms`, `/privacy`, and `support@sorevalo.com`.
- **`apps/web/public/_headers` (verbatim):**

  ```text
  /*
    Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src blob:; worker-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests
    X-Content-Type-Options: nosniff
    Referrer-Policy: strict-origin-when-cross-origin
    Permissions-Policy: accelerometer=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()
    Cross-Origin-Opener-Policy: same-origin
    Cross-Origin-Resource-Policy: same-origin
    Strict-Transport-Security: max-age=31536000

  /assets/*
    Cache-Control: public, max-age=31536000, immutable
  ```

- **`scripts/verify-dist.mjs`** (a dist-level backstop; source-level ESLint is authoritative): `_headers` contains `connect-src 'none'` and `worker-src 'self'`; no `[FILL IN` unless `ALLOW_PLACEHOLDERS=1` (local use only); no inline `<script>` without `src`, no `<style>` element, and no `style=` attribute in any HTML; JSON-LD (if present) is valid JSON and escapes `<` as `\u003c`; no price words in HTML; every internal link resolves to a file in `dist` and uses clean URLs (`/terms`, not `/terms.html`); every page has all of "Search engines and shared links" above (`scripts/lib/pages.mjs`), and `robots.txt` forbids nothing; an exact-pattern scan of JS for forbidden APIs with an explicit allow-list; only scripts and stylesheets in `assets/`; budgets: `index.html <= 30 KB`, total JS `<= 150 KB` gzip (including the report viewer and the examples with their screenshots), CSS `<= 12 KB` gzip, no single asset `> 500 KB`.

## 9. Testing Standards

- **Unit and golden tests** (Vitest) for core, the CLI, and the rules; golden fixtures cover every metric definition in §7.2, including even and odd medians and all-skipped runs.
- **Robustness:** generated malformed inputs (random JSON, wrong types, deep nesting, huge strings) must produce a typed `ParseError`, never an uncaught exception. XSS, Markdown injection, workflow-command injection, and `__proto__` cases have dedicated tests.
- **Parity:** the CLI and the web app (real Chromium via `@playwright/test`) produce identical verdicts and Markdown for every `fixtures/reports/*.json` and `fixtures/reports-html/*.html`, and for JSON, HTML, and mixed-format compare pairs. The page that the CLI generates is tested in the same suite, opened from disk.
- **No timing assertions as CI gates.** Performance on a 20,000-test report is measured by `npm run bench` and recorded, not asserted on shared runners.
- **Fixtures** come from real Playwright output of `examples/demo` in fixture mode, passed through `scripts/sanitize-fixture.mjs` (fixed root `/work/demo`; no `metadata`, `configFile`, hostnames, or absolute paths; stack traces reduced to the first message line). A test fails if any fixture contains `/home/`, `/Users/`, a Windows drive path, or a hostname. Fixture test titles avoid tokens that the dist scan forbids (`fetch`, `eval`, `innerHTML`).
- **HTML fixtures** (`fixtures/reports-html/`) are pairs `<scenario>.json` + `<scenario>.html` from **one** demo run with `--reporter=json,html` (`scripts/gen-html-fixtures.mjs`), including a `merged` pair from `merge-reports --reporter=json,html`. The `.html` is a minimal shell around the sanitized, re-zipped data block; Playwright's viewer is never committed. Leak and forbidden-token scans run on the **decoded** entries (the raw `.html` gets only the path checks), idempotence is checked on decoded entries, and each pair must hold the same test identities.
- **Showcase** (`fixtures/showcase/`, `scripts/gen-showcase.mjs`): real runs of the demo in two projects with full errors, steps, and screenshots, cleaned with the same rules and without URL origins; the first example of the web app and the input of the viewer's tests.
- **Cross-format parity:** for every HTML pair, the HTML and JSON reports give the same verdict, rules, and tests; the Markdown (problems included) is byte-identical except the worker-restarts row, and the JSON output is equal once the JSON side's `workerLoad` / `workerRestarts` are `null`. Reversing files and tests must not change the Markdown or JSON output.
- **Dogfooding:** `examples/demo` (default mode) and the `apps/web` e2e specs are linted with `configs.strict`, and CI gates the demo run with `testdrift check --format github`.
- **Real HTML output in CI:** the demo writes its JSON report and an HTML report (`playwright-report/html`, viewer included) in the same run. CI gates the HTML report directory with `testdrift check --format github` (it must `PASS`), and `scripts/check-cross-format.mjs` runs the built CLI with `--format md` on both reports and requires the same exit code and byte-identical Markdown except the worker-restarts row. Consumer smoke also checks an HTML report file and an HTML report directory.
