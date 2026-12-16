# `testdrift/no-sleep-bypass`

Disallows fixed sleeps that bypass `playwright/no-wait-for-timeout`.

- **Presets:** `recommended`, `strict`, `typed` (`error`)
- **Type information:** not needed
- **Options:** `helperNames`

## Why

`playwright/no-wait-for-timeout` reports `page.waitForTimeout()`. Once that rule is on, the same fixed wait often comes back in another form: a promise that resolves from `setTimeout`, `setTimeout` from `node:timers/promises`, or a `sleep()` helper. Such a workaround can come from a quick hand-written fix as well as from AI-assisted code. A fixed wait is either too short (the test is flaky) or too long (the suite is slow), while Playwright's auto-waiting and web-first assertions wait for the actual condition.

## What it reports

1. **A promise that resolves from a timer:** `new Promise(…)` whose executor passes its resolver (the first parameter) to the global `setTimeout`, either directly (`setTimeout(resolve, 500)`) or from the timer callback (`setTimeout(() => resolve(), 500)`). `globalThis.setTimeout`, `window.setTimeout`, `self.setTimeout`, and `global.setTimeout` count as the global `setTimeout`; a function named `setTimeout` declared in the file does not.
2. **`setTimeout` from `timers/promises` or `node:timers/promises`,** tracked by the import binding, not by its name:
   - named imports, also renamed: `import { setTimeout as pause } from 'node:timers/promises'`;
   - namespace and default imports: `timers.setTimeout(…)`;
   - `require()`: `const { setTimeout } = require('timers/promises')`, `const timers = require('timers/promises')`, `require('timers/promises').setTimeout`;
   - `const { setTimeout } = await import('node:timers/promises')`.
3. **Sleep helpers:** calls to a function or method named in `helperNames` (default `sleep`, `delay`, `wait`), such as `sleep(500)` or `helpers.sleep(500)`.

Every matching call is reported, awaited or not.

### Incorrect

```ts
import { setTimeout as pause } from 'node:timers/promises';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('saves the profile', { tag: '@regression' }, async ({ page }) => {
  await page.getByRole('button', { name: 'Save profile' }).click();
  await sleep(2000);
  await pause(1500);
  await expect(page.getByRole('status')).toHaveText('Profile saved.');
});
```

### Correct

```ts
test('saves the profile', { tag: '@regression' }, async ({ page }) => {
  const saved = page.waitForResponse((response) => response.url().endsWith('/profile') && response.ok());
  await page.getByRole('button', { name: 'Save profile' }).click();
  await saved;
  await expect(page.getByRole('status')).toHaveText('Profile saved.');
});

test('refreshes the stock count', { tag: '@regression' }, async ({ page }) => {
  await page.getByRole('button', { name: 'Refresh stock' }).click();
  await expect.poll(async () => page.getByTestId('stock').textContent()).toBe('12');
});
```

## Options

```js
{
  rules: {
    'testdrift/no-sleep-bypass': ['error', { helperNames: ['sleep', 'delay', 'wait', 'pause'] }],
  },
}
```

- `helperNames` (array of unique, non-empty strings): replaces the default list `["sleep", "delay", "wait"]`. Use `[]` to turn the helper check off.

## Limits and false positives

- Helper names are matched by name only. With the default list, an unrelated method such as `barrier.wait()` in a spec file is reported; remove the name from `helperNames` if your code has such APIs. The same name match is what reports `scheduler.wait()` from `timers/promises`.
- Only the executor's first parameter is treated as the resolver, and only the global `setTimeout` is checked inside the executor. `setInterval`, `setImmediate`, and busy loops are not reported.
- A sleep hidden in a helper with an unlisted name, defined in another file, is not visible to a syntactic rule. Add its name to `helperNames`.

## Related

- `playwright/no-wait-for-timeout` reports `page.waitForTimeout()` (enabled as `warn` by `eslint-plugin-playwright`'s `flat/recommended`).
- [Rules overview](../RULES.md)
