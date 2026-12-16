import { rules } from '../src/index.js';
import { runRuleTests } from './rule-tester.js';

const header = "import { test, expect } from '@playwright/test';\n";
const atModule = 'at module scope';
const inDescribe = 'in a `test.describe()` body';

runRuleTests('no-module-state', rules['no-module-state'], {
  valid: [
    {
      name: 'reading module state is allowed',
      code: `${header}let baseUrl = '/shop';\nconst ids = [1, 2];\ntest('reads', async ({ page }) => {\n  await page.goto(baseUrl);\n  expect(ids.length).toBe(2);\n  ids.forEach((id) => id);\n});`,
    },
    {
      name: 'state that lives inside the test',
      code: `${header}test('local', async () => {\n  let count = 0;\n  const items = [];\n  count += 1;\n  items.push(count);\n});`,
    },
    {
      name: 'writes outside tests and hooks',
      code: `${header}let counter = 0;\ncounter = 1;\nfunction bump() { counter++; }\ntest.describe('group', () => {\n  counter = 2;\n});`,
    },
    {
      name: 'a const without a tracked collection',
      code: `${header}const page = createPage();\nconst list = buildList();\ntest('calls', async () => {\n  list.push(1);\n  page.title = 'x';\n});`,
    },
    {
      name: 'non-mutating methods and reads of a property',
      code: `${header}const cache = new Map();\nconst list = [];\ntest('reads', () => {\n  cache.get('a');\n  cache.has('a');\n  list.slice(0);\n  list.map((x) => x);\n  expect(cache.size).toBe(0);\n});`,
    },
    {
      name: 'mutating the result of a method call is not tracked',
      code: `${header}const groups = new Map();\ntest('nested', () => {\n  groups.get('a').push(1);\n});`,
    },
    {
      name: 'a test.skip condition function is not a test body',
      code: `${header}let seen = 0;\ntest.skip(() => { seen = 1; return false; });`,
    },
    {
      name: 'fixture functions passed to test.extend',
      code: `${header}let calls = 0;\nconst it = test.extend({ counter: async ({}, use) => { calls++; await use(calls); } });`,
    },
    {
      name: 'unrelated functions named like tests',
      code: 'let n = 0;\nfunction run(title, fn) { fn(); }\nrun("x", () => { n = 1; });\ndescribe("y", () => { let m = 0; it("z", () => { m = 1; }); });',
    },
    {
      name: 'a variable declared in a test, written in a nested callback',
      code: `${header}test('nested', async ({ page }) => {\n  let requests = 0;\n  page.on('request', () => { requests++; });\n});`,
    },
  ],
  invalid: [
    {
      name: 'reassignment of a module-level let in a test',
      code: `${header}let counter = 0;\ntest('increments', async () => {\n  counter++;\n  counter = counter + 1;\n  counter += 2;\n});`,
      errors: [
        { messageId: 'reassigned', data: { name: 'counter', where: atModule }, line: 4, column: 3 },
        { messageId: 'reassigned', data: { name: 'counter', where: atModule }, line: 5, column: 3 },
        { messageId: 'reassigned', data: { name: 'counter', where: atModule }, line: 6, column: 3 },
      ],
    },
    {
      name: 'var and destructuring writes in hooks',
      code: `${header}var token;\nlet user;\ntest.beforeAll(async ({ request }) => {\n  token = await login(request);\n});\ntest.afterEach(() => {\n  ({ user } = reset());\n});`,
      errors: [
        { messageId: 'reassigned', data: { name: 'token', where: atModule }, line: 5 },
        { messageId: 'reassigned', data: { name: 'user', where: atModule }, line: 8 },
      ],
    },
    {
      name: 'a let declared in a describe body and written in a test',
      code: `${header}test.describe('checkout', () => {\n  let orderId;\n  test('creates the order', async () => {\n    orderId = await createOrder();\n  });\n});`,
      errors: [{ messageId: 'reassigned', data: { name: 'orderId', where: inDescribe }, line: 5 }],
    },
    {
      name: 'describe modifiers and nested callbacks inside a test',
      code: `${header}test.describe.serial('flow', () => {\n  let requests = 0;\n  test('counts', { tag: '@smoke' }, async ({ page }) => {\n    page.on('request', () => { requests++; });\n  });\n});`,
      errors: [{ messageId: 'reassigned', data: { name: 'requests', where: inDescribe }, line: 5 }],
    },
    {
      name: 'test modifiers and hooks with a title',
      code: `${header}let a;\ntest.only('x', () => { a = 1; });\ntest.fixme('y', () => { a = 2; });\ntest.fail.only('z', () => { a = 3; });\ntest.beforeEach('setup', () => { a = 4; });`,
      errors: [
        { messageId: 'reassigned', line: 3 },
        { messageId: 'reassigned', line: 4 },
        { messageId: 'reassigned', line: 5 },
        { messageId: 'reassigned', line: 6 },
      ],
    },
    {
      name: 'mutating methods on module-level collections',
      code: `${header}const ids = [];\nconst seen = new Set();\nconst byId = new Map();\ntest('collects', () => {\n  ids.push(1);\n  ids.splice(0, 1);\n  seen.add('a');\n  seen.clear();\n  byId.set('a', 1);\n  byId.delete('a');\n});`,
      errors: [
        { messageId: 'mutated', data: { name: 'ids', where: atModule, operation: '`push()`' }, line: 6 },
        { messageId: 'mutated', data: { name: 'ids', where: atModule, operation: '`splice()`' }, line: 7 },
        { messageId: 'mutated', data: { name: 'seen', where: atModule, operation: '`add()`' }, line: 8 },
        { messageId: 'mutated', data: { name: 'seen', where: atModule, operation: '`clear()`' }, line: 9 },
        { messageId: 'mutated', data: { name: 'byId', where: atModule, operation: '`set()`' }, line: 10 },
        { messageId: 'mutated', data: { name: 'byId', where: atModule, operation: '`delete()`' }, line: 11 },
      ],
    },
    {
      name: 'member assignment, update, and the delete operator on a const object',
      code: `${header}const state = { user: null, count: 0, nested: { list: [] } };\ntest('mutates', () => {\n  state.user = 'ana';\n  state['count']++;\n  delete state.user;\n  state.nested.list.push(1);\n  state.nested.list.length = 0;\n});`,
      errors: [
        { messageId: 'mutated', data: { name: 'state', where: atModule, operation: 'an assignment to a property' }, line: 4 },
        { messageId: 'mutated', data: { name: 'state', where: atModule, operation: '`++` on a property' }, line: 5 },
        { messageId: 'mutated', data: { name: 'state', where: atModule, operation: 'the `delete` operator' }, line: 6 },
        { messageId: 'mutated', data: { name: 'state', where: atModule, operation: '`push()`' }, line: 7 },
        { messageId: 'mutated', data: { name: 'state', where: atModule, operation: 'an assignment to a property' }, line: 8 },
      ],
    },
    {
      name: 'for-of targets, decrements, and compound property assignment',
      code: `${header}let current;\nlet remaining = 3;\nconst totals = { sum: 0 };\ntest('loops', () => {\n  for (current of [1, 2]) totals.sum += current;\n  remaining--;\n});`,
      errors: [
        { messageId: 'reassigned', data: { name: 'current', where: atModule }, line: 6, column: 8 },
        { messageId: 'mutated', data: { name: 'totals', where: atModule, operation: 'an assignment to a property' }, line: 6 },
        { messageId: 'reassigned', data: { name: 'remaining', where: atModule }, line: 7 },
      ],
    },
    {
      name: 'optional chaining',
      code: `${header}const ids = [];\ntest('optional', () => {\n  ids?.push(1);\n});`,
      errors: [{ messageId: 'mutated', line: 4 }],
    },
    {
      name: 'a const collection in a describe body, mutated in a hook',
      code: `${header}test.describe('cart', () => {\n  const added = [];\n  test.afterEach(() => {\n    added.pop();\n  });\n});`,
      errors: [{ messageId: 'mutated', data: { name: 'added', where: inDescribe, operation: '`pop()`' }, line: 5 }],
    },
    {
      name: 'a module-level let array is both reassigned and mutated',
      code: `${header}let items = [];\ntest('x', () => {\n  items.unshift(1);\n  items = [];\n});`,
      errors: [
        { messageId: 'mutated', line: 4 },
        { messageId: 'reassigned', line: 5 },
      ],
    },
    {
      name: 'TypeScript wrappers around collections',
      code: `${header}const ids = [] as string[];\nconst cache: Record<string, number> = {};\nlet page!: unknown;\ntest('typed', () => {\n  (ids as string[]).push('a');\n  ids!.shift();\n  cache['a'] = 1;\n  page = undefined;\n});`,
      typescriptOnly: true,
      errors: [
        { messageId: 'mutated', line: 6 },
        { messageId: 'mutated', line: 7 },
        { messageId: 'mutated', line: 8 },
        { messageId: 'reassigned', line: 9 },
      ],
    },
    {
      name: 'an import alias of test and a configured alias',
      code: "import { test as base } from '@playwright/test';\nlet a = 0;\nbase('x', () => { a = 1; });\nit('y', () => { a = 2; });",
      settings: { playwright: { globalAliases: { test: ['it'] } } },
      errors: [
        { messageId: 'reassigned', line: 3 },
        { messageId: 'reassigned', line: 4 },
      ],
    },
    {
      name: 'an extended test object named test',
      code: "import { test as base } from '@playwright/test';\nconst test = base.extend({});\nlet a = 0;\ntest('x', () => { a = 1; });",
      errors: [{ messageId: 'reassigned', line: 4 }],
    },
  ],
});
