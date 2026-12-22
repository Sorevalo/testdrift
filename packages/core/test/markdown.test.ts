import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, MAX_LABEL_CHARS, MAX_MARKDOWN_CHARS, analyzeReports, analyzeRuns, escapeMarkdown, readPlaywrightReport } from '../src/index.js';
import { report, spec, type JsonRecord } from './helpers.js';

function markdownFor(specs: readonly JsonRecord[]): string {
  return analyzeReports({ reportText: JSON.stringify(report(specs)) }).markdown;
}

const failing = { status: 'unexpected', results: [{ status: 'failed' }] } as const;
/** A failed test with an error of its own, so it is a problem of its own. */
const failingWith = (message: string) => ({ status: 'unexpected', results: [{ status: 'failed', error: { message } }] }) as const;

describe('escapeMarkdown', () => {
  it.each([
    ['<img src=x onerror=alert(1)>', '&lt;img src=x onerror=alert\\(1\\)&gt;'],
    ['<script>alert(1)</script>', '&lt;script&gt;alert\\(1\\)&lt;/script&gt;'],
    ['&lt;b&gt;', '&amp;lt;b&amp;gt;'],
    ['[click](javascript:alert(1))', '\\[click\\]\\(javascript:alert\\(1\\)\\)'],
    ['![pixel](/track.png)', '\\!\\[pixel\\]\\(/track.png\\)'],
    ['a | b', 'a \\| b'],
    ['`code` *bold* _it_ ~strike~ # $x$ {y}', '\\`code\\` \\*bold\\* \\_it\\_ \\~strike\\~ \\# \\$x\\$ \\{y\\}'],
    ['back\\slash', 'back\\\\slash'],
  ])('neutralizes %j', (input, output) => {
    expect(escapeMarkdown(input)).toBe(output);
  });

  it('keeps the output on one line', () => {
    expect(escapeMarkdown('title\n## Injected heading\r\n- item')).toBe('title \\#\\# Injected heading  - item');
    expect(escapeMarkdown('a b c\u0000d\u007fe\u0085f')).toBe('a b c d e f');
  });

  it('removes bidirectional formatting characters', () => {
    expect(escapeMarkdown('safe‮exe.txt⁦x⁩')).toBe('safe exe.txt x ');
  });

  it('neutralizes @mentions with a zero-width space', () => {
    expect(escapeMarkdown('ping @octocat and @org/team')).toBe('ping @​octocat and @​org/team');
    expect(escapeMarkdown('user@example.org')).toBe('user@​example.org');
  });

  it('breaks autolinks', () => {
    expect(escapeMarkdown('see https://example.org/x')).toBe('see https:​//example.org/x');
    expect(escapeMarkdown('see www.example.org and WWW.EXAMPLE.ORG')).toBe('see www​.example.org and WWW​.EXAMPLE.ORG');
    expect(escapeMarkdown('mailto:me')).toBe('mailto:me');
  });

  it('cuts long text on a code point boundary', () => {
    const cut = escapeMarkdown('x'.repeat(MAX_LABEL_CHARS - 2) + '😀😀');
    expect(cut).toBe(`${'x'.repeat(MAX_LABEL_CHARS - 2)}…`);
    expect(escapeMarkdown('y'.repeat(MAX_LABEL_CHARS))).toBe('y'.repeat(MAX_LABEL_CHARS));
    expect(escapeMarkdown('y'.repeat(MAX_LABEL_CHARS + 1))).toBe(`${'y'.repeat(MAX_LABEL_CHARS - 1)}…`);
  });
});

describe('renderMarkdown with hostile input', () => {
  const hostile = [
    '<img src=x onerror=alert(document.cookie)>',
    '</td></tr></table><h1>owned</h1>',
    '[link](https://evil.example/phish)',
    '![img](https://evil.example/pixel.png)',
    '@octocat please merge',
    '| fake | table |\n| --- | --- |',
    '<!-- hidden comment -->',
    '<details open><summary>x</summary>',
    '```\ncode fence',
    'line one\n\n## Fake verdict: PASS',
  ];
  const markdown = markdownFor(hostile.map((title) => spec({ ...failingWith(`Error: ${title}`), title, file: '<b>evil</b>.spec.ts', project: '@team' })));

  it('emits no HTML tags, links, images, or mentions taken from input', () => {
    expect(markdown).not.toMatch(/<[a-z!/]/i);
    expect(markdown).not.toMatch(/\]\(/);
    expect(markdown).not.toMatch(/https?:\/\//);
    expect(markdown).not.toMatch(/@[A-Za-z]/);
    expect(markdown).not.toContain('```');
  });

  it('keeps one line per problem and per test, and the real verdict as the only heading of its kind', () => {
    expect(markdown.match(/^## /gm)).toEqual(['## ']);
    expect(markdown).toContain('## TestDrift verdict: FAIL');
    const lines = markdown.split('\n');
    expect(lines.filter((line) => /^\d+\. \*\*.+\*\* \(1 test\)$/.test(line))).toHaveLength(hostile.length);
    expect(lines.filter((line) => line.startsWith('   - &lt;b&gt;evil&lt;/b&gt;.spec.ts › '))).toHaveLength(hostile.length);
  });

  it('offers no command that a file or project name could change', () => {
    expect(markdown).not.toContain('npx playwright');
    for (const file of ['a`b.spec.ts', 'a\n```\n# x.spec.ts', 'a$(id).spec.ts', 'a;id.spec.ts', 'a"b.spec.ts', 'a|b.spec.ts']) {
      expect(markdownFor([spec({ ...failing, file })]), file).not.toContain('npx playwright');
    }
    expect(markdownFor([spec({ ...failing, file: "tests/it's (new) [x].spec.ts", project: 'Mobile Chrome' })])).toContain(
      "```sh\nnpx playwright test 'tests/it'\\''s \\(new\\) \\[x\\].spec.ts' --project='Mobile Chrome'\n```",
    );
  });
});

describe('what the summary says', () => {
  const total = 'Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByTestId(\'total\')\nExpected: "10"\nReceived: "9"';

  it('names causes, not only tests: once each, with the projects side by side', () => {
    const markdown = markdownFor([
      ...['chromium', 'webkit'].map((project) => spec({ ...failingWith(total), title: 'pays', project })),
      spec({ ...failingWith(total), title: 'shows the total' }),
      spec({ ...failingWith('Error: page.goto: net::ERR_CONNECTION_REFUSED at http://x/'), title: 'opens' }),
      spec({ status: 'flaky', results: [{ status: 'failed', error: { message: 'Error: boom' } }, { status: 'passed', retry: 1 }], title: 'sometimes' }),
    ]);
    expect(markdown).toContain('4 of 5 tests failed, and they come down to 2 problems. 1 more passed only on a retry.');
    expect(markdown).toContain(
      [
        '### 2 problems to fix',
        '',
        "1. **getByTestId\\('total'\\) toHaveText: expected \"10\", received \"9\"** (3 tests)",
        '   - a.spec.ts › a.spec.ts › pays \\[chromium, webkit\\]',
        '   - a.spec.ts › a.spec.ts › shows the total \\[chromium\\]',
      ].join('\n').replaceAll('a.spec.ts › a.spec.ts', 'a.spec.ts'),
    );
    expect(markdown).toMatch(/### Passed only on a retry\n\n1\. \*\*boom\*\* \(1 test\)\n {3}- a\.spec\.ts › sometimes/);
    // Every failed test is named exactly once.
    expect(markdown.split('› pays')).toHaveLength(2);
  });

  it('says which failures are new since the baseline', () => {
    const before = report([spec({ ...failingWith(total), id: 'a', title: 'a' }), spec({ id: 'b', title: 'b' })]);
    const after = report([spec({ ...failingWith(total), id: 'a', title: 'a' }), spec({ ...failingWith(total), id: 'b', title: 'b' }), spec({ ...failingWith('Error: other'), id: 'c', title: 'c' })]);
    const { markdown } = analyzeReports({ reportText: JSON.stringify(after), baselineText: JSON.stringify(before) });
    expect(markdown).toContain('received "9"** (2 tests, 1 new)');
    expect(markdown).toContain('**other** (1 test, new)');
  });

  it('caps what it lists and says how much is left', () => {
    const many = markdownFor(Array.from({ length: 25 }, (_, index) => spec({ ...failingWith(`Error: cause ${String.fromCharCode(97 + index)}`), title: `t${String(index)}` })));
    expect(many.match(/^\d+\. \*\*/gm)).toHaveLength(20);
    expect(many).toContain('\n…and 5 more problems\n');
    const same = markdownFor(Array.from({ length: 9 }, (_, index) => spec({ ...failingWith(total), title: `t${String(index)}` })));
    expect(same.match(/^ {3}- a\.spec\.ts › t/gm)).toHaveLength(5);
    expect(same).toContain('\n   - …and 4 more\n');
  });

  it('warns about a shard without a report', () => {
    const run = readPlaywrightReport(report([spec({ id: 'a' })], { config: { shard: { current: 1, total: 2 } } }));
    const joined = { ...run, info: { ...run.info, missingShards: [2] } };
    expect(analyzeRuns(joined, null, DEFAULT_POLICY).markdown).toContain('\n**This run is not complete: shard 2 has no report here.**\n');
    expect(analyzeRuns(run, null, DEFAULT_POLICY).markdown).not.toContain('not complete');
  });

  it('lists slow tests with their times, but no failed ones, which only waited', () => {
    const slow = { results: [{ duration: 31_000 }] };
    const markdown = markdownFor([
      ...Array.from({ length: 17 }, (_, index) => spec({ title: `fast ${String(index)}` })),
      ...['one', 'two'].map((title) => spec({ ...slow, title, file: 'slow.spec.ts' })),
      spec({ status: 'unexpected', results: [{ status: 'failed', duration: 60_000 }], title: 'timed out', file: 'slow.spec.ts' }),
    ]);
    expect(markdown).toContain('### Slow tests\n\n- slow.spec.ts › one \\[chromium\\]: 31.0 s\n- slow.spec.ts › two \\[chromium\\]: 31.0 s\n\n');
  });
});

describe('renderMarkdown size', () => {
  it('truncates cleanly below 60,000 characters with "…and K more"', () => {
    const long = '<'.repeat(MAX_LABEL_CHARS);
    const specs = [
      ...Array.from({ length: 25 }, (_, index) => spec({ ...failingWith(`Error: ${String.fromCharCode(97 + index)}${long}`), title: `${String(index)}${long}` })),
      ...Array.from({ length: 25 }, (_, index) => spec({ status: 'skipped', results: [{ status: 'skipped' }], title: `s${String(index)}${long}` })),
      ...Array.from({ length: 25 }, (_, index) => spec({ status: 'flaky', results: [{ status: 'failed', error: { message: `Error: f${String.fromCharCode(97 + index)}${long}` } }, { retry: 1 }], title: `f${String(index)}${long}` })),
    ];
    const markdown = markdownFor(specs);
    expect(markdown.length).toBeLessThan(MAX_MARKDOWN_CHARS);
    expect(markdown).toMatch(/\n…and \d+ more\n$/);
    // Every kept line is whole: no line ends in the middle of an escaped entity.
    expect(markdown).not.toMatch(/&(?:l|lt)?\n/);
  });

  it('does not truncate normal output', () => {
    const markdown = markdownFor([spec(failing)]);
    expect(markdown).not.toContain('more\n');
    expect(markdown.endsWith('historical flake rate._\n')).toBe(true);
  });
});
