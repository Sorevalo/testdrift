# `testdrift/no-trivial-assertions`

Disallows assertions whose outcome is fixed when the test is written, and empty `test.step()` bodies.

- **Presets:** `recommended`, `strict`, `typed` (`error`)
- **Type information:** not needed
- **Options:** none

## Why

An assertion that compares a value with itself, or a literal with a literal, can never tell you anything about the application: it passes (or fails) no matter what the page does. Such assertions make a test look checked when it is not. They can appear when an assertion is added only so that a test has one, by hand or with an AI assistant; the same goes for empty `test.step()` placeholders, which report a passing step in the HTML report.

## What it reports

For `expect(…)`, `expect.soft(…)`, and custom `…Expect(…)` functions, with or without `.not`:

1. **Literal compared with literals:** `expect(<literal>).<matcher>(<literal>, …)`, where every matcher argument is a literal. Literals are strings, numbers, bigints, booleans, `null`, regular expressions, template literals without expressions, `-1`/`+1`, and `undefined`.
2. **The same operand on both sides:** `expect(X).toBe(X)`, `toEqual(X)`, or `toStrictEqual(X)`, where `X` is the same identifier or member chain on both sides (`total`, `cart.items`, `this.state['user']` and `this.state.user`, `rows[0]`).
3. **Presence checks on a literal:** `expect(<non-null literal>).toBeTruthy()`, `.toBeDefined()`, or `.not.toBeNull()`.
4. **Empty steps:** `test.step(name, async () => {})`, with an arrow function or a function expression whose body has no statements (comments do not count).

`.resolves` and `.rejects` chains, and `expect.poll(…)`, are not checked.

### Incorrect

```ts
test('places an order', { tag: '@critical' }, async ({ page }) => {
  const cart: unknown = await (await page.request.get('/api/cart')).json();

  await test.step('fill in the address', async () => {});

  await page.getByRole('button', { name: 'Place order' }).click();
  expect(true).toBe(true);
  expect(cart).toEqual(cart);
  expect('order placed').toBeTruthy();
  expect(200).not.toBeNull();
});
```

### Correct

```ts
test('places an order', { tag: '@critical' }, async ({ page }) => {
  await test.step('fill in the address', async () => {
    await page.getByLabel('Street').fill('1 Example Road');
    await expect(page.getByLabel('Street')).toHaveValue('1 Example Road');
  });

  const response = page.waitForResponse((candidate) => candidate.url().endsWith('/orders'));
  await page.getByRole('button', { name: 'Place order' }).click();
  expect((await response).status()).toBe(201);
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible();
});
```

## API responses: `toBeOK()`

For an `APIResponse`, prefer `await expect(response).toBeOK()` over `expect(response.ok()).toBeTruthy()` or `expect(response.status()).toBe(200)`: on failure, `toBeOK()` prints the request log and, for a text or JSON response, the start of the response body. This is guidance only and is not enforced, because telling an `APIResponse` apart from other values needs type information. See [Rules overview](../RULES.md#api-responses-tobeok).

## Limits and false positives

- Member chains are compared by their text, not by their value: `expect(counter.next).toBe(counter.next)` is reported even if `next` is a getter that changes. Calls (`expect(next()).toBe(next())`) are never compared.
- Zero-argument matchers other than the three above (`expect(false).toBeFalsy()`) are not reported, and neither are `expect(null).toBeTruthy()` or `expect(undefined).toBeDefined()`, which always fail rather than always pass.
- `test.step.skip(…)` with an empty body is not reported.
- A locator passed to `expect` with a presence matcher (`expect(page.getByRole('button')).toBeTruthy()`) is reported by `playwright/no-unnecessary-assertions`, which is enabled in every preset.

## Related

- [Rules overview](../RULES.md)
