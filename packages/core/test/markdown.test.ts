import { describe, expect, it } from 'vitest';
import { MAX_LABEL_CHARS, MAX_MARKDOWN_CHARS, analyzeReports, escapeMarkdown } from '../src/index.js';
import { attempts, report, spec, type JsonRecord } from './helpers.js';

function markdownFor(specs: readonly JsonRecord[]): string {
  return analyzeReports({ reportText: JSON.stringify(report(specs)) }).markdown;
}

const failing = { status: 'unexpected', results: [{ status: 'failed' }] } as const;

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
  const markdown = markdownFor(hostile.map((title) => spec({ ...failing, title, file: '<b>evil</b>.spec.ts', project: '@team' })));

  it('emits no HTML tags, links, images, or mentions taken from input', () => {
    expect(markdown).not.toMatch(/<[a-z!/]/i);
    expect(markdown).not.toMatch(/\]\(/);
    expect(markdown).not.toMatch(/https?:\/\//);
    expect(markdown).not.toMatch(/@[A-Za-z]/);
    expect(markdown).not.toContain('```');
  });

  it('keeps one list line per test and the real verdict as the only heading of its kind', () => {
    expect(markdown.match(/^## /gm)).toEqual(['## ']);
    expect(markdown).toContain('## TestDrift verdict: FAIL');
    const listed = markdown.split('\n').filter((line) => line.startsWith('- &lt;b&gt;evil&lt;/b&gt;.spec.ts › '));
    expect(listed).toHaveLength(hostile.length);
  });
});

describe('renderMarkdown size', () => {
  it('truncates cleanly below 60,000 characters with "…and K more"', () => {
    const long = '<'.repeat(MAX_LABEL_CHARS);
    const specs = [
      ...Array.from({ length: 25 }, (_, index) => spec({ ...failing, title: `${String(index)}${long}` })),
      ...Array.from({ length: 25 }, (_, index) => spec({ status: 'skipped', results: [{ status: 'skipped' }], title: `s${String(index)}${long}` })),
      ...Array.from({ length: 25 }, (_, index) => spec({ status: 'flaky', results: attempts([10, 20]), title: `f${String(index)}${long}` })),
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
