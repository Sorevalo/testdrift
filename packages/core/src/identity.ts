// Which tests of two runs are the same test. `TestCase.id` cannot tell:
// Playwright's JSON reporter gives a test the id it has in the first project
// of that run, while the HTML reporter gives every project its own. So two
// formats, or two runs with different projects, disagree about the id of one
// test. File, titles, and project name are the same everywhere.
import { compareTests } from './metrics.js';
import type { TestCase } from './report.js';

/**
 * A readable key per test, equal in every report of that test:
 * `cart.spec.ts › cart › adds an item [chromium]`. Empty describe titles are
 * left out, because HTML reports drop them. Repeated tests (`--repeat-each`)
 * get ` #2`, ` #3`, … in canonical order.
 */
export function matchKeys(tests: readonly TestCase[]): Map<TestCase, string> {
  const seen = new Map<string, number>();
  const keys = new Map<TestCase, string>();
  for (const test of [...tests].sort(compareTests)) {
    const key = `${[test.file, ...test.titlePath.filter((title) => title !== '')].join(' › ')} [${test.projectName}]`;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    keys.set(test, count === 1 ? key : `${key} #${String(count)}`);
  }
  return keys;
}

/** A key as people read it: without the empty brackets of a project that has no name. The key itself keeps them, because history files hold it. */
export function keyLabel(key: string): string {
  return key.replace(/ \[\](?=(?: #\d+)?$)/, '');
}

/** The tests of a run by their key. */
export function byMatchKey(tests: readonly TestCase[]): Map<string, TestCase> {
  return new Map([...matchKeys(tests)].map(([test, key]) => [key, test]));
}
