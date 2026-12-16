// Runs every rule case twice: with ESLint's default parser (espree, through
// ESLint's own RuleTester) and with @typescript-eslint/parser (through
// @typescript-eslint/rule-tester). The four rules are syntactic and must
// behave the same on both ASTs (AGENTS.md §5).
import { RuleTester as TypeScriptRuleTester } from '@typescript-eslint/rule-tester';
import type { RuleModule } from '@typescript-eslint/utils/ts-eslint';
import { RuleTester as EslintRuleTester, type Rule } from 'eslint';
import { afterAll, describe, it } from 'vitest';

TypeScriptRuleTester.afterAll = afterAll;
TypeScriptRuleTester.describe = describe;
TypeScriptRuleTester.it = it;
TypeScriptRuleTester.itOnly = it.only;
EslintRuleTester.describe = describe;
EslintRuleTester.it = it;
EslintRuleTester.itOnly = it.only;

export interface ExpectedError {
  readonly messageId: string;
  readonly line?: number;
  readonly column?: number;
  readonly data?: Readonly<Record<string, string>>;
}

export interface ValidCase {
  readonly code: string;
  readonly name?: string;
  readonly options?: readonly unknown[];
  readonly settings?: Readonly<Record<string, unknown>>;
  /** Code with TypeScript syntax runs only with @typescript-eslint/parser. */
  readonly typescriptOnly?: boolean;
}

export interface InvalidCase extends ValidCase {
  readonly errors: readonly ExpectedError[];
}

export interface RuleCases {
  readonly valid: readonly ValidCase[];
  readonly invalid: readonly InvalidCase[];
}

function toValid({ code, name, options, settings }: ValidCase): { code: string; name?: string; options?: unknown[]; settings?: Record<string, unknown> } {
  return {
    code,
    ...(name === undefined ? {} : { name }),
    ...(options === undefined ? {} : { options: [...options] }),
    ...(settings === undefined ? {} : { settings: { ...settings } }),
  };
}

function toInvalid(test: InvalidCase): ReturnType<typeof toValid> & { errors: ExpectedError[] } {
  return { ...toValid(test), errors: test.errors.map((error) => ({ ...error })) };
}

/**
 * The same rule object, typed for @typescript-eslint/rule-tester. The rules are
 * written against ESLint's own types; both describe the same runtime shape.
 */
function asTypeScriptRule(rule: Rule.RuleModule): RuleModule<string, unknown[]> {
  return rule as unknown as RuleModule<string, unknown[]>;
}

export function runRuleTests(name: string, rule: Rule.RuleModule, cases: RuleCases): void {
  describe(`${name} (default parser)`, () => {
    new EslintRuleTester({ languageOptions: { ecmaVersion: 'latest', sourceType: 'module' } }).run(name, rule, {
      valid: cases.valid.filter((test) => test.typescriptOnly !== true).map(toValid),
      invalid: cases.invalid.filter((test) => test.typescriptOnly !== true).map(toInvalid),
    });
  });
  describe(`${name} (@typescript-eslint/parser)`, () => {
    new TypeScriptRuleTester().run(name, asTypeScriptRule(rule), {
      valid: cases.valid.map(toValid),
      invalid: cases.invalid.map(toInvalid),
    });
  });
}
