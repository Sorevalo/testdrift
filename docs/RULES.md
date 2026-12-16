# Rules

`@sorevalo/eslint-plugin-testdrift` ships three flat-config presets built on [`eslint-plugin-playwright`](https://github.com/mskelton/eslint-plugin-playwright) and four rules of its own. The presets reuse every rule that `eslint-plugin-playwright` already provides; the four TestDrift rules cover only leaks that it does not. Installation and configuration are in the [package README](../packages/eslint-plugin/README.md).

The tables below describe `eslint-plugin-playwright` **2.12.2**, the version this repository pins and tests; the plugin accepts `^2.12.2`.

## Presets

| Preset | Contents |
|---|---|
| `configs.recommended` | `eslint-plugin-playwright` `flat/recommended` (all of its rules, at its own severities), `playwright/require-annotation-reason` with the TestDrift reason pattern, `playwright/no-skipped-test` turned off, and the four TestDrift rules |
| `configs.strict` | `recommended` plus eight stricter `eslint-plugin-playwright` rules |
| `configs.typed` | `strict` plus `@typescript-eslint/no-floating-promises`, which needs type information |

Each preset is a single flat-config object without `files` and without a parser. Skipped tests are allowed, but `test.skip()` and `test.fixme()` must give a reason that matches `ANNOTATION_REASON_PATTERN`: a ticket key (`QA-12`), an issue reference (`#12`), or a URL. The same pattern is used by [`testdrift/serial-needs-reason`](rules/serial-needs-reason.md) and by the web app's Spec Scan; it is defined once in `@sorevalo/testdrift-core`.

## TestDrift Rules

All four rules are syntactic: they work with ESLint's default parser and with `@typescript-eslint/parser`, and none needs type information.

| Rule | Reports | Presets |
|---|---|---|
| [`testdrift/no-sleep-bypass`](rules/no-sleep-bypass.md) | Fixed sleeps that bypass `playwright/no-wait-for-timeout`: a promise resolved from `setTimeout`, `setTimeout` from `timers/promises`, and sleep helpers (`helperNames`) | all, `error` |
| [`testdrift/no-module-state`](rules/no-module-state.md) | Tests and hooks that reassign a `let`/`var`, or mutate an array, object, `Map`, or `Set`, declared at module scope or in a `test.describe` body | all, `error` |
| [`testdrift/serial-needs-reason`](rules/serial-needs-reason.md) | `test.describe.serial(…)` and `test.describe.configure({ mode: 'serial' })` without a reason comment | all, `error` |
| [`testdrift/no-trivial-assertions`](rules/no-trivial-assertions.md) | `expect(<literal>).<matcher>(<literal>)`, `expect(X).toBe(X)`, `expect(<literal>).toBeTruthy()`, and empty `test.step()` bodies | all, `error` |

## Every Rule, by Preset

`—` means the preset does not configure the rule. Severities of rules from `flat/recommended` are the ones `eslint-plugin-playwright` sets; TestDrift does not change them.

| Rule | Source | `recommended` | `strict` | `typed` |
|---|---|---|---|---|
| `playwright/consistent-spacing-between-blocks` | `flat/recommended` | warn | warn | warn |
| `playwright/expect-expect` | `flat/recommended` | warn | warn | warn |
| `playwright/max-nested-describe` | `flat/recommended` | warn | warn | warn |
| `playwright/missing-playwright-await` | `flat/recommended` | error | error | error |
| `playwright/no-conditional-expect` | `flat/recommended` | warn | warn | warn |
| `playwright/no-conditional-in-test` | `flat/recommended` | warn | warn | warn |
| `playwright/no-duplicate-hooks` | `flat/recommended` | warn | warn | warn |
| `playwright/no-duplicate-slow` | `flat/recommended` | warn | warn | warn |
| `playwright/no-element-handle` | `flat/recommended` | warn | warn | warn |
| `playwright/no-eval` | `flat/recommended` | warn | warn | warn |
| `playwright/no-focused-test` | `flat/recommended` | error | error | error |
| `playwright/no-force-option` | `flat/recommended` | warn | warn | warn |
| `playwright/no-identical-title` | `flat/recommended` | warn | warn | warn |
| `playwright/no-nested-step` | `flat/recommended` | warn | warn | warn |
| `playwright/no-networkidle` | `flat/recommended` | error | error | error |
| `playwright/no-page-pause` | `flat/recommended` | warn | warn | warn |
| `playwright/no-standalone-expect` | `flat/recommended` | error | error | error |
| `playwright/no-unnecessary-assertions` | `flat/recommended` | error | error | error |
| `playwright/no-unsafe-references` | `flat/recommended` | error | error | error |
| `playwright/no-unused-locators` | `flat/recommended` | error | error | error |
| `playwright/no-useless-await` | `flat/recommended` | warn | warn | warn |
| `playwright/no-useless-not` | `flat/recommended` | warn | warn | warn |
| `playwright/no-wait-for-navigation` | `flat/recommended` | error | error | error |
| `playwright/no-wait-for-selector` | `flat/recommended` | warn | warn | warn |
| `playwright/no-wait-for-timeout` | `flat/recommended` | warn | warn | warn |
| `playwright/prefer-hooks-in-order` | `flat/recommended` | warn | warn | warn |
| `playwright/prefer-hooks-on-top` | `flat/recommended` | warn | warn | warn |
| `playwright/prefer-locator` | `flat/recommended` | warn | warn | warn |
| `playwright/prefer-to-have-count` | `flat/recommended` | warn | warn | warn |
| `playwright/prefer-to-have-length` | `flat/recommended` | warn | warn | warn |
| `playwright/prefer-web-first-assertions` | `flat/recommended` | error | error | error |
| `playwright/valid-describe-callback` | `flat/recommended` | error | error | error |
| `playwright/valid-expect` | `flat/recommended` | error | error | error |
| `playwright/valid-expect-in-promise` | `flat/recommended` | error | error | error |
| `playwright/valid-test-tags` | `flat/recommended` | error | error | error |
| `playwright/valid-title` | `flat/recommended` | error | error | error |
| `no-empty-pattern` (ESLint core) | `flat/recommended` | off | off | off |
| `playwright/no-skipped-test` | `flat/recommended` (warn), turned off by TestDrift | off | off | off |
| `playwright/require-annotation-reason` | TestDrift, with `{ pattern: ANNOTATION_REASON_PATTERN.source }` | error | error | error |
| `testdrift/no-sleep-bypass` | TestDrift | error | error | error |
| `testdrift/no-module-state` | TestDrift | error | error | error |
| `testdrift/serial-needs-reason` | TestDrift | error | error | error |
| `testdrift/no-trivial-assertions` | TestDrift | error | error | error |
| `playwright/no-raw-locators` | TestDrift `strict` | — | error | error |
| `playwright/no-nth-methods` | TestDrift `strict` | — | error | error |
| `playwright/no-magic-timeouts` | TestDrift `strict` | — | error | error |
| `playwright/no-action-timeout` | TestDrift `strict` | — | error | error |
| `playwright/no-export` | TestDrift `strict` | — | error | error |
| `playwright/no-commented-out-tests` | TestDrift `strict` | — | error | error |
| `playwright/prefer-ending-with-an-expect` | TestDrift `strict` | — | error | error |
| `playwright/require-tags` | TestDrift `strict` | — | error | error |
| `@typescript-eslint/no-floating-promises` | TestDrift `typed` | — | — | error |

`playwright/require-annotation-reason` checks the annotation calls `test.skip()`, `test.skip(condition, description)`, `test.fixme()`, and `test.fixme(condition, description)`. A test declared as skipped, `test.skip('title', async () => {})`, is not such a call and is not checked by the linter; the "skipped without reason" report metric in the bug zoo below catches it at run time.

## Bug Zoo

Antipatterns in Playwright suites and what catches them. "Metric" means the `testdrift check` report verdict under the policy; see [`docs/METRICS.md`](METRICS.md).

| Antipattern | Example | Caught by |
|---|---|---|
| Fixed wait through the Playwright API | `await page.waitForTimeout(1000)` | `playwright/no-wait-for-timeout` |
| Fixed wait that bypasses the ban | `await new Promise((r) => setTimeout(r, 1000))`, `await sleep(1000)`, `setTimeout` from `node:timers/promises` | `testdrift/no-sleep-bypass` |
| Waiting for network silence | `await page.waitForLoadState('networkidle')` | `playwright/no-networkidle` |
| Waiting for a selector instead of asserting | `await page.waitForSelector('.done')` | `playwright/no-wait-for-selector` |
| State shared between tests | `let orderId;` written by one test and read by the next | `testdrift/no-module-state` |
| Unexplained serial mode | `test.describe.serial('flow', …)` | `testdrift/serial-needs-reason` |
| Tautological assertion | `expect(true).toBe(true)`, `expect(total).toEqual(total)` | `testdrift/no-trivial-assertions` |
| Placeholder step | `await test.step('verify receipt', async () => {})` | `testdrift/no-trivial-assertions` |
| Assertion that a locator exists | `expect(page.getByRole('button')).toBeTruthy()` | `playwright/no-unnecessary-assertions` |
| Test without an assertion | a test that only clicks | `playwright/expect-expect`; `playwright/prefer-ending-with-an-expect` (`strict`) |
| Snapshot of a value instead of a web-first assertion | `expect(await locator.isVisible()).toBe(true)` | `playwright/prefer-web-first-assertions` |
| Unawaited assertion or step | `expect(locator).toBeVisible();` | `playwright/missing-playwright-await` |
| Unawaited action | `page.getByRole('button').click();` | `@typescript-eslint/no-floating-promises` (`typed`) |
| Forced clicks | `click({ force: true })` | `playwright/no-force-option` |
| Focused test committed | `test.only(…)` | `playwright/no-focused-test` |
| Skip without a ticket | `test.skip(true, 'flaky')` | `playwright/require-annotation-reason` (TestDrift pattern) |
| Skipped test without a reason in the report | `test.skip('title', …)`, or a skip whose annotation has no description | Metric: skipped without reason (`failOn.skippedWithoutReason`) |
| CSS or XPath selectors | `page.locator('#search-input')` | `playwright/no-raw-locators` (`strict`) |
| Positional locators | `.first()`, `.nth(2)` | `playwright/no-nth-methods` (`strict`) |
| Per-call timeouts | `click({ timeout: 10_000 })` | `playwright/no-action-timeout`, `playwright/no-magic-timeouts` (`strict`) |
| Untagged tests | `test('title', async () => …)` | `playwright/require-tags` (`strict`) |
| Commented-out tests | `// test('old flow', …)` | `playwright/no-commented-out-tests` (`strict`) |
| Test that passes only on retry | first attempt fails, retry passes | Metric: flaky in this run (`warnOn.flakyTests`) |
| Retries hiding instability | many tests need a second attempt | Metric: retried share (`warnOn.retriedShare`) |
| Green run that ran nothing | a `--grep` typo, every test skipped | Metric: empty run (`failOn.emptyRun`) |
| Suite getting slower | P95 latency creeping up | Metric: P95 (`warnOn.p95DurationMs`); compare: P95 regression |
| New failure against the base branch | passes on `main`, fails on the PR | Compare: new failures (`compare.failOn.newFailures`) |
| One worker doing most of the work | unbalanced files | Worker load (informational) |

## API Responses: `toBeOK()`

For API tests, prefer:

```ts
const response = await request.post('/api/orders', { data: order });
await expect(response).toBeOK();
```

over `expect(response.ok()).toBeTruthy()` or `expect(response.status()).toBe(200)`. On failure, `toBeOK()` prints the request log and, for a text or JSON response, the start of the response body, so the failure explains itself. TestDrift documents this instead of enforcing it: recognizing an `APIResponse` needs type information, and the four TestDrift rules are syntactic.

## False Positives and Disabling a Rule

Each rule page lists its known false positives and blind spots. When a finding is intended, disable it on that line and say why, so the decision stays reviewable:

```ts
// eslint-disable-next-line testdrift/no-module-state -- one page for the whole serial checkout flow (QA-12)
sharedPage = await browser.newPage();
```

In short:

- `no-sleep-bypass` matches helper names by name, so an unrelated `barrier.wait()` is reported with the default `helperNames`.
- `no-module-state` reports deliberate sharing in serial groups, and does not see writes made by module-level helper functions.
- `serial-needs-reason` checks that a reason exists, not that it is true.
- `no-trivial-assertions` compares member chains by text, so a changing getter on both sides is reported.

## Settings

The TestDrift rules recognize Playwright's `test` by name (`test`), by an import alias (`import { test as it } from '@playwright/test'`), and by the setting that `eslint-plugin-playwright` also reads:

```js
{
  settings: {
    playwright: { globalAliases: { test: ['it'] } },
  },
}
```

A custom test object created with `test.extend()` and named `test` needs no setting; under another name, list it in `globalAliases.test`.
