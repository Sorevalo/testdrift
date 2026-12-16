# `testdrift/serial-needs-reason`

Requires a comment that explains why a group of tests runs in serial mode.

- **Presets:** `recommended`, `strict`, `typed` (`error`)
- **Type information:** not needed
- **Options:** none

## Why

Serial mode makes the tests of a group depend on each other. If one test fails, the rest of the group is skipped, and a retry runs the whole group again from the start. Sometimes that is the right design (a flow that cannot be split, a backend with one shared account), but often it hides tests that leak state into each other. Serial mode can also be added, by hand or with an AI assistant, as a quick "fix" for order-dependent tests. A written reason makes the choice reviewable.

## What it reports

- `test.describe.serial(…)` and its `.only`, `.skip`, and `.fixme` forms, unless a reason comment is **directly above the call** or is the **first thing inside its callback** (before the first statement, also on the line of the opening brace).
- `test.describe.configure({ mode: 'serial' })`, unless a reason comment is **directly above the call**.

A reason is one comment, or several comments on consecutive lines, that together have **at least 10 non-whitespace characters** or match the shared `ANNOTATION_REASON_PATTERN`: a ticket key (`QA-12`), an issue reference (`#12`), or a URL. The same pattern is what `playwright/require-annotation-reason` requires for `test.skip()` and `test.fixme()` in the TestDrift presets.

"Directly above" means on the line right above the call (or on the same line before it), with no blank line in between. A comment that ends the previous statement's line does not count. Directive comments (`eslint-disable…`, `global`, `@ts-…`) are not read as reasons.

### Incorrect

```ts
test.describe.serial('checkout flow', () => {
  test('adds an item', { tag: '@critical' }, async ({ page }) => { /* … */ });
  test('pays', { tag: '@critical' }, async ({ page }) => { /* … */ });
});

test.describe('account wizard', () => {
  // order
  test.describe.configure({ mode: 'serial' });
});
```

### Correct

```ts
// The refund steps need the order that the first step creates; the demo shop
// keeps one order per session (see #12).
test.describe.serial('refund flow', () => {
  test('creates an order', { tag: '@critical' }, async ({ page }) => { /* … */ });
  test('refunds the order', { tag: '@critical' }, async ({ page }) => { /* … */ });
});

test.describe('account wizard', () => {
  // QA-7: each wizard page reads the answers of the previous one.
  test.describe.configure({ mode: 'serial' });
});
```

## Limits and false positives

- The rule checks that a reason is present, not that it is true. Ten characters such as `// necessary` pass.
- Only literal options are read: `test.describe.configure(options)` with a variable, or `mode` set from a variable, is not reported.
- `test.describe.configure({ mode: 'default' })` and `'parallel'` are not reported.
- Test names are recognized as described in [Rules overview](../RULES.md#settings).

## Related

- [`testdrift/no-module-state`](no-module-state.md) reports the shared variables that serial groups often rely on.
- [Rules overview](../RULES.md)
