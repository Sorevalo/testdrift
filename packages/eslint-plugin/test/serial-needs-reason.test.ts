import { rules } from '../src/index.js';
import { runRuleTests } from './rule-tester.js';

const header = "import { test } from '@playwright/test';\n";

runRuleTests('serial-needs-reason', rules['serial-needs-reason'], {
  valid: [
    { name: 'parallel and default groups', code: `${header}test.describe('a', () => {});\ntest.describe.parallel('b', () => {});\ntest.describe.configure({ mode: 'parallel' });` },
    { name: 'a line comment directly above', code: `${header}// The steps share one account on purpose.\ntest.describe.serial('flow', () => {});` },
    { name: 'a block comment directly above', code: `${header}/* Signup is rate limited per account. */\ntest.describe.serial('flow', () => {});` },
    {
      name: 'a JSDoc block directly above',
      code: `${header}/**\n * Orders must exist before refunds.\n */\ntest.describe.serial('refunds', () => {});`,
    },
    { name: 'a ticket key is enough', code: `${header}// QA-42\ntest.describe.serial('flow', () => {});` },
    { name: 'an issue reference is enough', code: `${header}// see #7\ntest.describe.serial('flow', () => {});` },
    { name: 'a URL is enough', code: `${header}// https://x.io/1\ntest.describe.serial('flow', () => {});` },
    { name: 'a comment as the first line inside', code: `${header}test.describe.serial('flow', () => {\n  // The cart persists between steps.\n  test('a', async () => {});\n});` },
    { name: 'a comment on the opening line', code: `${header}test.describe.serial('flow', () => { // ABC-7\n  test('a', async () => {});\n});` },
    { name: 'a comment in an otherwise empty body', code: `${header}test.describe.serial('flow', () => {\n  // Placeholder until the flow exists.\n});` },
    {
      name: 'several line comments read together',
      code: `${header}// Order matters:\n// checkout reuses the cart.\ntest.describe.serial('flow', () => {});`,
    },
    { name: 'serial modifiers', code: `${header}// Shares one seeded account.\ntest.describe.serial.only('flow', () => {});` },
    {
      name: 'configure with a reason above it',
      code: `${header}test.describe('flow', () => {\n  // Steps share a single cart (QA-12).\n  test.describe.configure({ mode: 'serial', retries: 1 });\n});`,
    },
    { name: 'configure with a quoted key', code: `${header}// The wizard keeps state between pages.\ntest.describe.configure({ 'mode': \`serial\` });` },
    { name: 'a directive does not break the comment block', code: `${header}// The wizard keeps state between pages.\n/* global wizardState */\ntest.describe.serial('flow', () => {});` },
    { name: 'a serial describe without a callback is not a group', code: `${header}test.describe.serial(title);` },
    { name: 'configure without serial mode', code: `${header}test.describe.configure({ retries: 2 });\ntest.describe.configure(options);` },
    { name: 'not Playwright', code: "describe.serial('flow', () => {});\nsuite.describe.serial('flow', () => {});" },
  ],
  invalid: [
    {
      name: 'no comment',
      code: `${header}test.describe.serial('flow', () => {\n  test('a', async () => {});\n});`,
      errors: [{ messageId: 'serialDescribe', data: { call: 'test.describe.serial()' }, line: 2, column: 1 }],
    },
    {
      name: 'a comment that is too short',
      code: `${header}// order\ntest.describe.serial('flow', () => {});`,
      errors: [{ messageId: 'serialDescribe', line: 3 }],
    },
    {
      name: 'a blank line between the comment and the call',
      code: `${header}// The steps share one account on purpose.\n\ntest.describe.serial('flow', () => {});`,
      errors: [{ messageId: 'serialDescribe', line: 4 }],
    },
    {
      name: 'a trailing comment of the previous statement',
      code: `${header}const user = createUser(); // the user shared by the flow\ntest.describe.serial('flow', () => {});`,
      errors: [{ messageId: 'serialDescribe', line: 3 }],
    },
    {
      name: 'a trailing comment on the same line',
      code: `${header}test.describe.serial('flow', () => {}); // keeps the order of the checkout steps`,
      errors: [{ messageId: 'serialDescribe', line: 2 }],
    },
    {
      name: 'a directive comment is not a reason',
      code: `${header}/* global sharedCheckoutAccount */\ntest.describe.serial('flow', () => {});`,
      errors: [{ messageId: 'serialDescribe', line: 3 }],
    },
    {
      name: 'a comment after the first statement',
      code: `${header}test.describe.serial('flow', () => {\n  test('a', async () => {});\n  // The steps share one account on purpose.\n});`,
      errors: [{ messageId: 'serialDescribe', line: 2 }],
    },
    {
      name: 'serial modifiers',
      code: `${header}test.describe.serial.skip('flow', () => {});\ntest.describe.serial.fixme.only('flow', () => {});`,
      errors: [
        { messageId: 'serialDescribe', data: { call: 'test.describe.serial.skip()' }, line: 2 },
        { messageId: 'serialDescribe', data: { call: 'test.describe.serial.fixme.only()' }, line: 3 },
      ],
    },
    {
      name: 'configure without a reason',
      code: `${header}test.describe('flow', () => {\n  test.describe.configure({ mode: 'serial' });\n});`,
      errors: [{ messageId: 'serialConfigure', line: 3, column: 3 }],
    },
    {
      name: 'configure: a comment inside a later callback does not count',
      code: `${header}test.describe.configure({ mode: "serial" });\ntest('a', async () => {\n  // The steps share one account on purpose.\n});`,
      errors: [{ messageId: 'serialConfigure', line: 2 }],
    },
    {
      name: 'an import alias',
      code: "import { test as it } from '@playwright/test';\nit.describe.serial('flow', () => {});",
      errors: [{ messageId: 'serialDescribe', line: 2 }],
    },
    {
      name: 'TypeScript satisfies around the options',
      code: `${header}test.describe.configure({ mode: 'serial' } satisfies object);`,
      typescriptOnly: true,
      errors: [{ messageId: 'serialConfigure', line: 2 }],
    },
  ],
});
