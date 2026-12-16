// testdrift/no-module-state: state shared between tests through variables
// declared at module scope or in a `test.describe` body (AGENTS.md §5).
import type { Rule, Scope } from 'eslint';
import { getLogicalParent, getParent, getPropertyName, isCallback, skipTypeWrappers, type EsNode, type EsNodeOf } from '../utils/ast.js';
import { ruleDocsUrl } from '../utils/docs.js';
import { isDescribeCallback, isTestOrHookCallback } from '../utils/playwright.js';

type SharedPlace = 'module' | 'describe';

const WHERE: Readonly<Record<SharedPlace, string>> = {
  module: 'at module scope',
  describe: 'in a `test.describe()` body',
};
const MUTATING_METHODS: ReadonlySet<string> = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'set', 'add', 'delete', 'clear']);
const COLLECTION_CONSTRUCTORS: ReadonlySet<string> = new Set(['Map', 'Set']);
const ADVICE = 'Tests can run in any order, are retried in a fresh worker, and do not share module state across parallel workers; keep the value inside the test or move it into a fixture.';

/** Where a scope's variables are shared by several tests, or `null` when they are not. */
function sharedPlace(context: Rule.RuleContext, scope: Scope.Scope): SharedPlace | null {
  if (scope.block.type === 'Program') return 'module';
  if (scope.type === 'function' && isCallback(scope.block) && isDescribeCallback(context, scope.block)) return 'describe';
  return null;
}

/** True when the declarator initializes a plain identifier with an array, object, `Map`, or `Set`. */
function holdsCollection(declarator: EsNodeOf<'VariableDeclarator'>): boolean {
  if (declarator.id.type !== 'Identifier' || declarator.init === null || declarator.init === undefined) return false;
  const init = skipTypeWrappers(declarator.init);
  if (init.type === 'ArrayExpression' || init.type === 'ObjectExpression') return true;
  if (init.type !== 'NewExpression') return false;
  const callee = skipTypeWrappers(init.callee);
  return callee.type === 'Identifier' && COLLECTION_CONSTRUCTORS.has(callee.name);
}

/**
 * Describes how a read of a shared collection mutates it: a mutating method
 * call, an assignment or update of one of its properties, or `delete`.
 * `null` for a plain read.
 */
function findMutation(identifier: EsNode): string | null {
  const first = getLogicalParent(identifier);
  if (first.parent?.type !== 'MemberExpression' || first.parent.object !== first.child) return null;
  let member: EsNodeOf<'MemberExpression'> = first.parent;
  for (;;) {
    const { parent, child } = getLogicalParent(member);
    if (parent === null) return null;
    if (parent.type === 'MemberExpression' && parent.object === child) {
      member = parent;
      continue;
    }
    if (parent.type === 'CallExpression' && parent.callee === child) {
      const method = getPropertyName(member);
      return method !== null && MUTATING_METHODS.has(method) ? `\`${method}()\`` : null;
    }
    if (parent.type === 'AssignmentExpression' && parent.left === child) return 'an assignment to a property';
    if (parent.type === 'UpdateExpression' && parent.argument === child) return `\`${parent.operator}\` on a property`;
    if (parent.type === 'UnaryExpression' && parent.operator === 'delete' && parent.argument === child) return 'the `delete` operator';
    return null;
  }
}

export const noModuleState: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow tests and hooks from writing to variables declared at module scope or in a `test.describe` body',
      recommended: true,
      url: ruleDocsUrl('no-module-state'),
    },
    schema: [],
    messages: {
      reassigned: `\`{{name}}\` is declared {{where}} and reassigned inside a test or hook. ${ADVICE}`,
      mutated: `\`{{name}}\` is declared {{where}} and mutated inside a test or hook ({{operation}}). ${ADVICE}`,
    },
  },
  create(context) {
    const callbackCache = new Map<EsNode, boolean>();

    /** True when `node` is inside the callback of a test or a hook. */
    function isInsideTestOrHook(node: EsNode): boolean {
      for (let current = getParent(node); current !== null; current = getParent(current)) {
        if (!isCallback(current)) continue;
        let cached = callbackCache.get(current);
        if (cached === undefined) {
          cached = isTestOrHookCallback(context, current);
          callbackCache.set(current, cached);
        }
        if (cached) return true;
      }
      return false;
    }

    function checkVariable(variable: Scope.Variable, where: SharedPlace): void {
      const def = variable.defs[0];
      if (def?.type !== 'Variable') return;
      const kind = def.parent.kind;
      const reassignable = kind === 'let' || kind === 'var';
      if (!reassignable && kind !== 'const') return;
      const collection = holdsCollection(def.node);
      if (!reassignable && !collection) return;

      for (const reference of variable.references) {
        const identifier = reference.identifier;
        if (identifier.type !== 'Identifier' || reference.init === true) continue;
        if (reassignable && reference.isWrite()) {
          if (isInsideTestOrHook(identifier)) {
            context.report({ node: identifier, messageId: 'reassigned', data: { name: variable.name, where: WHERE[where] } });
          }
          continue;
        }
        if (!collection) continue;
        const operation = findMutation(identifier);
        if (operation !== null && isInsideTestOrHook(identifier)) {
          context.report({ node: identifier, messageId: 'mutated', data: { name: variable.name, where: WHERE[where], operation } });
        }
      }
    }

    return {
      'Program:exit'() {
        const scopeManager = context.sourceCode.scopeManager;
        for (const scope of scopeManager.scopes) {
          const where = sharedPlace(context, scope);
          if (where === null) continue;
          for (const variable of scope.variables) checkVariable(variable, where);
        }
      },
    };
  },
};
