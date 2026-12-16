// Public API of @sorevalo/eslint-plugin-testdrift: three flat-config presets
// over eslint-plugin-playwright plus the four TestDrift rules (AGENTS.md §5).
import { ANNOTATION_REASON_PATTERN } from '@sorevalo/testdrift-core';
import type { ESLint, Linter } from 'eslint';
import playwright from 'eslint-plugin-playwright';
import { rules, type TestDriftRuleName } from './rules/index.js';
import { VERSION } from './version.js';

export { rules, type TestDriftRuleName } from './rules/index.js';

/** The three presets. Each is one flat-config object without `files` and without a parser. */
export type TestDriftConfigs = {
  /** eslint-plugin-playwright `flat/recommended`, reasons for skip/fixme, and the four TestDrift rules. */
  readonly recommended: Linter.Config;
  /** `recommended` plus stricter eslint-plugin-playwright rules. */
  readonly strict: Linter.Config;
  /** `strict` plus `@typescript-eslint/no-floating-promises`; the consumer registers typescript-eslint. */
  readonly typed: Linter.Config;
};

export type TestDriftPlugin = ESLint.Plugin & {
  readonly meta: { readonly name: string; readonly version: string; readonly namespace: string };
  readonly rules: Readonly<Record<TestDriftRuleName, NonNullable<ESLint.Plugin['rules']>[string]>>;
  readonly configs: TestDriftConfigs;
};

/** eslint-plugin-playwright rules that `strict` adds on top of `recommended` (AGENTS.md §5). */
const STRICT_PLAYWRIGHT_RULES = [
  'no-raw-locators',
  'no-nth-methods',
  'no-magic-timeouts',
  'no-action-timeout',
  'no-export',
  'no-commented-out-tests',
  'prefer-ending-with-an-expect',
  'require-tags',
] as const;

/** eslint-plugin-playwright rules that `recommended` configures itself. */
const CONFIGURED_PLAYWRIGHT_RULES = ['no-skipped-test', 'require-annotation-reason'] as const;

/**
 * Reads eslint-plugin-playwright's `flat/recommended` and checks that every
 * rule the presets configure exists, so an incompatible version fails with a
 * clear message instead of an "unknown rule" error in the consumer's config.
 */
function loadPlaywrightRecommended(): Linter.Config & { rules: NonNullable<Linter.Config['rules']> } {
  const recommended = playwright.configs['flat/recommended'];
  const missing = [...CONFIGURED_PLAYWRIGHT_RULES, ...STRICT_PLAYWRIGHT_RULES].filter((name) => !(name in playwright.rules));
  if (recommended.rules === undefined || recommended.plugins?.['playwright'] === undefined || missing.length > 0) {
    throw new Error(
      `@sorevalo/eslint-plugin-testdrift needs eslint-plugin-playwright ^2.12.2 with a "flat/recommended" config${
        missing.length > 0 ? ` and the rules ${missing.join(', ')}` : ''
      }.`,
    );
  }
  return { ...recommended, rules: recommended.rules };
}

const playwrightRecommended = loadPlaywrightRecommended();

const plugin = {
  meta: { name: '@sorevalo/eslint-plugin-testdrift', version: VERSION, namespace: 'testdrift' },
  rules,
};

const testdriftRules: Linter.RulesRecord = Object.fromEntries(Object.keys(rules).map((name) => [`testdrift/${name}`, 'error']));

const recommended: Linter.Config = {
  name: 'testdrift/recommended',
  plugins: { ...playwrightRecommended.plugins, testdrift: plugin },
  ...(playwrightRecommended.languageOptions === undefined ? {} : { languageOptions: playwrightRecommended.languageOptions }),
  rules: {
    ...playwrightRecommended.rules,
    // Skips are allowed when they carry a ticket, issue, or URL as the reason.
    'playwright/no-skipped-test': 'off',
    'playwright/require-annotation-reason': ['error', { pattern: ANNOTATION_REASON_PATTERN.source }],
    ...testdriftRules,
  },
};

const strict: Linter.Config = {
  ...recommended,
  name: 'testdrift/strict',
  rules: {
    ...recommended.rules,
    ...Object.fromEntries(STRICT_PLAYWRIGHT_RULES.map((name) => [`playwright/${name}`, 'error'])),
  },
};

const typed: Linter.Config = {
  ...strict,
  name: 'testdrift/typed',
  rules: {
    ...strict.rules,
    // Needs type information: the consumer registers the @typescript-eslint
    // plugin, the parser, and parserOptions.projectService before this preset.
    '@typescript-eslint/no-floating-promises': 'error',
  },
};

/** The `recommended`, `strict`, and `typed` presets. */
export const configs: TestDriftConfigs = { recommended, strict, typed };

/** The plugin object; the presets register this same object as `testdrift`. */
const testdrift: TestDriftPlugin = Object.assign(plugin, { configs });

export default testdrift;
