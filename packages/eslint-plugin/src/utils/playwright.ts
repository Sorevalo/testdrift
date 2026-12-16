// Recognition of Playwright Test calls (`test`, hooks, `test.describe`,
// `test.step`, `expect`) on a plain ESTree. Purely syntactic: no type
// information is needed.
import type { Rule } from 'eslint';
import {
  findVariable,
  getCallback,
  getParent,
  getPropertyName,
  skipTypeWrappers,
  type CallbackNode,
  type EsNode,
  type EsNodeOf,
} from './ast.js';

type CallExpression = EsNodeOf<'CallExpression'>;

/** Modifiers that may follow `test` in a call that declares a test. */
const TEST_MODIFIERS: ReadonlySet<string> = new Set(['only', 'skip', 'fixme', 'fail']);
/** Modifiers that may follow `test.describe` in a call that declares a group. */
const DESCRIBE_MODIFIERS: ReadonlySet<string> = new Set(['only', 'skip', 'fixme', 'serial', 'parallel']);
const HOOK_NAMES: ReadonlySet<string> = new Set(['beforeAll', 'beforeEach', 'afterAll', 'afterEach']);
/** The same `expect` names eslint-plugin-playwright accepts: `expect` and `…Expect`. */
const EXPECT_NAME = /^expect$|Expect$/u;

/**
 * Extra names for Playwright's `test`, read from the setting that
 * eslint-plugin-playwright uses:
 * `settings: { playwright: { globalAliases: { test: ['it'] } } }`.
 */
function testAliasesFromSettings(settings: Readonly<Record<string, unknown>>): readonly string[] {
  const playwright = settings['playwright'];
  if (typeof playwright !== 'object' || playwright === null) return [];
  const globalAliases: unknown = Reflect.get(playwright, 'globalAliases');
  if (typeof globalAliases !== 'object' || globalAliases === null) return [];
  const aliases: unknown = Reflect.get(globalAliases, 'test');
  return Array.isArray(aliases) ? aliases.filter((alias): alias is string => typeof alias === 'string') : [];
}

function importedName(specifier: EsNodeOf<'ImportSpecifier'>): string {
  const imported = specifier.imported;
  return imported.type === 'Identifier' ? imported.name : String(imported.value);
}

/**
 * True when `identifier` names Playwright's `test` object: `test` itself, an
 * import of `test` under another name (`import { test as it } …`), or an alias
 * from `settings.playwright.globalAliases.test`.
 */
function isTestIdentifier(context: Rule.RuleContext, identifier: EsNodeOf<'Identifier'>): boolean {
  if (identifier.name === 'test') return true;
  if (testAliasesFromSettings(context.settings).includes(identifier.name)) return true;
  const variable = findVariable(context.sourceCode.getScope(identifier), identifier.name);
  return (
    variable?.defs.some((def) => def.type === 'ImportBinding' && def.node.type === 'ImportSpecifier' && importedName(def.node) === 'test') ??
    false
  );
}

/**
 * The member names of a call on Playwright's `test`, starting with `test`:
 * `['test', 'describe', 'serial']` for `test.describe.serial(…)`. `null` when
 * the callee is not a static member chain rooted at `test`.
 */
export function getTestChain(context: Rule.RuleContext, call: CallExpression): readonly string[] | null {
  const names: string[] = [];
  let current = skipTypeWrappers(call.callee);
  while (current.type === 'MemberExpression') {
    const name = getPropertyName(current);
    if (name === null) return null;
    names.unshift(name);
    current = skipTypeWrappers(current.object);
  }
  if (current.type !== 'Identifier' || !isTestIdentifier(context, current)) return null;
  return ['test', ...names];
}

/** `test(title, [details], body)` and its `.only`, `.skip`, `.fixme`, `.fail` forms. */
export function isTestDeclaration(chain: readonly string[], call: CallExpression): boolean {
  return chain.slice(1).every((name) => TEST_MODIFIERS.has(name)) && call.arguments.length >= 2 && getCallback(call) !== null;
}

/** `test.beforeAll`, `test.beforeEach`, `test.afterAll`, `test.afterEach` with a callback. */
export function isHook(chain: readonly string[], call: CallExpression): boolean {
  return chain.length === 2 && HOOK_NAMES.has(chain[1] ?? '') && getCallback(call) !== null;
}

/** `test.describe(…)` and its `.only`, `.skip`, `.fixme`, `.serial`, `.parallel` forms, with a callback. */
export function isDescribe(chain: readonly string[], call: CallExpression): boolean {
  return chain[1] === 'describe' && chain.slice(2).every((name) => DESCRIBE_MODIFIERS.has(name)) && getCallback(call) !== null;
}

/** The call that `callback` is the last argument of, if any. */
function getOwningCall(callback: CallbackNode): CallExpression | null {
  const parent = getParent(callback);
  return parent?.type === 'CallExpression' && getCallback(parent) === callback ? parent : null;
}

/** True when `callback` is the body of a test or of a hook. */
export function isTestOrHookCallback(context: Rule.RuleContext, callback: CallbackNode): boolean {
  const call = getOwningCall(callback);
  if (call === null) return false;
  const chain = getTestChain(context, call);
  return chain !== null && (isTestDeclaration(chain, call) || isHook(chain, call));
}

/** True when `callback` is the body of a `test.describe(…)` group. */
export function isDescribeCallback(context: Rule.RuleContext, callback: CallbackNode): boolean {
  const call = getOwningCall(callback);
  if (call === null) return false;
  const chain = getTestChain(context, call);
  return chain !== null && isDescribe(chain, call);
}

/** True for `expect`, `…Expect`, and `expect.soft` as the callee of the call that takes the subject. */
export function isExpectCallee(callee: EsNode): boolean {
  const node = skipTypeWrappers(callee);
  if (node.type === 'Identifier') return EXPECT_NAME.test(node.name);
  if (node.type !== 'MemberExpression' || getPropertyName(node) !== 'soft') return false;
  const object = skipTypeWrappers(node.object);
  return object.type === 'Identifier' && EXPECT_NAME.test(object.name);
}
