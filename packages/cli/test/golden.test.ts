// Golden output of `testdrift check` for every committed report fixture. The
// Markdown must be byte-identical to core's golden files, so the CLI adds
// nothing of its own to the summary; the JSON and GitHub outputs have their
// own golden files (update with `npx vitest run -u` after reviewing the diff).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/index.js';
import { REPO_ROOT, REPORTS_DIR, fakeIo, fixturePath } from './helpers.js';

const CORE_GOLDEN_DIR = path.join(REPO_ROOT, 'packages', 'core', 'test', 'golden');

interface Case {
  readonly name: string;
  readonly args: readonly string[];
  readonly exitCode: number;
}

const fixtures = readdirSync(REPORTS_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length))
  .sort();

const EXIT_CODES: Readonly<Record<string, number>> = {
  'all-skipped': 1,
  'compare-baseline': 0,
  'compare-pr': 0,
  empty: 1,
  flaky: 1,
  healthy: 0,
  slow: 0,
};

const cases: Case[] = [
  ...fixtures.map((name) => ({ name, args: ['--report', fixturePath(name)], exitCode: EXIT_CODES[name] ?? -1 })),
  { name: 'compare-pair', args: ['--report', fixturePath('compare-pr'), '--baseline', fixturePath('compare-baseline')], exitCode: 0 },
];

async function check(args: readonly string[], format: string): Promise<{ exitCode: number; stdout: string }> {
  const fake = fakeIo({ env: {} });
  const exitCode = await runCli(['check', ...args, '--format', format], fake.io);
  return { exitCode, stdout: fake.stdout() };
}

it('covers every report fixture', () => {
  expect(fixtures).toEqual(Object.keys(EXIT_CODES).sort());
});

describe.each(cases)('$name', ({ name, args, exitCode }) => {
  it(`exits with ${String(exitCode)}`, async () => {
    expect((await check(args, 'md')).exitCode).toBe(exitCode);
  });

  it('prints the Markdown of core, byte for byte', async () => {
    expect((await check(args, 'md')).stdout).toBe(readFileSync(path.join(CORE_GOLDEN_DIR, `${name}.md`), 'utf8'));
  });

  it('prints the golden JSON', async () => {
    await expect((await check(args, 'json')).stdout).toMatchFileSnapshot(`./golden/${name}.json`);
  });

  it('prints the golden GitHub annotations', async () => {
    await expect((await check(args, 'github')).stdout).toMatchFileSnapshot(`./golden/${name}.github.txt`);
  });
});
