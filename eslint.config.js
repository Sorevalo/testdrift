// @ts-check
// ESLint flat config for the TestDrift repository itself (AGENTS.md §2, §5, §7.4).
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

// Dogfooding (AGENTS.md §4, §9): the demo specs are linted with the shipped
// presets, loaded from the built plugin, so lint runs after a build (in CI the
// typecheck step builds).
const testdrift = await import('@sorevalo/eslint-plugin-testdrift').catch((/** @type {unknown} */ error) => {
  throw new Error('eslint.config.js lints the demo with the built TestDrift plugin; run "npm run build" first.', { cause: error });
});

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

const DOM_SAFETY = 'apps/web builds the DOM with createElement/textContent, keeps styles in CSS, and makes no network requests (AGENTS.md §8).';

/** Globals the web app must never use: code evaluation, network, storage, and blocking dialogs. */
const WEB_RESTRICTED_GLOBALS = [
  'eval',
  'Function',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'alert',
  'confirm',
  'prompt',
].map((name) => ({ name, message: DOM_SAFETY }));

/** The same APIs reached as properties (window.fetch, document.write, el.innerHTML, el.style, ...). */
const WEB_RESTRICTED_PROPERTIES = [
  ...['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'style', 'cssText', 'srcdoc'].map((property) => ({ property, message: DOM_SAFETY })),
  ...['write', 'writeln', 'cookie'].map((property) => ({ object: 'document', property, message: DOM_SAFETY })),
  ...['window', 'self', 'globalThis'].flatMap((object) =>
    ['eval', 'Function', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'localStorage', 'sessionStorage', 'indexedDB', 'alert'].map(
      (property) => ({ object, property, message: DOM_SAFETY }),
    ),
  ),
  { object: 'navigator', property: 'sendBeacon', message: DOM_SAFETY },
];

const WEB_RESTRICTED_SYNTAX = [
  {
    selector: 'MemberExpression[computed=true][property.value=/^(innerHTML|outerHTML|insertAdjacentHTML|style|cssText|srcdoc)$/]',
    message: DOM_SAFETY,
  },
  {
    selector: 'CallExpression[callee.property.name=/^setAttribute(NS)?$/] > Literal.arguments[value=/^style$/i]',
    message: DOM_SAFETY,
  },
  { selector: 'ImportExpression', message: `${DOM_SAFETY} Bundle modules statically.` },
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
    // The built report viewer (apps/report-viewer).
    'packages/cli/viewer/',
    '**/testdrift-report/',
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
    // The web app and its tests: typed linting like the packages. Each of
    // src, src/worker, test and e2e has its own tsconfig (DOM vs. WebWorker libs).
    files: ['apps/web/src/**/*.ts', 'apps/web/test/**/*.ts', 'apps/web/e2e/**/*.ts', 'apps/report-viewer/src/**/*.ts', 'apps/report-viewer/test/**/*.ts'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // DOM safety, enforced at source level (AGENTS.md §8). A report is untrusted
    // input, in the web app and in the generated page alike.
    files: ['apps/web/src/**/*.ts', 'apps/report-viewer/src/**/*.ts'],
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'off',
      '@typescript-eslint/no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-globals': ['error', ...WEB_RESTRICTED_GLOBALS],
      'no-restricted-properties': ['error', ...WEB_RESTRICTED_PROPERTIES],
      'no-restricted-syntax': ['error', ...WEB_RESTRICTED_SYNTAX],
    },
  },
  {
    // The main thread imports core types only; core runs in the Worker (AGENTS.md §1, §8).
    files: ['apps/web/src/**/*.ts'],
    ignores: ['apps/web/src/worker/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@sorevalo/testdrift-core',
              allowTypeImports: true,
              message: 'The main thread imports core types only; run core code in the Worker (apps/web/src/worker).',
            },
          ],
          patterns: [
            {
              group: ['**/worker/*'],
              allowTypeImports: true,
              message: 'Worker modules bundle core; the main thread talks to the Worker through src/protocol.ts.',
            },
          ],
        },
      ],
    },
  },
  {
    // The demo specs and the web app's e2e specs follow the strict preset:
    // eslint-plugin-playwright's recommended and strict rules plus the four
    // TestDrift rules (AGENTS.md §9).
    ...testdrift.default.configs.strict,
    files: ['examples/demo/tests/**/*.ts', 'apps/web/e2e/**/*.ts'],
  },
);
