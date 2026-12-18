# @sorevalo/testdrift-core

Shared engine of [TestDrift](https://github.com/Sorevalo/testdrift): Playwright JSON report parsing, metrics, policy evaluation, run comparison, and Markdown rendering.

- Pure TypeScript (ES2023), ESM only.
- No Node or browser APIs and no runtime dependencies, so the same code runs in the CLI and in a browser Web Worker.
- Deterministic: identical inputs produce byte-identical output.

> **Status:** `0.x`, published on npm since `0.1.0`; releases from `0.1.1` on are published from GitHub Actions with npm provenance. It is the engine of the [`testdrift`](https://www.npmjs.com/package/testdrift) CLI and the TestDrift web app; its API is not documented yet and may change before `1.0.0`.

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
