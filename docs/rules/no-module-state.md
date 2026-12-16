# `testdrift/no-module-state`

Disallows tests and hooks from writing to variables declared at module scope or in a `test.describe` body.

- **Presets:** `recommended`, `strict`, `typed` (`error`)
- **Type information:** not needed
- **Options:** none

## Why

A variable declared at the top of a spec file, or at the top of a `test.describe` callback, is shared by every test in that file. When a test writes to it, the next test depends on the order in which tests run. That breaks in ways that are hard to see locally:

- with `fullyParallel` or several workers, each worker has its own copy of the module, so the "shared" value is different in every worker;
- after a failure Playwright starts a new worker, so a retried test sees a freshly loaded module;
- `test.only`, `--grep`, and sharding run a subset of the tests, so a value that an earlier test was supposed to set is missing.

The pattern appears, for example, when one test needs data that another test created (`let orderId;` filled in by the first test, read by the second), whether the code is written by hand or with an AI assistant.

## What it reports

Inside the callback of a test (`test`, `test.only`, `test.skip`, `test.fixme`, `test.fail`, also with a details object) or a hook (`test.beforeAll`, `test.beforeEach`, `test.afterAll`, `test.afterEach`), including functions nested in that callback, the rule reports:

1. **Reassignment** of a `let` or `var` declared at module scope or directly in a `test.describe` body (any `.only`, `.skip`, `.fixme`, `.serial`, or `.parallel` form): `x = …`, `x += …`, `x++`, destructuring assignment, and `for (x of …)`.
2. **Mutation** of such a variable when it is initialized with an array, an object, a `Map`, or a `Set` (`const`, `let`, or `var`):
   - the methods `push`, `pop`, `shift`, `unshift`, `splice`, `set`, `add`, `delete`, and `clear`, also through a property chain (`state.items.push(…)`);
   - assignment to a property or element (`state.user = …`, `ids[0] = …`, `list.length = 0`), including `++`, `--`, and compound assignment;
   - the `delete` operator (`delete state.user`).

Reading shared values is allowed: constants, configuration, and lookups stay at module scope.

### Incorrect

```ts
let createdOrderId: string | undefined;
const visitedPages: string[] = [];

test.describe('orders', () => {
  let cartCount = 0;

  test.beforeEach(async ({ page }) => {
    visitedPages.push(page.url());
  });

  test('creates an order', { tag: '@critical' }, async ({ page }) => {
    createdOrderId = (await page.getByTestId('order-id').textContent()) ?? undefined;
    cartCount++;
  });
});
```

### Correct

```ts
const test = base.extend<{ orderId: string }>({
  orderId: async ({ page }, use) => {
    await page.goto('/cart.html');
    await page.getByRole('button', { name: 'Place order' }).click();
    await use((await page.getByTestId('order-id').textContent()) ?? '');
  },
});

test('shows the created order', { tag: '@critical' }, async ({ page, orderId }) => {
  await page.goto(`/account.html?order=${orderId}`);
  await expect(page.getByRole('heading', { name: `Order ${orderId}` })).toBeVisible();
});
```

Per-test values belong inside the test; values that several tests need belong in a [fixture](https://playwright.dev/docs/test-fixtures).

## Limits and false positives

- **Deliberate sharing in a serial group.** A `test.describe.serial` group that shares one `page` created in `beforeAll` is reported, because the rule cannot tell a deliberate design from an accident. If the sharing is intended, say why in a disable comment: `// eslint-disable-next-line testdrift/no-module-state -- one page for the whole serial checkout flow (QA-12)`.
- **Writes through a helper.** A module-level function that changes module state and is called from a test is not reported: the write is not inside a test callback.
- **Collections created another way.** Only variables initialized with `[]`, `{}`, `new Map(…)`, or `new Set(…)` (TypeScript `as`, `satisfies`, and `!` are looked through) are checked for mutation. A collection returned from a function, or mutated through the result of a call (`groups.get(key).push(…)`), is not reported, and neither are other mutating methods such as `sort()` or `Object.assign()`.
- **Test names.** The rule recognizes Playwright's `test` by name, by an import alias (`import { test as it } …`), and by `settings.playwright.globalAliases.test`; see [Rules overview](../RULES.md#settings).

## Related

- [Rules overview](../RULES.md)
