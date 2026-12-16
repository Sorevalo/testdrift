// testdrift/no-sleep-bypass: fixed waits that `playwright/no-wait-for-timeout`
// cannot see (AGENTS.md §5).
import type { Rule, Scope } from 'eslint';
import {
  findVariable,
  getLogicalParent,
  getPropertyName,
  getStaticString,
  isCallback,
  isGlobalReference,
  skipTypeWrappers,
  type CallbackNode,
  type EsNode,
  type EsNodeOf,
} from '../utils/ast.js';
import { ruleDocsUrl } from '../utils/docs.js';

const DEFAULT_HELPER_NAMES: readonly string[] = ['sleep', 'delay', 'wait'];
const TIMERS_PROMISES_SOURCES: ReadonlySet<string> = new Set(['timers/promises', 'node:timers/promises']);
/** Objects through which browsers and Node expose the global `setTimeout`. */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['globalThis', 'window', 'self', 'global']);
const WAIT_INSTEAD = 'Wait for a condition instead: a web-first assertion, `expect.poll()`, or `page.waitForResponse()`.';

type CallExpression = EsNodeOf<'CallExpression'>;

function readHelperNames(options: readonly unknown[]): ReadonlySet<string> {
  const first = options[0];
  if (typeof first !== 'object' || first === null) return new Set(DEFAULT_HELPER_NAMES);
  const names: unknown = Reflect.get(first, 'helperNames');
  if (!Array.isArray(names)) return new Set(DEFAULT_HELPER_NAMES);
  return new Set(names.filter((name): name is string => typeof name === 'string'));
}

/** The module name of `require('…')` or `import('…')` (also when awaited); otherwise `null`. */
function getModuleLoadSource(node: EsNode | null | undefined): string | null {
  if (node === null || node === undefined) return null;
  let value = skipTypeWrappers(node);
  if (value.type === 'AwaitExpression') value = skipTypeWrappers(value.argument);
  if (value.type === 'ImportExpression') return getStaticString(value.source);
  if (value.type !== 'CallExpression') return null;
  const callee = skipTypeWrappers(value.callee);
  const [argument] = value.arguments;
  if (callee.type !== 'Identifier' || callee.name !== 'require' || value.arguments.length !== 1 || argument === undefined) return null;
  return argument.type === 'SpreadElement' ? null : getStaticString(argument);
}

function isTimersPromisesSource(source: string | null): source is string {
  return source !== null && TIMERS_PROMISES_SOURCES.has(source);
}

/** True when a destructuring pattern binds `setTimeout` to `identifier`. */
function patternBindsSetTimeout(pattern: EsNode, identifier: EsNode): boolean {
  if (pattern.type !== 'ObjectPattern') return false;
  return pattern.properties.some((property) => {
    if (property.type !== 'Property') return false;
    const value = property.value.type === 'AssignmentPattern' ? property.value.left : property.value;
    const key = property.key;
    const keyName = !property.computed && key.type === 'Identifier' ? key.name : getStaticString(key);
    return keyName === 'setTimeout' && value === identifier;
  });
}

/**
 * Classifies how a variable is bound to `timers/promises`:
 * - `setTimeout`: the variable is that module's `setTimeout` (under any name);
 * - `module`: the variable is the module itself (namespace, default, or `require`).
 */
function timersPromisesBinding(variable: Scope.Variable): { kind: 'setTimeout' | 'module'; source: string } | null {
  for (const def of variable.defs) {
    if (def.type === 'ImportBinding') {
      const source = getStaticString(def.parent.source);
      if (!isTimersPromisesSource(source)) continue;
      if (def.node.type !== 'ImportSpecifier') return { kind: 'module', source };
      const imported = def.node.imported;
      const name = imported.type === 'Identifier' ? imported.name : String(imported.value);
      if (name === 'setTimeout') return { kind: 'setTimeout', source };
      continue;
    }
    if (def.type !== 'Variable') continue;
    const declarator = def.node;
    const init = declarator.init === null || declarator.init === undefined ? null : skipTypeWrappers(declarator.init);
    // const { setTimeout } = require('node:timers/promises');
    const source = getModuleLoadSource(init);
    if (isTimersPromisesSource(source)) {
      if (declarator.id.type === 'Identifier') return { kind: 'module', source };
      if (patternBindsSetTimeout(declarator.id, def.name)) return { kind: 'setTimeout', source };
      continue;
    }
    // const setTimeout = require('node:timers/promises').setTimeout;
    if (init?.type === 'MemberExpression' && declarator.id.type === 'Identifier' && getPropertyName(init) === 'setTimeout') {
      const memberSource = getModuleLoadSource(init.object);
      if (isTimersPromisesSource(memberSource)) return { kind: 'setTimeout', source: memberSource };
    }
  }
  return null;
}

/** The `timers/promises` module name when `callee` is that module's `setTimeout`; otherwise `null`. */
function timersPromisesSetTimeout(context: Rule.RuleContext, callee: EsNode): string | null {
  const node = skipTypeWrappers(callee);
  if (node.type === 'Identifier') {
    const variable = findVariable(context.sourceCode.getScope(node), node.name);
    const binding = variable === null ? null : timersPromisesBinding(variable);
    return binding?.kind === 'setTimeout' ? binding.source : null;
  }
  if (node.type !== 'MemberExpression' || getPropertyName(node) !== 'setTimeout') return null;
  const object = skipTypeWrappers(node.object);
  if (object.type === 'Identifier') {
    const variable = findVariable(context.sourceCode.getScope(object), object.name);
    const binding = variable === null ? null : timersPromisesBinding(variable);
    return binding?.kind === 'module' ? binding.source : null;
  }
  // require('node:timers/promises').setTimeout(100)
  const source = getModuleLoadSource(object);
  return isTimersPromisesSource(source) ? source : null;
}

/** True for the global `setTimeout`, also as `globalThis.setTimeout` or `window.setTimeout`. */
function isGlobalSetTimeout(context: Rule.RuleContext, callee: EsNode): boolean {
  const node = skipTypeWrappers(callee);
  if (node.type === 'Identifier') return node.name === 'setTimeout' && isGlobalReference(context.sourceCode, node);
  if (node.type !== 'MemberExpression' || getPropertyName(node) !== 'setTimeout') return false;
  const object = skipTypeWrappers(node.object);
  return object.type === 'Identifier' && GLOBAL_OBJECTS.has(object.name) && isGlobalReference(context.sourceCode, object);
}

/**
 * True when `reference` (a use of the executor's resolver) sits in the
 * callback argument of a global `setTimeout(…)` call inside `executor`.
 */
function isPassedToSetTimeout(context: Rule.RuleContext, reference: EsNode, executor: CallbackNode): boolean {
  let current = reference;
  while (current !== executor) {
    const { parent, child } = getLogicalParent(current);
    if (parent === null) return false;
    if (parent.type === 'CallExpression' && parent.arguments[0] === child && isGlobalSetTimeout(context, parent.callee)) return true;
    current = parent;
  }
  return false;
}

/** The name of a configured sleep helper that `call` invokes (`sleep(…)` or `helpers.sleep(…)`); otherwise `null`. */
function helperName(call: CallExpression, helperNames: ReadonlySet<string>): string | null {
  const callee = skipTypeWrappers(call.callee);
  if (callee.type === 'Identifier') return helperNames.has(callee.name) ? callee.name : null;
  if (callee.type === 'MemberExpression' && !callee.computed) {
    const name = getPropertyName(callee);
    return name !== null && helperNames.has(name) ? name : null;
  }
  return null;
}

export const noSleepBypass: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow fixed sleeps that bypass `playwright/no-wait-for-timeout`: setTimeout promises, `timers/promises`, and sleep helpers',
      recommended: true,
      url: ruleDocsUrl('no-sleep-bypass'),
    },
    schema: [
      {
        type: 'object',
        properties: {
          helperNames: {
            type: 'array',
            items: { type: 'string', minLength: 1 },
            uniqueItems: true,
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      promiseTimeout: `Fixed wait: this promise resolves from \`setTimeout()\`, which bypasses \`playwright/no-wait-for-timeout\`. ${WAIT_INSTEAD}`,
      timersPromises: `Fixed wait: \`setTimeout()\` from \`{{source}}\` sleeps for a fixed time. ${WAIT_INSTEAD}`,
      sleepHelper: `Fixed wait: \`{{name}}()\` is a sleep helper (see the \`helperNames\` option). ${WAIT_INSTEAD}`,
    },
  },
  create(context) {
    const helperNames = readHelperNames(context.options);
    return {
      NewExpression(node) {
        const callee = skipTypeWrappers(node.callee);
        if (callee.type !== 'Identifier' || callee.name !== 'Promise') return;
        const executor = node.arguments[0];
        if (!isCallback(executor)) return;
        const resolver = executor.params[0];
        if (resolver?.type !== 'Identifier') return;
        const variable = context.sourceCode.getDeclaredVariables(executor).find((candidate) => candidate.name === resolver.name);
        const passed =
          variable?.references.some(
            ({ identifier }) => identifier.type === 'Identifier' && isPassedToSetTimeout(context, identifier, executor),
          ) ?? false;
        if (passed) context.report({ node, messageId: 'promiseTimeout' });
      },
      CallExpression(node) {
        const source = timersPromisesSetTimeout(context, node.callee);
        if (source !== null) {
          context.report({ node, messageId: 'timersPromises', data: { source } });
          return;
        }
        const name = helperName(node, helperNames);
        if (name !== null) context.report({ node, messageId: 'sleepHelper', data: { name } });
      },
    };
  },
};
