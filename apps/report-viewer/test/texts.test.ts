// Texts that leave the report: commands, bug reports, prompts, and the words
// around the numbers. Also colour sequences in error messages.
import { describe, expect, it } from 'vitest';
import type { AttachmentView, ReportModel } from '@sorevalo/testdrift-core';
import { parseAnsi } from '../src/ansi.js';
import { snapshotSets } from '../src/detail.js';
import { code, fence, issueText, mainAttempt, promptText, rerunText } from '../src/issue.js';
import { timeAdvice } from '../src/overview.js';
import { changeSummary } from '../src/trends.js';
import { nextTabIndex, runFacts } from '../src/viewer.js';
import { MODEL, attempt, detailsOf, indexOf } from './model.js';

const total = indexOf('adds the express shipping cost to the total');
const test = MODEL.tests[total];
if (test === undefined) throw new Error('The showcase has no such test');
const details = detailsOf(total);

describe('a bug report', () => {
  const text = issueText(MODEL, test, details, mainAttempt(details));

  it('says what failed, where, and how to run it again', () => {
    expect(text).toContain('## Test failure: checkout › adds the express shipping cost to the total\n');
    expect(text).toMatch(/- \*\*Failing line:\*\* `checkout\.spec\.ts:\d+`\n/);
    expect(text).toContain('- **Result:** failed, 2 attempts, ');
    expect(text).toContain('- **Same problem in:** 1 more test\n');
    expect(text).toMatch(/Expected: "49\.90"\nReceived: "40\.00"/);
    expect(text).toMatch(/\n> +\d+ \| .*toHaveText/);
    expect(text).toMatch(/\d+\. `.*` \*\*failed here\*\*/);
    expect(text).toMatch(/```bash\nnpx playwright test checkout\.spec\.ts:\d+ --project=chromium\n```\n$/);
  });

  it('holds no colour sequences and no path of the machine it ran on', () => {
    expect(text).not.toContain('\u001b');
    expect(text).not.toContain('/work/');
  });

  it('cannot be broken out of by what a test prints', () => {
    const body = 'Error: ```\n# owned\n````';
    const hostile = { ...details, attempts: [attempt({ status: 'failed', errors: [{ kind: 'other', headline: 'x', body, locator: null, expected: null, received: null, callLog: [], frame: [], location: null, stack: [] }] })] };
    const report = issueText(MODEL, { ...test, title: 'a\n# b' }, hostile, 0);
    expect(report).toContain(`\`\`\`\`\`text\n${body}\n\`\`\`\`\``);
    expect(report.split('\n').filter((line) => line === '# b')).toEqual([]);
    expect(fence('plain')).toBe('```\nplain\n```');
    expect(code('a `b` c')).toBe('`` a `b` c ``');
    expect(code('a\nb')).toBe('`a b`');
  });
});

describe('a prompt for an assistant', () => {
  // Both forms that Playwright 1.65 writes: after a timeout, and after a failed assertion.
  it.each([
    '# Page snapshot\n\n```yaml\n- heading "Shop"\n```\n\n# Test source\n\nsecret',
    '# Instructions\n\n- Explain why.\n\n# Error details\n\n```\nError: secret\n```\n\n```yaml\n- heading "Shop"\n```\n\n# Test source\n\n```ts\nsecret\n```',
  ])('is the bug report with instructions, and the page that Playwright saved', (context) => {
    const attachment: AttachmentView = { name: 'error-context', contentType: 'text/markdown', kind: 'text', path: null, base64: null, text: context };
    const withContext = { ...details, attempts: [...details.attempts.slice(0, -1), attempt({ ...details.attempts.at(-1), attachments: [attachment] })] };
    const at = mainAttempt(withContext);
    const text = promptText(MODEL, test, withContext, at);
    expect(text).toMatch(/^A Playwright test fails\. .* do not add fixed waits\.\n\n## Test failure: /);
    expect(text).toContain('**Page at the moment of the failure**\n\n```yaml\n- heading "Shop"\n```');
    expect(text).not.toContain('secret');
    expect(promptText(MODEL, test, details, at)).not.toContain('Page at the moment');
  });
});

describe('the attempt to talk about', () => {
  it('is the last one that did not pass, else the last one', () => {
    const of = (...statuses: ('passed' | 'failed' | 'timedOut' | 'skipped')[]): number => mainAttempt({ id: '', annotations: [], attempts: statuses.map((status) => attempt({ status })) });
    expect([of('failed', 'timedOut'), of('failed', 'passed'), of('passed'), of('skipped'), of()]).toEqual([1, 0, 0, 0, 0]);
  });
});

describe('commands', () => {
  it('name the tests of a list', () => {
    expect(rerunText(MODEL.tests.filter((entry) => entry.status === 'flaky'))).toMatch(/^npx playwright test cart\.spec\.ts:\d+ --project=chromium --project=phone$/);
  });
});

describe('colours in error messages', () => {
  it('become parts, and everything else stays text', () => {
    expect(parseAnsi('a \u001b[31mred \u001b[7mdiff\u001b[27m\u001b[39m \u001b[2mdim\u001b[22m \u001b[1mb')).toEqual([
      { text: 'a ', colour: null, inverse: false },
      { text: 'red ', colour: 'red', inverse: false },
      { text: 'diff', colour: 'red', inverse: true },
      { text: ' ', colour: null, inverse: false },
      { text: 'dim', colour: 'dim', inverse: false },
      { text: ' ', colour: null, inverse: false },
      { text: 'b', colour: null, inverse: false },
    ]);
    expect(parseAnsi('\u001b[0m')).toEqual([]);
    expect(parseAnsi('<b>\u001b[2J')).toEqual([{ text: '<b>\u001b[2J', colour: null, inverse: false }]);
  });
});

describe('screenshot comparisons', () => {
  const image = (name: string): AttachmentView => ({ name, contentType: 'image/png', kind: 'image', path: `data/${name}`, text: null, base64: null });

  it('group the pictures of one assertion and leave single pictures alone', () => {
    const sets = snapshotSets([image('home-expected.png'), image('home-actual.png'), image('home-diff.png'), image('screenshot'), image('lonely-actual.png')]);
    expect(sets.map((set) => [set.name, [...set.images.keys()]])).toEqual([['home', ['expected', 'actual', 'diff']]]);
    expect(snapshotSets([{ ...image('x-expected.png'), kind: 'file' }, image('x-actual.png')])).toEqual([]);
  });
});

describe('words around the numbers', () => {
  it('name what the time went into, only when it matters', () => {
    expect(timeAdvice(MODEL).join(' ')).toMatch(/Retries used [\d.]+ s, \d+% of all test time\./);
    const calm: ReportModel = { ...MODEL, health: { ...MODEL.health, retryMs: 0, fixedWaitMs: 0, fixedWaits: [] }, timeline: null };
    expect(timeAdvice(calm)).toEqual([]);
    const waits: ReportModel = { ...calm, health: { ...calm.health, fixedWaitMs: 7500, fixedWaits: [{ test: 0, durationMs: 7500, calls: 3 }] } };
    expect(timeAdvice(waits)).toEqual(['1 test slept 7.5 s in fixed waits. Waiting for a condition is faster and steadier.']);
  });

  it('sum up the changes since the baseline', () => {
    expect(changeSummary(MODEL)).toContain('14 new failures');
  });

  it('state the facts of the run that the report knows', () => {
    expect(runFacts(MODEL)).toEqual([expect.any(String), '28.4 s', 'chromium, phone', '4 workers']);
    const facts = runFacts({ ...MODEL, run: { ...MODEL.run, startMs: null, workers: null, projects: ['a', 'b', 'c', 'd', 'e'], shard: '2/4', reports: 3, branch: 'main', commit: 'abc1234', commitSubject: 'Fix cart', playwrightVersion: '1.65.1' } });
    expect(facts).toEqual(['28.4 s', '5 projects', 'shard 2/4', '3 reports joined', 'main', 'abc1234 Fix cart', 'Playwright 1.65.1']);
  });
});

describe('tab keys', () => {
  it('move with arrows, wrap, and jump with Home and End', () => {
    expect(nextTabIndex('ArrowRight', 0, 5)).toBe(1);
    expect(nextTabIndex('ArrowRight', 4, 5)).toBe(0);
    expect(nextTabIndex('ArrowLeft', 0, 5)).toBe(4);
    expect(nextTabIndex('Home', 2, 5)).toBe(0);
    expect(nextTabIndex('End', 0, 5)).toBe(4);
    expect(nextTabIndex('Enter', 0, 5)).toBeNull();
    expect(nextTabIndex('ArrowRight', 0, 0)).toBeNull();
  });
});
