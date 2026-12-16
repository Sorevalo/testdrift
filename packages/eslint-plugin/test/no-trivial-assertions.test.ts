import { rules } from '../src/index.js';
import { runRuleTests } from './rule-tester.js';

const header = "import { test, expect } from '@playwright/test';\n";

runRuleTests('no-trivial-assertions', rules['no-trivial-assertions'], {
  valid: [
    { name: 'a value from the application', code: `${header}expect(total).toBe(30);\nawait expect(page.getByRole('status')).toHaveText('Saved');` },
    { name: 'different identifiers', code: `${header}expect(actual).toEqual(expected);\nexpect(a.b).toBe(a.c);\nexpect(a[0]).toBe(a[1]);\nexpect(a[i]).toBe(a[j]);` },
    { name: 'same operands with a non-equality matcher', code: `${header}expect(count).toBeGreaterThanOrEqual(count);` },
    { name: 'calls are not compared', code: `${header}expect(next()).toBe(next());` },
    { name: 'a literal subject with a non-literal expected value', code: `${header}expect(3).toBe(items.length);` },
    { name: 'null with presence matchers', code: `${header}expect(null).toBeTruthy();\nexpect(undefined).toBeDefined();` },
    { name: 'other matchers on a literal', code: `${header}expect(true).toBeFalsy();\nexpect(1).not.toBeTruthy();` },
    { name: 'resolves and rejects chains', code: `${header}await expect(1).resolves.toBe(1);\nawait expect(x).rejects.toBe(x);` },
    { name: 'expect.poll takes a function', code: `${header}await expect.poll(() => 1).toBe(1);` },
    { name: 'a step with a body', code: `${header}await test.step('open the cart', async () => {\n  await page.goto('/cart');\n});` },
    { name: 'a step with an expression body', code: `${header}await test.step('open the cart', async () => page.goto('/cart'));` },
    { name: 'not Playwright', code: 'assert(1).toBe(1);\nsuite.step("x", async () => {});' },
    { name: 'a custom message argument is ignored', code: `${header}expect(total, 'total').toBe(30);` },
    { name: 'a step without a callback', code: `${header}test.step(fn);` },
  ],
  invalid: [
    {
      name: 'literal compared with a literal',
      code: `${header}expect(true).toBe(true);\nexpect('a').toEqual('a');\nexpect(1).not.toBe(2);\nexpect(-1).toBe(-1);\nexpect(\`x\`).toContain('x');\nexpect(undefined).toBe(undefined);\nexpect(1.0).toBeCloseTo(1, 5);`,
      errors: [
        { messageId: 'literalComparison', line: 2, column: 1 },
        { messageId: 'literalComparison', line: 3 },
        { messageId: 'literalComparison', line: 4 },
        { messageId: 'literalComparison', line: 5 },
        { messageId: 'literalComparison', line: 6 },
        { messageId: 'literalComparison', line: 7 },
        { messageId: 'literalComparison', line: 8 },
      ],
    },
    {
      name: 'expect.soft and custom expect names',
      code: `${header}expect.soft(200).toBe(200);\nconst myExpect = expect.extend({});\nmyExpect(1).toBe(1);`,
      errors: [
        { messageId: 'literalComparison', line: 2 },
        { messageId: 'literalComparison', line: 4 },
      ],
    },
    {
      name: 'the same identifier or member chain on both sides',
      code: `${header}expect(total).toBe(total);\nexpect(cart.items).toEqual(cart.items);\nexpect(this.state['user']).toStrictEqual(this.state.user);\nexpect(rows[0]).not.toBe(rows[0]);\nexpect(a?.b).toBe(a.b);\nexpect(list[i]).toBe(list[i]);`,
      errors: [
        { messageId: 'sameOperand', data: { text: 'total' }, line: 2 },
        { messageId: 'sameOperand', data: { text: 'cart.items' }, line: 3 },
        { messageId: 'sameOperand', data: { text: "this.state['user']" }, line: 4 },
        { messageId: 'sameOperand', data: { text: 'rows[0]' }, line: 5 },
        { messageId: 'sameOperand', data: { text: 'a?.b' }, line: 6 },
        { messageId: 'sameOperand', data: { text: 'list[i]' }, line: 7 },
      ],
    },
    {
      name: 'presence matchers on a non-null literal',
      code: `${header}expect(true).toBeTruthy();\nexpect('saved').toBeDefined();\nexpect(42).not.toBeNull();\nexpect(0).toBeTruthy();`,
      errors: [
        { messageId: 'literalPresence', data: { text: 'true', matcher: 'toBeTruthy' }, line: 2 },
        { messageId: 'literalPresence', data: { text: "'saved'", matcher: 'toBeDefined' }, line: 3 },
        { messageId: 'literalPresence', data: { text: '42', matcher: 'not.toBeNull' }, line: 4 },
        { messageId: 'literalPresence', data: { text: '0', matcher: 'toBeTruthy' }, line: 5 },
      ],
    },
    {
      name: 'empty step bodies',
      code: `${header}await test.step('verify the receipt', async () => {});\nawait test.step('log in', function () {\n  // TODO\n});`,
      errors: [
        { messageId: 'emptyStep', line: 2, column: 7 },
        { messageId: 'emptyStep', line: 3 },
      ],
    },
    {
      name: 'TypeScript wrappers',
      code: `${header}expect(1 as number).toBe(1);\nexpect(total!).toBe(total);\nexpect<boolean>(true).toBeTruthy();`,
      typescriptOnly: true,
      errors: [
        { messageId: 'literalComparison', line: 2 },
        { messageId: 'sameOperand', line: 3 },
        { messageId: 'literalPresence', line: 4 },
      ],
    },
  ],
});
