// Lints fixtures/ai-bad-cases with the shipped presets. Bad fixtures must
// produce exactly the findings their `// lint-error:` markers name; good
// fixtures must produce none. The repository's own lint excludes the
// directory, which is asserted here as well (AGENTS.md §5).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { configs, rules } from '../src/index.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FIXTURE_DIR = 'fixtures/ai-bad-cases';
const TYPED_FIXTURE = 'typed.bad.spec.ts';
const MARKER = /\/\/ lint-error: (.+)$/u;
/** Type-aware linting starts a TypeScript project service; give it time on slow runners. */
const TYPED_TIMEOUT_MS = 60_000;

const fixtureFiles = readdirSync(path.join(REPO_ROOT, FIXTURE_DIR))
  .filter((name) => name.endsWith('.spec.ts'))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function readFixture(name: string): string {
  return readFileSync(path.join(REPO_ROOT, FIXTURE_DIR, name), 'utf8');
}

/** `<line> <rule id>` for every rule named by a `// lint-error:` marker, sorted. */
function expectedFindings(text: string): string[] {
  return text
    .split('\n')
    .flatMap((line, index) => {
      const ruleIds = MARKER.exec(line)?.[1];
      return ruleIds === undefined ? [] : ruleIds.split(',').map((ruleId) => `${String(index + 1)} ${ruleId.trim()}`);
    })
    .sort();
}

async function lint(eslint: ESLint, name: string): Promise<string[]> {
  const [result] = await eslint.lintFiles([path.join(FIXTURE_DIR, name)]);
  if (result === undefined) throw new Error(`ESLint returned no result for ${name}`);
  const fatal = result.messages.filter((message) => message.fatal === true);
  expect(fatal.map((message) => message.message)).toEqual([]);
  return result.messages.map((message) => `${String(message.line)} ${String(message.ruleId)}`).sort();
}

/** configs.strict with the TypeScript parser, as the package README shows. */
const strictLinter = new ESLint({
  cwd: REPO_ROOT,
  overrideConfigFile: true,
  overrideConfig: [
    { ...configs.strict, files: ['**/*.ts'], languageOptions: { ...configs.strict.languageOptions, parser: tseslint.parser } },
  ],
});

/** configs.typed after tseslint.configs.base, with a project service, as the package README shows. */
const typedLinter = new ESLint({
  cwd: REPO_ROOT,
  overrideConfigFile: true,
  overrideConfig: [
    tseslint.configs.base,
    {
      ...configs.typed,
      files: ['**/*.ts'],
      languageOptions: {
        ...configs.typed.languageOptions,
        parserOptions: {
          projectService: { allowDefaultProject: [`${FIXTURE_DIR}/*.ts`] },
          tsconfigRootDir: REPO_ROOT,
        },
      },
    },
  ],
});

describe(FIXTURE_DIR, () => {
  it('has a bad and a good fixture for every TestDrift rule', () => {
    for (const rule of Object.keys(rules)) {
      expect(fixtureFiles).toContain(`${rule}.bad.spec.ts`);
      expect(fixtureFiles).toContain(`${rule}.good.spec.ts`);
    }
  });

  it('is excluded from the repository lint', async () => {
    const repositoryLinter = new ESLint({ cwd: REPO_ROOT });
    for (const name of fixtureFiles) {
      expect(await repositoryLinter.isPathIgnored(path.join(FIXTURE_DIR, name))).toBe(true);
    }
  });

  for (const name of fixtureFiles.filter((file) => file !== TYPED_FIXTURE)) {
    const expected = expectedFindings(readFixture(name));
    if (name.includes('.bad.')) {
      it(`${name}: configs.strict reports exactly the marked lines`, async () => {
        expect(expected.length).toBeGreaterThan(0);
        expect(await lint(strictLinter, name)).toEqual(expected);
      });
    } else {
      it(`${name}: configs.strict reports nothing`, async () => {
        expect(expected).toEqual([]);
        expect(await lint(strictLinter, name)).toEqual([]);
      });
    }
  }

  it(
    `${TYPED_FIXTURE}: configs.typed reports the floating promise, and the good fixtures stay clean`,
    async () => {
      expect(await lint(typedLinter, TYPED_FIXTURE)).toEqual(expectedFindings(readFixture(TYPED_FIXTURE)));
      for (const name of fixtureFiles.filter((file) => file.includes('.good.'))) {
        expect(await lint(typedLinter, name)).toEqual([]);
      }
    },
    TYPED_TIMEOUT_MS,
  );
});
