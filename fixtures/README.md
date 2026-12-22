# Fixtures

[`ai-bad-cases/`](ai-bad-cases/README.md) holds lint fixtures for the ESLint plugin. [`specs/`](specs) holds the two sample specs that the web app's Spec Scan (Lite) offers: `problematic.spec.ts` and `clean.spec.ts`. The ESLint plugin's fixture test lints both with `configs.strict`: the clean one must report nothing, and the problematic one must report every rule that the heuristic scan shows for it. Like `ai-bad-cases/`, the directory is excluded from the repository lint. The rest of this page is about report fixtures.

`reports/` holds Playwright JSON reports used by the golden tests of the core and the CLI and, later, by the web app parity tests. Every file is a real run of [`examples/demo`](../examples/demo), sanitized by [`scripts/sanitize-fixture.mjs`](../scripts/sanitize-fixture.mjs): paths are rewritten under `/work/demo`, error messages are cut to their first line, and everything outside an allow-list (metadata, config file, stdout, attachments, stack traces) is dropped. Nothing is edited by hand.

| File | How it was produced | Verdict under the default policy |
|---|---|---|
| `healthy.json` | Default mode | `PASS` |
| `flaky.json` | Fixture mode, faults `flaky,fail,skip`: one test passes only on retry, one always fails, one is skipped without a reason | `FAIL` |
| `slow.json` | Fixture mode, fault `slow` with 32 s pages: two tests above 31 s | `WARN` |
| `empty.json` | `--grep @no-such-tag --pass-with-no-tests`: zero tests | `FAIL` |
| `all-skipped.json` | Fixture mode, fault `skip`, filtered to the two skipped tests | `FAIL` |
| `compare-baseline.json` | Default mode | `PASS` |
| `compare-pr.json` | Same suite, fault `slow` with 2.5 s pages | `PASS` alone; `WARN` against `compare-baseline.json` |

Regenerate them with `npm run gen-fixtures` (all scenarios) or `npm run gen-fixtures -- <name>`. Fixtures are generated once and committed; regenerating changes durations, so the golden values in `packages/core/test/golden.test.ts` must be recomputed by hand from the new files, and the golden Markdown, JSON, and annotation files (`packages/core/test/golden/`, `packages/cli/test/golden/`) must be reviewed and updated.

`scripts/test/fixtures.test.mjs` fails if a fixture contains a local path, a host name, a URL, or a test title with a token that the web app's bundle scan forbids.

## Paired JSON and HTML reports

`reports-html/` holds pairs of the same run in both of Playwright's report formats: `<scenario>.json` (the JSON reporter) and `<scenario>.html` (the HTML reporter's `index.html`). Each pair comes from **one** run of `examples/demo` with `--reporter=json,html`, so both files describe the same tests. They back the HTML golden tests and the cross-format parity tests of the core (same verdict, same rules, Markdown byte-identical except the worker-restarts row) and the web app's HTML drop test. The existing `reports/` fixtures are not touched by this set.

The `.html` files are a **minimal shell**: `<!DOCTYPE html>`, an empty page, and Playwright's data block (`<template id="playwrightReportBase64">`, a base64 ZIP archive) appended after `</html>`, as Playwright appends it. Playwright's viewer (its inlined JavaScript and CSS, about 516 KB per file) is third-party code and is not committed. [`scripts/sanitize-fixture.mjs`](../scripts/sanitize-fixture.mjs) decodes the archive, rebuilds every entry from an allow-list (`metadata`, `options`, `machines`, steps, attachments, code frames, and annotation locations are dropped; attempt start times become the epoch), rewrites paths like the JSON sanitizer, and re-zips the entries in the layout Playwright 1.65.1 writes (deflate, flags `0x0800`, spec files first and `report.json` last, contiguous data, no comment).

| Pair | How it was produced | Verdict under the default policy |
|---|---|---|
| `healthy` | Default mode | `PASS` |
| `flaky` | Fixture mode, faults `flaky,fail,skip` | `FAIL` |
| `empty` | `--grep @no-such-tag --pass-with-no-tests`: the HTML archive holds only `report.json` | `FAIL` |
| `all-skipped` | Fixture mode, fault `skip`, filtered to the two skipped tests | `FAIL` |
| `compare-baseline` | Default mode | `PASS` |
| `compare-pr` | Same suite, fault `slow` with 2.5 s pages | `PASS` alone; `WARN` against `compare-baseline` |
| `merged` | Faults `flaky,fail,skip`, run as two shards with the blob reporter, then `merge-reports --reporter=json,html` | `FAIL` |

Regenerate them with `npm run gen-html-fixtures` (all pairs) or `npm run gen-html-fixtures -- <name>`; the scenario names and settings are shared with `gen-fixtures.mjs`. Like the JSON fixtures, they are generated once and committed, and the HTML golden values in `packages/core/test/golden-html.test.ts` must then be recomputed. `scripts/test/fixtures.test.mjs` scans the JSON files and the **decoded** HTML entries for local paths, host names, URLs, and forbidden tokens (the raw `.html` text gets only the path checks, because random base64 can spell a short word by chance), checks that every pair holds the same test identities, and checks that sanitizing again changes no decoded entry.

## Showcase

`showcase/` is the run that shows what the report viewer can do. It is the first example of the web app and the input of the viewer's own tests:

| File | What it is |
|---|---|
| `index.html`, `data/` | An HTML report of `examples/demo` in two projects (desktop and phone), with several deliberate faults at once. `data/` holds the screenshot of the last failed attempt of each test |
| `small/` | The same screenshots as small WebP files (75 % of the size, 50 kB in all). The web app has them built in, so that its example causes no request |
| `baseline.html` | The same suite without faults |
| `history.json` | Outcomes of eight earlier runs with other faults, and of this one, as `testdrift report --history` writes them |

Every file comes from real runs. Unlike the other fixtures, these reports keep full error messages, code frames, and steps, because the viewer shows them. [`scripts/gen-showcase.mjs`](../scripts/gen-showcase.mjs) cleans them with the same rules (demo paths under `/work/demo`, no URL origins, an allow-list of fields), moves the start times to fixed days, and refuses to write anything that still contains a local path, a host name, or a URL. Regenerate it with `node scripts/gen-showcase.mjs`; it takes a few minutes, needs the built packages and Chromium, and changes the numbers that tests of the viewer and the web app expect. `node scripts/gen-showcase.mjs --small` writes only `small/` again.
