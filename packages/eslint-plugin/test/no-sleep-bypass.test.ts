import { rules } from '../src/index.js';
import { runRuleTests } from './rule-tester.js';

const promiseTimeout = { messageId: 'promiseTimeout' } as const;

runRuleTests('no-sleep-bypass', rules['no-sleep-bypass'], {
  valid: [
    { name: 'a web-first assertion', code: "await expect(page.getByRole('status')).toHaveText('Saved');" },
    { name: 'a promise that resolves from an event', code: "await new Promise((resolve) => page.once('load', resolve));" },
    { name: 'setTimeout that does not resolve the promise', code: 'await new Promise((resolve, reject) => { setTimeout(() => reject(new Error("timeout")), 5000); task.then(resolve); });' },
    { name: 'a promise without an executor function', code: 'await new Promise(executor);' },
    { name: 'a locally defined setTimeout', code: 'function setTimeout(callback) { callback(); }\nawait new Promise((resolve) => setTimeout(resolve, 10));' },
    { name: 'the resolver passed as a later argument', code: 'await new Promise((resolve) => setTimeout(log, 10, resolve));' },
    { name: 'a global await setTimeout (returns a timer id, not a promise)', code: 'await setTimeout(() => {}, 100);' },
    { name: 'setTimeout from another module', code: "import { setTimeout } from './clock.js';\nawait setTimeout(100);" },
    { name: 'another export of timers/promises', code: "import { setImmediate } from 'node:timers/promises';\nawait setImmediate();" },
    { name: 'a name that only contains a helper name', code: 'await sleepy(10);\nawait waitForReady();\nawait page.waitForURL(url);' },
    { name: 'helper names replaced by the option', code: 'await sleep(500);', options: [{ helperNames: ['pause'] }] },
    { name: 'no helper names at all', code: 'await sleep(500);', options: [{ helperNames: [] }] },
    { name: 'computed member call', code: "await helpers['sleep'](500);" },
  ],
  invalid: [
    {
      name: 'arrow executor passing the resolver to setTimeout',
      code: 'await new Promise((resolve) => setTimeout(resolve, 500));',
      errors: [{ ...promiseTimeout, line: 1, column: 7 }],
    },
    { name: 'resolver called from a timer callback', code: 'await new Promise((r) => { setTimeout(() => r(), 500); });', errors: [promiseTimeout] },
    { name: 'resolver called in a function body', code: 'await new Promise(function (done) { setTimeout(function () { done(true); }, 500); });', errors: [promiseTimeout] },
    { name: 'globalThis.setTimeout', code: 'await new Promise((resolve) => globalThis.setTimeout(resolve, 500));', errors: [promiseTimeout] },
    { name: 'window.setTimeout', code: 'await new Promise((resolve) => window.setTimeout(resolve, 500));', errors: [promiseTimeout] },
    { name: 'a sleep helper definition', code: 'const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));', errors: [promiseTimeout] },
    {
      name: 'TypeScript generic and non-null resolver',
      code: 'await new Promise<void>((resolve) => setTimeout(resolve!, 500));',
      typescriptOnly: true,
      errors: [promiseTimeout],
    },
    {
      name: 'named import from node:timers/promises',
      code: "import { setTimeout } from 'node:timers/promises';\nawait setTimeout(1000);",
      errors: [{ messageId: 'timersPromises', data: { source: 'node:timers/promises' }, line: 2, column: 7 }],
    },
    {
      name: 'renamed import is tracked by binding, not by name',
      code: "import { setTimeout as pause } from 'timers/promises';\nawait pause(1000);",
      errors: [{ messageId: 'timersPromises', data: { source: 'timers/promises' }, line: 2 }],
    },
    {
      name: 'namespace and default imports',
      code: "import * as timers from 'node:timers/promises';\nimport clock from 'timers/promises';\nawait timers.setTimeout(10);\nawait clock.setTimeout(10);",
      errors: [
        { messageId: 'timersPromises', line: 3 },
        { messageId: 'timersPromises', line: 4 },
      ],
    },
    {
      name: 'require() forms',
      code: [
        "const { setTimeout: nap } = require('node:timers/promises');",
        "const timers = require('timers/promises');",
        "const later = require('timers/promises').setTimeout;",
        'await nap(10);',
        'await timers.setTimeout(10);',
        'await later(10);',
        "await require('node:timers/promises').setTimeout(10);",
      ].join('\n'),
      errors: [
        { messageId: 'timersPromises', line: 4 },
        { messageId: 'timersPromises', line: 5 },
        { messageId: 'timersPromises', line: 6 },
        { messageId: 'timersPromises', line: 7 },
      ],
    },
    {
      name: 'dynamic import',
      code: "const { setTimeout } = await import('node:timers/promises');\nawait setTimeout(10);",
      errors: [{ messageId: 'timersPromises', line: 2 }],
    },
    {
      name: 'a renamed timers import named like a helper is reported once',
      code: "import { setTimeout as sleep } from 'node:timers/promises';\nawait sleep(10);",
      errors: [{ messageId: 'timersPromises', line: 2 }],
    },
    {
      name: 'default helper names',
      code: 'await sleep(500);\nawait delay(1);\nawait wait(2);\nawait helpers.sleep(3);\nthis.wait(4);',
      errors: [
        { messageId: 'sleepHelper', data: { name: 'sleep' }, line: 1 },
        { messageId: 'sleepHelper', data: { name: 'delay' }, line: 2 },
        { messageId: 'sleepHelper', data: { name: 'wait' }, line: 3 },
        { messageId: 'sleepHelper', data: { name: 'sleep' }, line: 4 },
        { messageId: 'sleepHelper', data: { name: 'wait' }, line: 5 },
      ],
    },
    {
      name: 'configured helper names',
      code: 'await pause(500);\nawait sleep(500);',
      options: [{ helperNames: ['pause'] }],
      errors: [{ messageId: 'sleepHelper', data: { name: 'pause' }, line: 1 }],
    },
  ],
});
