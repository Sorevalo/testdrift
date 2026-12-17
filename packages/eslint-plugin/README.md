# @sorevalo/eslint-plugin-testdrift

ESLint flat-config presets for Playwright test suites from [TestDrift](https://github.com/Sorevalo/testdrift):

- `recommended`, `strict`, and `typed` presets built on top of [`eslint-plugin-playwright`](https://github.com/mskelton/eslint-plugin-playwright);
- four rules for discipline leaks that `eslint-plugin-playwright` does not cover, whether the code is written by hand or with an AI assistant: `no-sleep-bypass`, `no-module-state`, `serial-needs-reason`, and `no-trivial-assertions`.

> **Status:** `0.x`, published on npm since `0.1.0`; releases from `0.1.1` on are published from GitHub Actions with npm provenance. Presets and rule options may still change before `1.0.0`.

## Requirements

- Node.js `^22.13.0 || >=24`
- ESLint 10 (`eslint` is a peer dependency) with flat config
- `typescript-eslint` 8 (optional peer): only to parse TypeScript specs and for the `typed` preset

`eslint-plugin-playwright` is a regular dependency and is installed with the plugin; do not add its `flat/recommended` config separately, because every preset already includes it.

## Install

```bash
npm install --save-dev eslint @sorevalo/eslint-plugin-testdrift
# for TypeScript specs:
npm install --save-dev typescript-eslint
```

## Usage

Presets have no `files`, so you choose which files they apply to.

### JavaScript specs (`eslint.config.mjs`)

```js
import testdrift from '@sorevalo/eslint-plugin-testdrift';

export default [{ ...testdrift.configs.recommended, files: ['tests/**/*.js'] }];
```

### CommonJS config (`eslint.config.cjs`)

```js
const { configs } = require('@sorevalo/eslint-plugin-testdrift');

module.exports = [{ ...configs.recommended, files: ['tests/**/*.js'] }];
```

The package is ESM-only; `require()` works on the supported Node.js versions, which load ES modules synchronously.

### TypeScript specs

The presets never set a parser. For `.ts` specs, add the TypeScript parser in a second config object (ESLint merges both):

```js
import testdrift from '@sorevalo/eslint-plugin-testdrift';
import tseslint from 'typescript-eslint';

export default [
  { ...testdrift.configs.strict, files: ['tests/**/*.ts'] },
  { files: ['tests/**/*.ts'], languageOptions: { parser: tseslint.parser } },
];
```

### Type-aware preset (`typed`)

`configs.typed` adds `@typescript-eslint/no-floating-promises`, which needs type information. The preset imports nothing from `typescript-eslint`; register the `@typescript-eslint` plugin and parser first (for example with `tseslint.configs.base`), then the preset, then `parserOptions.projectService`:

```js
import testdrift from '@sorevalo/eslint-plugin-testdrift';
import tseslint from 'typescript-eslint';

export default [
  tseslint.configs.base,
  { ...testdrift.configs.typed, files: ['tests/**/*.ts'] },
  {
    files: ['tests/**/*.ts'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
];
```

## Presets

| Preset | Contents |
|---|---|
| `recommended` | `eslint-plugin-playwright` `flat/recommended`; `playwright/require-annotation-reason` requiring a ticket key, issue reference, or URL as the reason of `test.skip()` / `test.fixme()`; `playwright/no-skipped-test` off; the four TestDrift rules |
| `strict` | `recommended` plus `playwright/no-raw-locators`, `no-nth-methods`, `no-magic-timeouts`, `no-action-timeout`, `no-export`, `no-commented-out-tests`, `prefer-ending-with-an-expect`, and `require-tags` |
| `typed` | `strict` plus `@typescript-eslint/no-floating-promises` |

The full table of rules per preset, a bug-zoo table of antipatterns, and false-positive notes are in [`docs/RULES.md`](https://github.com/Sorevalo/testdrift/blob/main/docs/RULES.md).

## Rules

None of the four rules needs type information; each works with ESLint's default parser and with `@typescript-eslint/parser`.

| Rule | Reports |
|---|---|
| [`testdrift/no-sleep-bypass`](https://github.com/Sorevalo/testdrift/blob/main/docs/rules/no-sleep-bypass.md) | Fixed sleeps that bypass `playwright/no-wait-for-timeout` |
| [`testdrift/no-module-state`](https://github.com/Sorevalo/testdrift/blob/main/docs/rules/no-module-state.md) | Tests and hooks that write to state declared at module scope or in a `test.describe` body |
| [`testdrift/serial-needs-reason`](https://github.com/Sorevalo/testdrift/blob/main/docs/rules/serial-needs-reason.md) | Serial mode without a comment that explains why |
| [`testdrift/no-trivial-assertions`](https://github.com/Sorevalo/testdrift/blob/main/docs/rules/no-trivial-assertions.md) | Assertions that cannot depend on the application, and empty `test.step()` bodies |

To use a single rule without a preset, register the plugin yourself:

```js
import testdrift from '@sorevalo/eslint-plugin-testdrift';

export default [
  {
    files: ['tests/**/*.js'],
    plugins: { testdrift },
    rules: { 'testdrift/no-sleep-bypass': ['error', { helperNames: ['sleep', 'pause'] }] },
  },
];
```

## Settings

The rules recognize Playwright's `test` by name, by an import alias, and by `settings.playwright.globalAliases.test`, the same setting `eslint-plugin-playwright` reads.

## License

MIT © 2026 Milan Ivanović. Contact: `support@sorevalo.com`.
