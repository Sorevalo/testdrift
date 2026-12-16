// The preset contract from AGENTS.md §5: what each preset adds, that no
// preset re-lists an eslint-plugin-playwright `flat/recommended` rule, that no
// preset sets `files` or a parser, and that the plugin imports nothing at
// runtime besides eslint-plugin-playwright and the TestDrift core.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANNOTATION_REASON_PATTERN } from '@sorevalo/testdrift-core';
import { Linter } from 'eslint';
import playwright from 'eslint-plugin-playwright';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import testdrift, { configs, rules } from '../src/index.js';

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(PACKAGE_DIR, '..', '..');
const playwrightRecommended = playwright.configs['flat/recommended'];
const inheritedRules = playwrightRecommended.rules ?? {};

const TESTDRIFT_RULE_IDS = ['testdrift/no-sleep-bypass', 'testdrift/no-module-state', 'testdrift/serial-needs-reason', 'testdrift/no-trivial-assertions'];
const STRICT_ADDITIONS = [
  'playwright/no-raw-locators',
  'playwright/no-nth-methods',
  'playwright/no-magic-timeouts',
  'playwright/no-action-timeout',
  'playwright/no-export',
  'playwright/no-commented-out-tests',
  'playwright/prefer-ending-with-an-expect',
  'playwright/require-tags',
];

function rulesOf(config: Linter.Config): Record<string, unknown> {
  return { ...config.rules };
}

/** Rules a preset adds or changes compared with `base`. */
function difference(config: Linter.Config, base: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const own = rulesOf(config);
  return Object.fromEntries(Object.entries(own).filter(([id, value]) => JSON.stringify(base[id]) !== JSON.stringify(value)));
}

function sorted(values: Iterable<string>): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

describe('presets', () => {
  it('are single flat-config objects without files, ignores, or a parser', () => {
    for (const [name, config] of Object.entries(configs)) {
      expect(config.name).toBe(`testdrift/${name}`);
      expect(config).not.toHaveProperty('files');
      expect(config).not.toHaveProperty('ignores');
      expect(config.languageOptions ?? {}).not.toHaveProperty('parser');
    }
  });

  it('recommended: flat/recommended, a reason pattern for skip and fixme, no-skipped-test off, and the four TestDrift rules', () => {
    expect(difference(configs.recommended, inheritedRules)).toEqual({
      'playwright/no-skipped-test': 'off',
      'playwright/require-annotation-reason': ['error', { pattern: ANNOTATION_REASON_PATTERN.source }],
      ...Object.fromEntries(TESTDRIFT_RULE_IDS.map((id) => [id, 'error'])),
    });
    // Every flat/recommended rule is kept; only no-skipped-test is changed.
    for (const id of Object.keys(inheritedRules)) expect(rulesOf(configs.recommended)).toHaveProperty([id]);
    expect(configs.recommended.languageOptions).toEqual(playwrightRecommended.languageOptions);
  });

  it('strict: recommended plus eight eslint-plugin-playwright rules that flat/recommended does not enable', () => {
    const added = difference(configs.strict, rulesOf(configs.recommended));
    expect(sorted(Object.keys(added))).toEqual(sorted(STRICT_ADDITIONS));
    for (const id of STRICT_ADDITIONS) {
      expect(inheritedRules).not.toHaveProperty([id]);
      expect(added[id]).toBe('error');
    }
  });

  it('typed: strict plus @typescript-eslint/no-floating-promises, without registering typescript-eslint', () => {
    expect(difference(configs.typed, rulesOf(configs.strict))).toEqual({ '@typescript-eslint/no-floating-promises': 'error' });
    expect(Object.keys(configs.typed.plugins ?? {})).toEqual(['playwright', 'testdrift']);
  });

  it('register the default export as `testdrift` and eslint-plugin-playwright as `playwright`', () => {
    for (const config of Object.values(configs)) {
      expect(config.plugins?.['testdrift']).toBe(testdrift);
      expect(config.plugins?.['playwright']).toBe(playwrightRecommended.plugins?.['playwright']);
    }
    expect(testdrift.configs).toBe(configs);
    expect(testdrift.rules).toBe(rules);
  });

  it('pass the reason pattern so that eslint-plugin-playwright compiles it to the core pattern', () => {
    // eslint-plugin-playwright compiles the option with `new RegExp(pattern, 'u')`.
    const compiled = new RegExp(ANNOTATION_REASON_PATTERN.source, 'u');
    for (const reason of ['QA-12 flaky upload', 'see #42', 'https://example.org/issue/1', 'flaky', 'qa-12', '#', 'ftp://x']) {
      expect(compiled.test(reason)).toBe(ANNOTATION_REASON_PATTERN.test(reason));
    }
  });

  it('configure only rules that exist, with options their schemas accept', () => {
    const linter = new Linter({ configType: 'flat' });
    for (const config of [configs.recommended, configs.strict]) {
      const messages = linter.verify("import { test } from '@playwright/test';\n", [{ ...config, files: ['**/*.js'] }], 'example.spec.js');
      expect(messages).toEqual([]);
    }
    // configs.typed needs parserOptions.projectService from the consumer; without
    // it, only the type-aware rule fails to load (it is linted with type
    // information in fixtures.test.ts).
    expect(() =>
      linter.verify("import { test } from '@playwright/test';\n", [tseslint.configs.base, { ...configs.typed, files: ['**/*.ts'] }], 'example.spec.ts'),
    ).toThrow(/no-floating-promises[\s\S]*requires type information/u);
  });
});

describe('plugin metadata and documentation', () => {
  it('names the package and its version in meta', () => {
    const manifest = JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8')) as { name: unknown; version: unknown };
    expect(testdrift.meta).toEqual({ name: manifest.name, version: manifest.version, namespace: 'testdrift' });
  });

  it('exports exactly four rules, each documented in docs/rules and in docs/RULES.md', () => {
    const rulesTable = readFileSync(path.join(REPO_ROOT, 'docs', 'RULES.md'), 'utf8');
    expect(sorted(Object.keys(rules))).toEqual(sorted(TESTDRIFT_RULE_IDS.map((id) => id.slice('testdrift/'.length))));
    for (const [name, rule] of Object.entries(rules)) {
      expect(rule.meta?.docs?.url).toBe(`https://github.com/Sorevalo/testdrift/blob/main/docs/rules/${name}.md`);
      expect(rule.meta?.docs?.description).toBeTruthy();
      expect(rule.meta?.schema).toBeDefined();
      const page = readFileSync(path.join(REPO_ROOT, 'docs', 'rules', `${name}.md`), 'utf8');
      expect(page.startsWith(`# \`testdrift/${name}\``)).toBe(true);
      expect(rulesTable).toContain(`| [\`testdrift/${name}\`](rules/${name}.md) |`);
    }
  });

  it('lists every rule that a preset configures in docs/RULES.md', () => {
    const rulesTable = readFileSync(path.join(REPO_ROOT, 'docs', 'RULES.md'), 'utf8');
    for (const id of Object.keys(configs.typed.rules ?? {})) expect(rulesTable).toContain(`| \`${id}\``);
  });
});

describe('runtime imports', () => {
  /** Every `import`/`export … from` specifier in the plugin source. */
  function importSpecifiers(dir: string): { file: string; specifier: string; typeOnly: boolean }[] {
    return readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .flatMap((entry) => {
        const file = path.join(entry.parentPath, entry.name);
        const text = readFileSync(file, 'utf8');
        return [...text.matchAll(/^(import|export)( type)?\b[^;]*? from '([^']+)';$/gmu)].map((match) => ({
          file: path.relative(PACKAGE_DIR, file),
          specifier: match[3] ?? '',
          typeOnly: match[2] !== undefined,
        }));
      });
  }

  it('are limited to eslint-plugin-playwright, the core, and type-only imports from eslint', () => {
    const imports = importSpecifiers(path.join(PACKAGE_DIR, 'src'));
    expect(imports.length).toBeGreaterThan(0);
    for (const { file, specifier, typeOnly } of imports) {
      if (specifier.startsWith('./') || specifier.startsWith('../')) continue;
      const allowed = specifier === 'eslint-plugin-playwright' || specifier === '@sorevalo/testdrift-core' || (specifier === 'eslint' && typeOnly);
      expect(allowed, `${file} imports ${specifier}`).toBe(true);
    }
  });
});
