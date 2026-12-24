# ADR 0004: Read the Playwright HTML Report

- **Status:** Accepted
- **Date:** 2026-12-21
- **Amended:** 2026-12-22 by [ADR 0005](0005-report-viewer.md): the two containers that Playwright `1.58` and earlier wrote are read too (decisions 2 and 3). Errors are read in full; steps, attachments, console output, and a short list of commit and pull request fields only on request, for the report viewer, never for `testdrift check` (decision 4). `options`, `machines`, authors, and e-mail addresses are still never read.

## Context

The HTML reporter is the default of `npm init playwright`, and many teams keep only `playwright-report/index.html` (for example as a CI artifact). Until now TestDrift read only the JSON report (`--reporter=json`), so trying it meant changing `playwright.config` first.

Measured on Playwright `1.65.1` in this repository:

- **Where the data is.** `index.html` is Playwright's viewer (about 516.8 KB of inlined JavaScript and CSS) followed by `<template id="playwrightReportBase64">data:application/zip;base64,…</template>`. The exact opening tag occurs once; the bare id also occurs inside the viewer code. The data is written in every HTML mode, and even an empty run produces a report of about 517 KB.
- **The archive.** One `report.json` (stats, wall time, the list of files) plus one `<fileId>.json` per spec file (`fileId` = 20 lowercase hex characters). Every entry is deflated (method 8) with flags `0x0800`, no data descriptor, no ZIP64; the end record is exactly the last 22 bytes; entry data is contiguous; `report.json` is the last entry; the base64 text is canonical.
- **The fields.** Per test: `testId` (equal to the JSON report's `spec.id`), `title`, `projectName`, `path` (describe titles), `tags`, `outcome` (equal to `test.status`), `annotations`, and attempts with `status`, `duration`, `retry`, `workerIndex`, `annotations`, `errors`. There is **no `parallelIndex`**.
- **Agreement.** The same run written with `--reporter=json,html` gives the same tests, statuses, durations, retries, annotations, first error lines, and stats in both formats. The differences: tags carry a leading `@` in HTML; HTML drops empty describe titles and de-duplicates tags; for a passed `test.fail()` and an interrupted attempt HTML writes a synthesized error message. TestDrift's output does not depend on the order of files and tests.
- **`onlyFailures`.** A report written with `onlyFailures` holds only failing and flaky tests in both formats, and the HTML reporter never records the option, so it cannot be detected.
- **Merged reports.** `merge-reports --reporter=json,html` writes both formats of one merged run.

## Decision

1. **Read the data block in core, with no dependency (D1-A).** `@sorevalo/testdrift-core` decodes the data block itself: strict canonical base64, a ZIP reader for exactly the layout above, an iterative RFC 1951 inflate, CRC-32, and strict UTF-8, all pure integer code under `lib: ["ES2023"]`. `analyzeReports` stays synchronous with the same signature, so the CLI and the web Worker need no new code path, and CLI–web parity holds by construction. Platform inflaters (`node:zlib`, `DecompressionStream`) were rejected because the Worker's would be asynchronous and each host would implement and test its own output caps.
2. **Detect the format by content.** The first significant character decides: anything that does not start with `<` is JSON, without scanning further, so a JSON report whose titles mention the marker stays JSON and every existing JSON error message is unchanged. A `<`-document with the exact marker is HTML; one that names the block only in another form is an unsupported version and gets a clear error that recommends the JSON reporter.
3. **Accept only what Playwright 1.65.1 writes.** Anything else, including valid ZIP features (stored entries, data descriptors, encryption, ZIP64, comments, gaps, trailing bytes), is a `ParseError` of the new kind `container`. Sizes are bounded before work: the text-length guard, the sum of declared sizes against `limits.maxReportBytes`, exact inflate output sizes, unique `fileId`s (one entry cannot be read many times), at most 65 534 entries. Entries are read one at a time.
4. **Map into the existing model.** HTML input becomes the same `PlaywrightRun` as JSON input, with `format: 'html'`, `parallelIndex: null`, and `startTime` / `shard` `null`. The mapping reads an allow-list of fields only; `metadata`, `options`, `machines`, steps, attachments, and code frames are never read or echoed. One leading `@` is removed from tags. The other reporter differences are documented and tested, not normalized away, because normalizing JSON input would change its output.
5. **Worker metrics are null for HTML input (D2-A).** `workerLoad` and `workerRestarts` are `null` if and only if the run is an HTML report; the Markdown row reads "n/a (not recorded in HTML reports)". `--format json` keeps `formatVersion: 1`: for JSON input its bytes are unchanged.
6. **Errors keep a pure JSON path.** `ParseError.path` is a path inside one JSON document; the new `ParseError.entry` names the archive entry.
7. **Paired fixtures, no viewer (D3-A).** `fixtures/reports-html/` holds pairs from one run in both formats (healthy, flaky, empty, all-skipped, the compare pair, and a merged report, D6-A). The `.html` files are a minimal shell around the sanitized data block; Playwright's viewer is third-party code and is not committed. Cross-format tests require the same verdict, rules, tests, and Markdown except the worker-restarts row.
8. **No conversion.** TestDrift does not convert between the formats: an "HTML → JSON" file would lack `parallelIndex` and only look like Playwright JSON.
9. **`onlyFailures` is documented, not checked (D8-B).** A check on `report.json` would never match a real report, because Playwright does not record the option there.
10. **Release.** The CLI and web changes follow in separate phases; npm users get HTML support in one release, `0.3.0`, after all of them (D7-A). The web app deploys from `main`, so a dropped HTML report works there before it is advertised.

## Consequences

- **Positive:** teams can analyze the report they already have, in the CLI and in the web app, without changing their Playwright config.
- **Positive:** no dependency, no platform API, and one implementation for the CLI and the browser.
- **Negative:** about 750 lines of security-sensitive decoding and mapping in core (without comments). Mitigated by differential tests against `node:zlib`, hand-built malformed streams and archives for every rule, fuzzing, exact output sizes, and CRC-32 checks: corrupted data cannot pass the checksum.
- **Negative:** the Worker bundle grows (measured at each phase stop) and an HTML report is slower to read than its JSON twin (recorded by `npm run bench`).
- **Negative:** format stability risk. A later Playwright version may change the container; strict validation turns that into a clear "not supported, use the JSON reporter" error instead of a wrong verdict.
- **Negative:** HTML input cannot show worker load or worker restarts, and the reporter differences above remain visible in labels and in the web app's test table.
- **Negative:** every real HTML report is at least about 517 KB, so a policy with a small `limits.maxReportBytes` rejects every HTML report while the JSON report of the same run passes.

## Alternatives Considered

- **Inject the platform's inflate (D1-B):** rejected; it needs an asynchronous API in core and two host-specific implementations of the output caps.
- **Bump `formatVersion` to 2 (D2-B):** rejected; every consumer would have to update even for JSON input, whose output does not change.
- **Regenerate every existing fixture with an HTML twin (D3-B), or commit full `index.html` files (D3-C):** rejected; the first churns every golden value, the second commits about 0.5 MB of third-party code per file.
- **Reject `onlyFailures` HTML reports (D8-A):** withdrawn; the option is not in the report, so the check could never trigger.
