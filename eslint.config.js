// @ts-check
// ESLint flat config for the TestDrift repository itself (AGENTS.md §2, §5, §7.4).
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import playwright from 'eslint-plugin-playwright';
import tseslint from 'typescript-eslint';

const DETERMINISM = 'packages/core output must depend only on its input (AGENTS.md §7.4).';
const PURE_CORE = 'packages/core uses no Node or browser APIs and has no runtime dependencies (AGENTS.md §1).';

/** Clock-, locale-, and randomness-dependent globals. */
const DETERMINISM_GLOBALS = ['Date', 'Intl', 'performance', 'crypto'].map((name) => ({ name, message: DETERMINISM }));

/** Node and browser entry points that core source must not touch. */
const PURE_CORE_GLOBALS = [
  ...[
    'globalThis',
    'process',
    'Buffer',
    'require',
    'module',
    'exports',
    '__dirname',
    '__filename',
    'global',
    'window',
    'self',
    'document',
    'navigator',
    'location',
    'localStorage',
    'sessionStorage',
    'indexedDB',
    'fetch',
    'XMLHttpRequest',
    'WebAssembly',
  ].map((name) => ({ name, message: PURE_CORE })),
];

/** Locale-dependent formatting and comparison, and the non-deterministic Math.random. */
const CORE_RESTRICTED_PROPERTIES = [
  { object: 'Math', property: 'random', message: DETERMINISM },
  ...['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString', 'toLocaleUpperCase', 'toLocaleLowerCase', 'localeCompare'].map(
    (property) => ({ property, message: DETERMINISM }),
  ),
];

const CORE_RESTRICTED_SYNTAX = [
  {
    selector: 'ImportDeclaration[source.value=/^(?!\\.{1,2}\\/)/]',
    message: `${PURE_CORE} Import only relative modules.`,
  },
  {
    selector: ':matches(ExportAllDeclaration, ExportNamedDeclaration)[source.value=/^(?!\\.{1,2}\\/)/]',
    message: `${PURE_CORE} Re-export only relative modules.`,
  },
  { selector: 'ImportExpression', message: `${PURE_CORE} Dynamic import() is not allowed.` },
  { selector: 'TSExternalModuleReference', message: `${PURE_CORE} import = require() is not allowed.` },
];

export default defineConfig(
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    'coverage/',
    'test-results/',
    'playwright-report/',
    'blob-report/',
    'bench-results/',
    '.wrangler/',
    // Deliberately bad lint fixtures: excluded from the green lint pass and
    // asserted negatively in tests (AGENTS.md §5).
    'fixtures/ai-bad-cases/',
    'fixtures/specs/',
  ]),
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Repository tooling (scripts and config files) is type-checked with
    // `tsc -p tsconfig.tooling.json` (checkJs), which already reports
    // undefined names, so `no-undef` would only duplicate it without Node globals.
    files: ['**/*.{js,mjs,cjs}'],
    rules: {
      'no-undef': 'off',
    },
  },
  {
    files: ['packages/*/src/**/*.ts', 'packages/*/test/**/*.ts'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Determinism applies to core source and core tests alike.
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...DETERMINISM_GLOBALS],
      'no-restricted-properties': ['error', ...CORE_RESTRICTED_PROPERTIES],
    },
  },
  {
    // The shipped source is additionally free of Node/browser APIs and
    // external imports; tests may use Vitest and node:fs.
    files: ['packages/core/src/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...DETERMINISM_GLOBALS, ...PURE_CORE_GLOBALS],
      'no-restricted-syntax': ['error', ...CORE_RESTRICTED_SYNTAX],
      // Every sort needs an explicit comparator (AGENTS.md §7.4).
      '@typescript-eslint/require-array-sort-compare': ['error', { ignoreStringArrays: false }],
    },
  },
  {
    // Dogfooding until the TestDrift presets exist: the demo specs follow
    // eslint-plugin-playwright's recommended rules, with a required reason for
    // every skip and fixme instead of a ban on skips.
    files: ['examples/demo/tests/**/*.ts'],
    extends: [playwright.configs['flat/recommended']],
    rules: {
      'playwright/no-skipped-test': 'off',
      'playwright/require-annotation-reason': 'error',
    },
  },
);
