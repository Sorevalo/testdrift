# ADR 0001: One Shared Core, and Presets over `eslint-plugin-playwright`

- **Status:** Accepted
- **Date:** 2026-12-16

## Context

TestDrift addresses drift in two places: in the test code (fixed waits, shared state, trivial assertions) and in CI results (retries, empty runs, slow tests). Three deliverables come out of that: an ESLint plugin, a CLI that gates CI on a Playwright JSON report, and a browser app that analyzes the same reports without uploading them.

Two risks shaped the design:

1. **Diverging verdicts.** If the CLI and the browser app each implemented parsing, metrics, and policy evaluation, the same report could get a different verdict in each, and every fix would have to be made twice.
2. **Duplicated lint rules.** `eslint-plugin-playwright` already provides most Playwright lint rules (`no-wait-for-timeout`, `no-networkidle`, `no-raw-locators`, `require-tags`, `require-annotation-reason`, and more). Reimplementing them would split the community's rule set and double the maintenance.

## Decision

1. **One pure TypeScript core, `@sorevalo/testdrift-core`.** It owns report parsing, the metric definitions, policy validation and evaluation, run comparison, Markdown rendering, the heuristic spec scan, and `ANNOTATION_REASON_PATTERN`. It has no runtime dependencies and uses no Node.js or browser APIs (`lib: ["ES2023"]` only), so the same build runs in the CLI and in a Web Worker. Both call one pipeline, `analyzeReports()`, so their verdicts and Markdown are identical by construction; a CLI-versus-web parity test over every report fixture is part of the web app's test plan.
2. **The ESLint plugin is presets plus four rules.** `configs.recommended`, `configs.strict`, and `configs.typed` configure `eslint-plugin-playwright` rules; the plugin itself adds only `no-sleep-bypass`, `no-module-state`, `serial-needs-reason`, and `no-trivial-assertions`, which cover leaks that no existing rule reports. It never reimplements an `eslint-plugin-playwright` rule, and a preset never re-lists a rule that `flat/recommended` already enables (the one exception is turning `no-skipped-test` off, because the presets allow skips that carry a reason).
3. **Presets are single flat-config objects without `files` and without a parser.** The consumer decides which files they apply to and which parser reads them. The four rules are syntactic and work with ESLint's default parser and with `@typescript-eslint/parser`.
4. **Type-aware linting is opt-in.** `configs.typed` only adds `@typescript-eslint/no-floating-promises`; it imports nothing from `typescript-eslint`, which stays an optional peer dependency. Importing the plugin works without `typescript-eslint` installed.
5. **Shared constants come from the core.** The plugin's only runtime imports are `eslint-plugin-playwright` and `@sorevalo/testdrift-core` (for `ANNOTATION_REASON_PATTERN`), so the lint rules, the presets, and the spec scan accept the same skip and serial reasons.
6. **One version for all three packages,** kept in step by `scripts/sync-version.mjs`.

## Consequences

- **Positive:** the CLI and the web app cannot disagree; a metric is defined and tested once. The plugin's own surface is four rules, and users of `eslint-plugin-playwright` get its improvements through the presets.
- **Positive:** consumers keep control of file globs and parsers; JavaScript projects need no TypeScript tooling.
- **Negative:** the core cannot use `Intl`, `Date`, or locale functions, so number and duration formatting is written by hand.
- **Negative:** the presets depend on `eslint-plugin-playwright`'s rule names and option schemas. The plugin checks at load time that every rule it configures exists and fails with a clear message otherwise, and its tests validate every configured option against the installed version.
- **Negative:** syntactic rules cannot see types. Some advice stays documentation only (for example `await expect(response).toBeOK()` for API responses), and unawaited Playwright actions are caught only by the opt-in `typed` preset.
- **Negative:** `0.x` supports ESLint 10 and flat config only.

## Alternatives Considered

- **Separate engines for the CLI and the web app:** rejected because of diverging verdicts.
- **Forking or copying `eslint-plugin-playwright` rules into the plugin:** rejected; the presets configure the original rules instead.
- **Type-aware TestDrift rules:** rejected for the four rules; they would need a TypeScript project for every consumer and slow linting down. Type-aware checks stay in the opt-in preset.
- **Presets that set `@typescript-eslint/parser`:** rejected; it would force TypeScript tooling on JavaScript projects and conflict with a consumer's own parser setup.
