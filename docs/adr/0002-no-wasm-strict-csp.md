# ADR 0002: No WebAssembly, and a Strict Content-Security-Policy

- **Status:** Accepted
- **Date:** 2026-12-17
- **Amended:** 2026-12-22 by [ADR 0005](0005-report-viewer.md): `img-src` and `media-src` also allow `blob:`, for screenshots and videos of a report that is open in the page. The page that the CLI generates has a policy of its own.

## Context

The TestDrift web app analyzes Playwright reports, policies, and spec files that teams often cannot share: test titles, file paths, and error messages describe internal systems. The page says "Runs locally · nothing uploaded". A promise in the copy is not enough; the browser should make an upload impossible, and the guarantee should be testable.

Two forces pull against that:

1. **Speed.** WebAssembly JSON parsers can be faster than `JSON.parse` on very large reports, but running WebAssembly requires `'wasm-unsafe-eval'` in `script-src`.
2. **Convenience.** Inline scripts and styles, data URIs, remote fonts, analytics, and error reporting are common defaults of front-end tooling, and each one needs a looser policy.

## Decision

1. **One policy for every response,** written verbatim in `apps/web/public/_headers` (AGENTS.md §8) and applied by Cloudflare Pages:
   `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; worker-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests`.
   There is no `'unsafe-inline'`, no `'unsafe-eval'`, and no `'wasm-unsafe-eval'`. `connect-src 'none'` blocks `fetch`, `XMLHttpRequest`, WebSockets, `EventSource`, and beacons, including same-origin ones, from the page and from its Worker.
2. **No WebAssembly.** Reports are parsed with the browser's native `JSON.parse` inside a Web Worker that runs `@sorevalo/testdrift-core`; the main thread imports core types only.
3. **Nothing inline.** Vite is configured with `assetsInlineLimit: 0` and without the modulepreload polyfill, so the build emits only external scripts and stylesheets. The DOM is built with `createElement` / `textContent`; the repository's ESLint config bans `innerHTML`, `.style`, `eval`, `fetch`, storage APIs, and similar in `apps/web/src`.
4. **Nothing fetched.** The sample reports and sample specs are bundled into the JavaScript at build time. The policy export is a `blob:` download through an anchor, and "Copy PR Markdown" uses the Clipboard API; neither opens a connection.
5. **Checked at three levels.** Source-level ESLint is authoritative. `scripts/verify-dist.mjs` scans the build: `_headers` must contain `connect-src 'none'` and `worker-src 'self'`; HTML must have no inline script, `<style>` element, `style=` attribute, or inline event handler; the JavaScript must contain none of the banned APIs. The Playwright e2e suite runs against `scripts/serve-dist.mjs`, which serves `dist` with the `_headers` headers, and fails a test on any CSP violation, console error, dialog, or connection; one test proves that a `fetch` from the page and from its Worker is refused.

## Consequences

- **Positive:** "nothing uploaded" is enforced by the browser, not by the code's good behaviour, and it is covered by tests.
- **Positive:** an injection has little reach. Untrusted titles are rendered as text, and even injected markup could not run inline script, load a remote image, or send data anywhere. The e2e suite fuzzes report titles, tags, annotations, error messages, spec text, and policy keys with markup payloads.
- **Negative:** no WebAssembly speed-ups. Performance rests on `JSON.parse` in the Worker; a generated 20,000-test report (6.4 MB) is judged in the e2e suite while the page stays interactive. Timing is recorded, not asserted.
- **Negative:** no analytics, error reporting, remote fonts, or loading a report from a URL. Any such feature would need a deliberate change to this policy.
- **Negative:** `style-src 'self'` rules out style attributes, so the worker-load chart is SVG with presentation attributes and CSS classes (ADR 0003), and colours come from CSS custom properties.
- **Negative:** the Vite dev server does not send these headers. The policy is exercised by `npm run e2e` and by Cloudflare Pages, not by `npm run dev:web`.
- **Note:** `'self'` still lets the page load the site's own scripts, styles, and images, which is how it starts at all. "The page cannot make network requests" in the copy means it cannot open connections or reach any other origin.

## Alternatives Considered

- **A WebAssembly JSON parser:** rejected; it needs `'wasm-unsafe-eval'`, and native `JSON.parse` in a Worker handles the 20,000-test report.
- **Server-side analysis:** rejected; it would upload the reports this app exists to keep local.
- **A `<meta http-equiv="Content-Security-Policy">` tag:** rejected; a meta policy cannot set `frame-ancestors`, applies only after the parser reaches it, and would not cover the Worker script. Response headers from `_headers` cover every file.
- **Nonces or hashes for inline scripts:** rejected; nonces need per-request rendering on a server, and hashes would still allow inline code that the source rules already forbid.
