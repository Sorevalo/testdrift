// testdrift/no-trivial-assertions: assertions and steps that check nothing
// (AGENTS.md §5).
import type { Rule } from 'eslint';
import { getCallback, getPropertyName, shortText, skipTypeWrappers, type EsNode, type EsNodeOf } from '../utils/ast.js';
import { ruleDocsUrl } from '../utils/docs.js';
import { getTestChain, isExpectCallee } from '../utils/playwright.js';

type CallExpression = EsNodeOf<'CallExpression'>;
type Argument = CallExpression['arguments'][number];

const EQUALITY_MATCHERS: ReadonlySet<string> = new Set(['toBe', 'toEqual', 'toStrictEqual']);
const PRESENCE_MATCHERS: ReadonlySet<string> = new Set(['toBeTruthy', 'toBeDefined']);

interface MatcherCall {
  readonly matcher: string;
  readonly negated: boolean;
  /** The value passed to `expect(…)`; a second argument is only a custom message. */
  readonly subject: Argument | undefined;
  readonly expected: readonly Argument[];
}

/**
 * Reads `expect(subject)[.not].matcher(...expected)`, also through
 * `expect.soft(…)`. `null` for any other call, and for `.resolves` / `.rejects`
 * chains, which assert on a promise rather than on the value itself.
 */
function parseMatcherCall(call: CallExpression): MatcherCall | null {
  const callee = skipTypeWrappers(call.callee);
  if (callee.type !== 'MemberExpression') return null;
  const matcher = getPropertyName(callee);
  if (matcher === null) return null;
  let negated = false;
  let object = skipTypeWrappers(callee.object);
  while (object.type === 'MemberExpression') {
    if (getPropertyName(object) !== 'not' || negated) return null;
    negated = true;
    object = skipTypeWrappers(object.object);
  }
  if (object.type !== 'CallExpression' || !isExpectCallee(object.callee)) return null;
  return { matcher, negated, subject: object.arguments[0], expected: call.arguments };
}

/** A literal value: string, number, bigint, boolean, `null`, regex, a static template, `-1`, or `undefined`. */
function isLiteral(argument: Argument | undefined): boolean {
  if (argument === undefined || argument.type === 'SpreadElement') return false;
  const node = skipTypeWrappers(argument);
  switch (node.type) {
    case 'Literal':
      return true;
    case 'TemplateLiteral':
      return node.expressions.length === 0;
    case 'UnaryExpression': {
      const operand = skipTypeWrappers(node.argument);
      return (node.operator === '-' || node.operator === '+') && operand.type === 'Literal' && (typeof operand.value === 'number' || typeof operand.value === 'bigint');
    }
    case 'Identifier':
      return node.name === 'undefined';
    default:
      return false;
  }
}

function isNonNullLiteral(argument: Argument | undefined): boolean {
  if (argument === undefined || argument.type === 'SpreadElement' || !isLiteral(argument)) return false;
  const node = skipTypeWrappers(argument);
  return node.type === 'Literal' ? node.raw !== 'null' : node.type === 'TemplateLiteral' || node.type === 'UnaryExpression';
}

/** `node` without TypeScript wrappers and optional-chain wrappers. */
function unwrapReference(node: EsNode): EsNode {
  let current = skipTypeWrappers(node);
  while (current.type === 'ChainExpression') current = skipTypeWrappers(current.expression);
  return current;
}

/** True when both nodes are the same identifier or the same member chain (`a`, `this.x`, `a['b'][0]` and `a.b[0]`). */
function isSameReference(left: EsNode, right: EsNode): boolean {
  const a = unwrapReference(left);
  const b = unwrapReference(right);
  if (a.type === 'Identifier' && b.type === 'Identifier') return a.name === b.name;
  if (a.type === 'ThisExpression' && b.type === 'ThisExpression') return true;
  if (a.type !== 'MemberExpression' || b.type !== 'MemberExpression') return false;
  if (a.object.type === 'Super' || b.object.type === 'Super') return false;
  return isSameProperty(a, b) && isSameReference(a.object, b.object);
}

function isSameProperty(a: EsNodeOf<'MemberExpression'>, b: EsNodeOf<'MemberExpression'>): boolean {
  if (a.property.type === 'PrivateIdentifier' || b.property.type === 'PrivateIdentifier') {
    return a.property.type === 'PrivateIdentifier' && b.property.type === 'PrivateIdentifier' && a.property.name === b.property.name;
  }
  const staticA = getPropertyName(a);
  const staticB = getPropertyName(b);
  if (staticA !== null || staticB !== null) return staticA === staticB;
  const keyA = skipTypeWrappers(a.property);
  const keyB = skipTypeWrappers(b.property);
  if (keyA.type === 'Literal' && keyB.type === 'Literal') return keyA.raw === keyB.raw;
  return keyA.type === 'Identifier' && keyB.type === 'Identifier' && keyA.name === keyB.name;
}

export const noTrivialAssertions: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow assertions whose outcome is fixed when the test is written, and empty `test.step()` bodies',
      recommended: true,
      url: ruleDocsUrl('no-trivial-assertions'),
    },
    schema: [],
    messages: {
      literalComparison:
        'This assertion compares literals, so its outcome is fixed when the test is written. Assert on a value that the application under test produces.',
      sameOperand:
        'This assertion compares `{{text}}` with itself, so its outcome never depends on the application. Compare the actual value with an independent expected value.',
      literalPresence:
        '`expect({{text}}).{{matcher}}()` checks a literal, so it always passes. Assert on a value that the application under test produces.',
      emptyStep: 'This `test.step()` has an empty body: it reports a passing step that does nothing. Add its actions and assertions, or remove it.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    return {
      CallExpression(node) {
        const chain = getTestChain(context, node);
        if (chain !== null) {
          const callback = getCallback(node);
          const empty = callback?.body.type === 'BlockStatement' && callback.body.body.length === 0;
          if (chain.length === 2 && chain[1] === 'step' && node.arguments.length >= 2 && empty) {
            context.report({ node, messageId: 'emptyStep' });
          }
          return;
        }

        const call = parseMatcherCall(node);
        if (call === null || call.subject === undefined || call.subject.type === 'SpreadElement') return;
        const { matcher, negated, subject, expected } = call;
        if (isLiteral(subject) && expected.length > 0 && expected.every(isLiteral)) {
          context.report({ node, messageId: 'literalComparison' });
          return;
        }
        const [first] = expected;
        if (EQUALITY_MATCHERS.has(matcher) && expected.length === 1 && first !== undefined && first.type !== 'SpreadElement' && isSameReference(subject, first)) {
          context.report({ node, messageId: 'sameOperand', data: { text: shortText(sourceCode, subject) } });
          return;
        }
        const presence = (!negated && PRESENCE_MATCHERS.has(matcher)) || (negated && matcher === 'toBeNull');
        if (presence && expected.length === 0 && isNonNullLiteral(subject)) {
          context.report({
            node,
            messageId: 'literalPresence',
            data: { text: shortText(sourceCode, subject), matcher: negated ? `not.${matcher}` : matcher },
          });
        }
      },
    };
  },
};
