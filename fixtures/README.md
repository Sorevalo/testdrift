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
