// testdrift/serial-needs-reason: serial mode only with a written reason
// (AGENTS.md §5).
import { ANNOTATION_REASON_PATTERN } from '@sorevalo/testdrift-core';
import type { Rule, SourceCode } from 'eslint';
import {
  commentText,
  getCallback,
  getKeyName,
  getParent,
  getStaticString,
  isDirectiveComment,
  skipTypeWrappers,
  type CallbackNode,
  type Comment,
  type EsNode,
  type EsNodeOf,
} from '../utils/ast.js';
import { ruleDocsUrl } from '../utils/docs.js';
import { getTestChain, isDescribe } from '../utils/playwright.js';

/** Minimum non-whitespace characters of a comment that explains serial mode. */
export const MIN_REASON_CHARS = 10;
const REASON_HINT = `at least ${String(MIN_REASON_CHARS)} characters, a ticket key, an issue reference, or a URL`;

/** True when the comments, read together, explain something (AGENTS.md §5). */
function isReason(comments: readonly Comment[]): boolean {
  const text = comments
    .filter((comment) => !isDirectiveComment(comment))
    .map(commentText)
    .join('\n');
  return text.replace(/\s/gu, '').length >= MIN_REASON_CHARS || ANNOTATION_REASON_PATTERN.test(text);
}

/** True when nothing but whitespace precedes `comment` on its first line. */
function startsOwnLine(sourceCode: SourceCode, comment: Comment): boolean {
  const before = sourceCode.getTokenBefore(comment, { includeComments: true });
  const commentLine = comment.loc?.start.line;
  const beforeLine = before?.loc?.end.line;
  return beforeLine === undefined || (commentLine !== undefined && beforeLine < commentLine);
}

/**
 * The comments directly above `node`: the contiguous run of comments, each on
 * its own line, that ends on the line above `node` (or on its first line).
 */
function commentsDirectlyAbove(sourceCode: SourceCode, node: EsNode): Comment[] {
  const parent = getParent(node);
  const anchor = parent?.type === 'ExpressionStatement' ? parent : node;
  const anchorLine = anchor.loc?.start.line;
  if (anchorLine === undefined) return [];
  const before = sourceCode.getCommentsBefore(anchor);
  const block: Comment[] = [];
  let nextLine = anchorLine;
  for (let index = before.length - 1; index >= 0; index--) {
    const comment = before[index];
    const location = comment?.loc;
    if (comment === undefined || location === undefined || location === null) break;
    if (location.end.line < nextLine - 1 || !startsOwnLine(sourceCode, comment)) break;
    block.unshift(comment);
    nextLine = location.start.line;
  }
  return block;
}

/** The comments between the opening brace of `callback` and its first statement. */
function commentsAtBodyStart(sourceCode: SourceCode, callback: CallbackNode): Comment[] {
  if (callback.body.type !== 'BlockStatement') return [];
  const openingBrace = sourceCode.getFirstToken(callback.body);
  return openingBrace === null ? [] : sourceCode.getCommentsAfter(openingBrace);
}

/** True for `{ mode: 'serial' }` as the first argument of `test.describe.configure(…)`. */
function configuresSerialMode(call: EsNodeOf<'CallExpression'>): boolean {
  const [options] = call.arguments;
  if (options === undefined || options.type === 'SpreadElement') return false;
  const object = skipTypeWrappers(options);
  if (object.type !== 'ObjectExpression') return false;
  return object.properties.some(
    (property) => property.type === 'Property' && getKeyName(property) === 'mode' && getStaticString(property.value) === 'serial',
  );
}

export const serialNeedsReason: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Require a comment that explains why a group of tests runs in serial mode',
      recommended: true,
      url: ruleDocsUrl('serial-needs-reason'),
    },
    schema: [],
    messages: {
      serialDescribe: `\`{{call}}\` makes the tests in this group depend on each other: after a failure the rest are skipped, and a retry restarts the whole group. Explain why in a comment directly above the call or as the first line inside its callback (${REASON_HINT}).`,
      serialConfigure: `\`test.describe.configure({ mode: 'serial' })\` makes the tests in this group depend on each other: after a failure the rest are skipped, and a retry restarts the whole group. Explain why in a comment directly above the call (${REASON_HINT}).`,
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    return {
      CallExpression(node) {
        const chain = getTestChain(context, node);
        if (chain === null || chain[1] !== 'describe') return;
        if (chain.includes('serial') && isDescribe(chain, node)) {
          const callback = getCallback(node);
          const explained =
            isReason(commentsDirectlyAbove(sourceCode, node)) || (callback !== null && isReason(commentsAtBodyStart(sourceCode, callback)));
          if (!explained) context.report({ node: node.callee, messageId: 'serialDescribe', data: { call: `${chain.join('.')}()` } });
          return;
        }
        if (chain.length === 3 && chain[2] === 'configure' && configuresSerialMode(node)) {
          if (!isReason(commentsDirectlyAbove(sourceCode, node))) context.report({ node: node.callee, messageId: 'serialConfigure' });
        }
      },
    };
  },
};
