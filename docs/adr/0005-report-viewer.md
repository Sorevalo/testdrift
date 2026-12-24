# ADR 0005: An Own Report Viewer

- **Status:** Accepted
- **Date:** 2026-12-22
- **Amended:** 2026-12-23, released in `0.4.2`: reports without tests (decision 9). A shard can end up without any test; such a report joins the run around it when there is only one, and the output names it. When Playwright recorded an error in it, such as "No tests found", nothing ran there: `testdrift check` stops with exit code `2` instead of judging the other reports alone. In `0.4.1` that case could pass.

## Context

Up to `0.3.0` TestDrift judged a run and printed a summary. To find out why a test failed, a tester still opened Playwright's `index.html`. An audit of `0.3.0` on a real run of 56 tests with 18 failures found:

- The web app and the summary showed the first line of an error only, so every failure led back to Playwright's report.
- 18 failed tests were 18 rows, although they had 8 causes. The pull request summary listed the same tests under three rules and named no cause.
- Nothing was clickable or searchable, and nothing compared with, or remembered, an earlier run without a second upload.
- Reports written by Playwright `1.58` and earlier were rejected, because the element around the data block has changed twice (read in Playwright's source at eleven tags between `1.30` and `1.65.1`).
- Comparing reports of different formats, or runs with different projects, paired the wrong tests: the JSON reporter gives a test the id it has in the first project of the run, the HTML reporter one per project. For one run in both formats, 28 of 56 tests looked added.

The report is where testers spend their time. A tool that only judges it is a second step; a tool that replaces it has to be better at the first question: what do I fix?

## Decision

1. **One report model, built in core.** `buildReportModel` and `buildTestDetails` turn a parsed run into plain data: problems, tests, health, timeline, changes, history. The CLI writes it into a page, the web app's Worker sends it to the page. No view computes a fact of its own, so the terminal, the Markdown, the generated report, and the web app cannot disagree.
2. **Failures are grouped by cause.** The error text is split into message, call log, code frame, and stack; matcher, locator, expected, and received values make a headline; what changes from run to run (numbers, ids, times, ANSI codes) is masked for the fingerprint. The same grouping leads the pull request summary, the GitHub annotations, and the terminal output.
3. **One viewer, two hosts.** `apps/report-viewer` (private) holds the interface in TypeScript and CSS without a framework or any dependency. A small `ReportHost` interface provides the details of a test and the address of a file. Vite builds it into one script and one stylesheet inside the CLI package; the web app bundles the same sources.
4. **The generated page is one HTML file with a hash-based policy.** Its script and stylesheet are inline, because a file opened from disk cannot load modules or read other files. A `<meta>` Content-Security-Policy starts from `default-src 'none'` and allows exactly these two by SHA-256, plus images and videos next to the page. This is the only place where TestDrift writes inline code; ADR 0002 stays in force for the web app. Data is stored as compressed blocks, details of 100 tests each, unpacked when a test is opened.
5. **Attachments are untrusted paths.** The CLI copies files only from the `data/` folder of an HTML report, or below the working directory or the report's folder for a JSON report, after resolving links. The web app never gives a file a type that a browser would run.
6. **A reporter instead of a new package.** `testdrift/reporter` is an export of the CLI package. It describes Playwright's types itself instead of importing them, and a test checks them against the installed version. The copy of the run that it saves for the next comparison is written field by field: on CI Playwright adds the author's e-mail address and the diff of the pull request to the metadata, and a report is a file that people pass on.
7. **Tests are paired by file, titles, and project** (`identity.ts`), which both formats and every set of projects agree on. The published `id` of a test does not change.
8. **History is a file.** `history.json` holds one letter and one duration per test and run. No server, no account; a team keeps it in a CI cache, in the repository, or nowhere.
9. **Shards are joined from ordinary reports.** Reports without a common test that started close together are the parts of one run. Reports that share tests are different runs and are compared, never joined.
10. **The web app opens what people have:** the report folder, `index.html`, a JSON report, the ZIP file of a CI artifact, or several runs at once. Archives are read from their directory, entry by entry, with the platform's inflater. The policy for the page allows `blob:` images and videos, which come from memory; `connect-src 'none'` stays. Once the page has loaded it requests nothing, not even from its own site. That includes the examples, whose screenshots are inside the script.
11. **Colour.** Selection and links are indigo. Vermilion, the brand colour, is kept for the logo and the one primary button, because next to a verdict it read as an error. Statuses differ in shape and word as well as in colour.

## Consequences

- **Positive:** a tester can stay in one page from the first look to the bug report, and the team reads causes in the pull request.
- **Positive:** teams on older Playwright versions, and teams that shard without blob reports, can use it without changing their setup.
- **Positive:** the page is smaller than the report it replaces: 94 kB against 534 kB for the demo's 25 tests, with the same errors and steps.
- **Negative:** the CLI package grew from 14.6 kB to 60.2 kB packed, core from 43.5 kB to 77.4 kB, and the web app's scripts from 35.8 kB to 143.1 kB gzip (of which the example run is about 35 kB and its screenshots 45 kB). The budget of the web app was raised to 150 kB.
- **Negative:** the main thread of the web app now contains core's formatting helpers next to the Worker's copy. Parsing and judging stay in the Worker.
- **Negative:** headlines and fingerprints follow the wording of Playwright's messages. A new wording falls back to the first line of the error, which still groups equal messages.
- **Negative:** traces open in Playwright's trace viewer, not in the report.
- **Changed output:** the Markdown and the GitHub annotations have a new layout. The JSON output gained `problems` and keeps `formatVersion: 1`.

## Alternatives Considered

- **Extend Playwright's own report:** rejected; it has no plugin interface, and its bundle is third-party code.
- **A web component library or a framework for the viewer:** rejected; the page is one file that must stay small and work from disk, and the views are lists, bars, and text.
- **The example's screenshots as files of the site,** loaded when a test is opened: rejected; it saves 44 kB, but whoever watches the network tab cannot tell such a request from an upload, and the promise that nothing leaves the browser has to be checkable at a glance.
- **A server or a hosted history:** rejected; reports of the target users may not leave their machines.
- **Parallel slots guessed for HTML reports** to fill worker metrics: rejected; the timeline packs attempts into lanes and says so, but a metric must be recorded, not inferred.
