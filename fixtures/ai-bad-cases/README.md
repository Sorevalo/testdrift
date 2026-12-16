# AI bad cases

Synthetic Playwright specs with the discipline leaks that the TestDrift presets catch. The leaks can appear in any suite, including code written with AI assistance. They are lint fixtures only: nothing here runs.

- `<rule>.bad.spec.ts` holds the leaks for one TestDrift rule; `<rule>.good.spec.ts` shows the same tests written without them.
- `inherited.bad.spec.ts` holds leaks that the `eslint-plugin-playwright` rules in the presets catch.
- `typed.bad.spec.ts` needs type information and is linted with `configs.typed`.

Every line that must be reported ends with a marker comment, for example `// lint-error: testdrift/no-sleep-bypass`. [`packages/eslint-plugin/test/fixtures.test.ts`](../../packages/eslint-plugin/test/fixtures.test.ts) lints each file with `configs.strict` (and `configs.typed` where noted) and requires exactly the marked rule on exactly the marked lines, and no findings at all in the `good` files.

This directory is excluded from the repository's own `npm run lint`, which must stay green.
