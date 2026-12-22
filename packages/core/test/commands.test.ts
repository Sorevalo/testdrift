// Copy-paste commands built from untrusted names.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { rerunCommand, shellQuote } from '../src/index.js';

describe('shellQuote', () => {
  it('leaves plain words alone and quotes the rest', () => {
    expect(shellQuote('tests/cart.spec.ts:12')).toBe('tests/cart.spec.ts:12');
    expect(shellQuote('Mobile Chrome')).toBe("'Mobile Chrome'");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(shellQuote('--output=/tmp')).toBe("'--output=/tmp'");
    expect(shellQuote('')).toBe("''");
  });

  // The shell itself decides whether a quoted name can run a command.
  it.skipIf(process.platform === 'win32').each(['$(touch pwned)', '`id`', "'; echo pwned; '", 'a && b', 'a\nb', '"$HOME"', '\\', '*', 'x > y'])('passes %j through a real shell as one literal argument', (word) => {
    const result = spawnSync('/bin/sh', ['-c', `printf %s ${shellQuote(word)}`], { encoding: 'utf8' });
    expect(result.stdout).toBe(word.replaceAll('\n', ' '));
    expect(result.stderr).toBe('');
  });
});

describe('rerunCommand', () => {
  const target = (file: string, line: number | null, project = 'chromium') => ({ file, line, project });

  it('names each place and project once', () => {
    expect(rerunCommand([target('cart.spec.ts', 12), target('cart.spec.ts', 12, 'firefox'), target('a/pay.spec.ts', 3)])).toBe(
      'npx playwright test cart.spec.ts:12 a/pay.spec.ts:3 --project=chromium --project=firefox',
    );
    expect(rerunCommand([target('cart.spec.ts', null, '')])).toBe('npx playwright test cart.spec.ts');
  });

  it('escapes what Playwright would read as a regular expression', () => {
    expect(rerunCommand([target('app/[id]/page.spec.ts', 4, 'Mobile Safari')])).toBe(`npx playwright test 'app/\\[id\\]/page.spec.ts:4' --project='Mobile Safari'`);
  });

  it('stays short for many tests', () => {
    const inOneFile = Array.from({ length: 30 }, (_, index) => target('big.spec.ts', index + 1));
    expect(rerunCommand(inOneFile)).toBe('npx playwright test big.spec.ts --project=chromium');
    const inManyFiles = Array.from({ length: 30 }, (_, index) => target(`f${String(index)}.spec.ts`, 1));
    expect(rerunCommand(inManyFiles)).toBe('npx playwright test --last-failed');
  });
});
