# ADR 0006: Guides as Plain Pages, True Dates, and Releases on GitHub

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

Whoever has a Playwright report that does not open, or shards to merge, looks for an answer to that problem, not for a tool by name. Up to `0.4.0` the site had one page about TestDrift and two legal pages. It had no sitemap, no canonical addresses, and no picture for shared links, and the repository had neither a tag nor a release.

The promises of the site limit what can be done about that ([ADR 0002](0002-no-wasm-strict-csp.md)): no analytics, no request once a page has loaded, nothing inline that runs, and no new dependency without a reason. A guide also ages: a command that no longer works, or a date that is not true, does more harm than a missing page.

## Decision

1. **Guides are HTML files.** `/guides`, the pages below it, and `/reporter` are written by hand, like the legal pages, with the header and the footer of the start page. There is no generator and no Markdown step. The only script on them is the one of the theme switch, and pictures load with the page, never lazily.
2. **A guide contains only what was run or measured.** Every command, message, and number comes from an empty project with the packages from npm, or from a workflow on GitHub. Each page names its author, the version of Playwright, and the date. A test parses every `testdrift` command on the site with the parser of the CLI.
3. **Dates are checked, not only written.** Behind each date in `sitemap.xml` is a checksum of the page's title, description, and main content. `npm run sitemap` gives a page a new date only when that content changes, and refuses a page that has changed but still shows its old date. The build fails when the page, its date, and the sitemap disagree.
4. **What a page must have is part of the build.** `scripts/verify-dist.mjs` fails for a page without its own title and description, a canonical address, data for shared links that says the same, one visible heading, a link from another page, or a place in the sitemap.
5. **Code examples have one exception.** The page check forbids some words and characters that a workflow needs, such as the `$` of a GitHub Actions expression. They are allowed inside `<pre>` in `/guides/*` and nowhere else.
6. **A PNG icon next to the SVG.** Google does not list SVG among the [formats of the icon](https://developers.google.com/search/docs/appearance/favicon-in-search) next to a search result. `favicon.png` is made from `favicon.svg`, which stays the only source; an end-to-end test fails when the two differ.
7. **An open report stays open.** A report of one's own lives in the page only and is gone when the page is left. While one is open, links to the other pages of the site open in a new tab.
8. **The release workflow makes the tag and the GitHub Release.** A job after the publish job runs one `gh` command. It is the only job that may write to the repository; it has no `id-token`, checks nothing out, and installs nothing. The notes are links to the packages and GitHub's own list of merged pull requests, so there is no changelog to maintain.
9. **No measurement on the site.** Search Console, verified through DNS, shows which searches lead to a page. It needs no script and no cookie.

## Consequences

- **Positive:** the guides are readable without JavaScript, and the promise that nothing is requested after loading holds for them too, with the same kind of test.
- **Positive:** a page cannot be published without its address, description, or true date, because the build stops.
- **Negative:** header and footer are repeated in every file, so a change to them touches all pages.
- **Negative:** each new version of Playwright means running the commands of the guides again by hand. The test covers the options of `testdrift`, not the output of Playwright.
- **Negative:** nobody knows how a page is used after a visitor arrives, only which search led there.
- **Negative:** release notes are as good as the titles of the pull requests. Those of `v0.4.1` list every earlier pull request, because there was no tag before it.

## Alternatives Considered

- **A static site generator or a documentation framework:** rejected; it adds dependencies and usually scripts for a handful of pages.
- **Guides in the README or a wiki:** rejected; they would not stand next to the tool that solves the problem, and the checks above would not cover them.
- **Today's date on every build:** rejected; search engines use the dates of a sitemap only as long as they are true.
- **A handwritten changelog:** rejected for `0.x`; it repeats the pull requests and is easily forgotten.
- **An analytics service, even one without cookies:** rejected; it needs a request, and the policy of the site forbids every one.
