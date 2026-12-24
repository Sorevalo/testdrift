# ADR 0003: Deterministic Output, and Charts Drawn as Plain SVG

- **Status:** Accepted
- **Date:** 2026-12-17
- **Amended:** 2026-12-22 by [ADR 0005](0005-report-viewer.md): the report viewer replaced the page described here. Its tables come from core's report model instead of code of the web app (decision 3), and a timeline took the place of the worker-load chart (decision 5). The rules stay: deterministic output, and charts as SVG with presentation attributes.

## Context

The same report is judged in two runtimes: by the CLI in Node.js and by the web app in a browser Worker. Both print a Markdown summary that ends up in pull requests. If the two disagreed by a single character (a percentile rounded differently, a locale-formatted number, rows in a different order), a reviewer could not trust either, and the parity promise in the README would be false.

The web app also draws one chart: the load per parallel worker. Charting libraries are a common default, but most of them render to canvas or set inline styles, and both conflict with the page's goals (accessibility, a strict CSP, a small bundle).

## Decision

1. **Output depends only on the input text and the policy.** `packages/core` may not use `Intl`, `toLocaleString` and its relatives, `localeCompare`, `Date`, `Math.random`, `performance`, or `crypto`; the repository's ESLint config enforces this (AGENTS.md §7.4). Durations and percentages are formatted by hand (`formatDuration`, `formatPercent`, and their signed variants, exported for the web app); `Number.prototype.toFixed` is allowed because the language specification defines its output.
2. **Every sort has an explicit comparator** with a final tie-breaker on test identity, compared by UTF-16 code units (`@typescript-eslint/require-array-sort-compare` in core). Percentiles use the nearest-rank method and an even-count median uses `Math.floor` of the mean, so no floating-point interpolation reaches the output.
3. **One pipeline in both runtimes.** The CLI and the Worker call `analyzeReports()` from core (ADR 0001). Web-only presentation, such as the changed-tests table of the Compare tab, is computed in the Worker from core's results and ordered with core's comparator.
4. **Parity is tested end to end.** Golden tests pin the Markdown in Node. The Playwright e2e suite loads every `fixtures/reports/*.json` into the built web app in Chromium, plus two compare pairs and a custom policy, and requires the same verdict and byte-identical Markdown as the built CLI (`testdrift check`). The "Copy PR Markdown" test compares the clipboard with the CLI output too.
5. **The worker-load chart is plain SVG.** Each bar is an `<svg>` with two `<rect>` elements created with `createElementNS`: a track at `width="100%"` and a fill whose width is a percentage, both with `rx` in pixels and no `viewBox` scaling, so the ends stay round at any width. Colours come from CSS classes and custom properties, so the Day and Night themes apply without inline styles. The bars are decorative (`aria-hidden`); the numbers next to them carry the information.

## Consequences

- **Positive:** the CLI and the web app produce the same bytes; the e2e parity tests would catch a difference.
- **Positive:** no charting dependency. The chart costs a few lines of code and works under `style-src 'self'`.
- **Negative:** numbers and durations are not localized (English, fixed units such as `2.3 s`), by design.
- **Negative:** the chart has no zoom or tooltips; anything more interactive would have to be built the same way, from SVG and CSS.
- **Negative:** hand-written formatters and comparators need their own tests, which live in `packages/core/test`.

## Alternatives Considered

- **`Intl.NumberFormat` / `toLocaleString`:** rejected; results depend on the runtime's ICU data and the user's locale, so Node and Chromium could differ.
- **A charting library:** rejected; it would add size for one chart, and most libraries set inline styles that `style-src 'self'` blocks.
- **Canvas:** rejected; it is invisible to screen readers and harder to assert in tests than SVG elements.
