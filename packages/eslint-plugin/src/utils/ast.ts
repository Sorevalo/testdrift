// Small AST helpers shared by the TestDrift rules. Every helper works on the
// ESTree produced by ESLint's default parser and by @typescript-eslint/parser.
import type { AST, Scope, SourceCode } from 'eslint';

/**
 * Any ESTree node, taken from ESLint's own typings so that the plugin only
 * type-imports from its `eslint` peer dependency.
 */
export type EsNode = Parameters<Scope.ScopeManager['acquire']>[0];
/** The ESTree node with the given `type`. */
export type EsNodeOf<T extends EsNode['type']> = Extract<EsNode, { type: T }>;
/** A function expression that can be passed as a callback. */
export type CallbackNode = EsNodeOf<'ArrowFunctionExpression' | 'FunctionExpression'>;
export type Comment = AST.Program['comments'][number];

/**
 * Wrappers that @typescript-eslint/parser puts around an expression without
 * changing its value: `x as T`, `x satisfies T`, `x!`, `<T>x`, `f<T>`.
 */
const TYPE_WRAPPERS: ReadonlySet<string> = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
]);

function isEsNode(value: unknown): value is EsNode {
  return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'type') === 'string';
}

/** The parent ESLint assigned to `node` before the rules run, or `null` at the root. */
export function getParent(node: EsNode): EsNode | null {
  const parent: unknown = Reflect.get(node, 'parent');
  return isEsNode(parent) ? parent : null;
}

/** `node` without the TypeScript-only wrappers around it. */
export function skipTypeWrappers(node: EsNode): EsNode {
  let current = node;
  while (TYPE_WRAPPERS.has(current.type)) {
    const inner: unknown = Reflect.get(current, 'expression');
    if (!isEsNode(inner)) break;
    current = inner;
  }
  return current;
}

/**
 * The first ancestor of `node` that is not a TypeScript wrapper or an optional
 * chain wrapper, together with the child of that ancestor on the path from
 * `node` (`node` itself, or the outermost wrapper around it).
 */
export function getLogicalParent(node: EsNode): { parent: EsNode | null; child: EsNode } {
  let child = node;
  let parent = getParent(child);
  while (parent !== null && (TYPE_WRAPPERS.has(parent.type) || parent.type === 'ChainExpression')) {
    child = parent;
    parent = getParent(parent);
  }
  return { parent, child };
}

/** The static name of a member's property: `a.b`, `a['b']`, or `` a[`b`] ``; otherwise `null`. */
export function getPropertyName(member: EsNodeOf<'MemberExpression'>): string | null {
  const property = member.property;
  if (!member.computed) return property.type === 'Identifier' ? property.name : null;
  if (property.type === 'Literal') return typeof property.value === 'string' ? property.value : null;
  if (property.type === 'TemplateLiteral' && property.expressions.length === 0) {
    return property.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

/** The static key of an object property (`mode: …`, `'mode': …`); otherwise `null`. */
export function getKeyName(property: EsNodeOf<'Property'>): string | null {
  const key = property.key;
  if (!property.computed && key.type === 'Identifier') return key.name;
  if (key.type === 'Literal') return typeof key.value === 'string' ? key.value : null;
  return null;
}

/** The value of a string literal or of a template literal without expressions; otherwise `null`. */
export function getStaticString(node: EsNode): string | null {
  const value = skipTypeWrappers(node);
  if (value.type === 'Literal') return typeof value.value === 'string' ? value.value : null;
  if (value.type === 'TemplateLiteral' && value.expressions.length === 0) return value.quasis[0]?.value.cooked ?? null;
  return null;
}

export function isCallback(node: EsNode | undefined): node is CallbackNode {
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
}

/** The last argument of a call when it is a function expression (a test, hook, or describe callback). */
export function getCallback(call: EsNodeOf<'CallExpression'>): CallbackNode | null {
  const last = call.arguments.at(-1);
  return isCallback(last) ? last : null;
}

/** The variable that `name` resolves to from `scope`, or `null` for an undeclared global. */
export function findVariable(scope: Scope.Scope, name: string): Scope.Variable | null {
  for (let current: Scope.Scope | null = scope; current !== null; current = current.upper) {
    const variable = current.set.get(name);
    if (variable !== undefined) return variable;
  }
  return null;
}

/**
 * True when `identifier` refers to a global (built-in or configured through
 * `languageOptions.globals`) rather than to a binding declared in the file.
 */
export function isGlobalReference(sourceCode: SourceCode, identifier: EsNodeOf<'Identifier'>): boolean {
  const variable = findVariable(sourceCode.getScope(identifier), identifier.name);
  return variable === null || variable.defs.length === 0;
}

/**
 * Directive comments (`eslint-disable …`, `global …`, `@ts-expect-error`) are
 * instructions to tools, not explanations.
 */
const DIRECTIVE_COMMENT = /^\s*(?:eslint(?:-env|-enable|-disable(?:-next-line|-line)?)?|exported|globals?|@ts-[a-z-]+)(?:\s|$)/u;

export function isDirectiveComment(comment: Comment): boolean {
  return DIRECTIVE_COMMENT.test(comment.value);
}

/** The text of a comment without `//`, `/*`, and the leading `*` of block-comment lines. */
export function commentText(comment: Comment): string {
  return comment.type === 'Block' ? comment.value.replace(/^[ \t]*\*+/gmu, '') : comment.value;
}

/** Shortened source text of a node for a message. */
export function shortText(sourceCode: SourceCode, node: EsNode, maxLength = 40): string {
  const text = sourceCode.getText(node).replace(/\s+/gu, ' ');
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}
