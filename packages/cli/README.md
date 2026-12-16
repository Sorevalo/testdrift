# @sorevalo/testdrift

Command-line interface of [TestDrift](https://github.com/Sorevalo/testdrift): evaluates a Playwright `--reporter=json` report, optionally against a baseline report, using a versioned policy, and prints an explainable `PASS` / `WARN` / `FAIL` verdict as Markdown, JSON, or a GitHub Step Summary.

Planned exit codes:

- `0`: `PASS` (or `WARN` without `--strict`)
- `1`: `FAIL` (or `WARN` with `--strict`)
- `2`: usage, file, policy, or parse error

> **Status:** in development. This package is not published to npm yet and the `testdrift check` command is not implemented yet.

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
