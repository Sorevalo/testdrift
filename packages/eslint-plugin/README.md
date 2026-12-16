# @sorevalo/eslint-plugin-testdrift

ESLint flat-config presets for Playwright test suites from [TestDrift](https://github.com/Sorevalo/testdrift):

- `recommended`, `strict`, and `typed` presets built on top of `eslint-plugin-playwright`;
- four rules for discipline leaks that `eslint-plugin-playwright` does not cover: `no-sleep-bypass`, `no-module-state`, `serial-needs-reason`, and `no-trivial-assertions`.

> **Status:** in development. This package is not published to npm yet; installation and configuration are documented here once `0.1.x` is released.

Requires ESLint 10 (`eslint` is a peer dependency). `typescript-eslint` is an optional peer, needed only by the `typed` preset.

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
