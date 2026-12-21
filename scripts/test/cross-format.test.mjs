// @ts-check
// check-cross-format: the Markdown comparison, and the built CLI on every
// committed HTML fixture pair (the CI step runs it on real demo output).
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTML_WORKER_RESTARTS_ROW, compareMarkdown, main } from '../check-cross-format.mjs';
import { REPO_ROOT } from '../lib/workspace.mjs';

const HTML_REPORTS_DIR = path.join(REPO_ROOT, 'fixtures', 'reports-html');
const JSON_MARKDOWN = ['## TestDrift verdict: PASS', '', '| Metric | Value |', '| Worker restarts (usually after failures) | 3 |', '| Wall time | 1.0 s |', ''].join('\n');
const HTML_MARKDOWN = JSON_MARKDOWN.replace('| Worker restarts (usually after failures) | 3 |', HTML_WORKER_RESTARTS_ROW);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('compareMarkdown', () => {
  it('accepts Markdown that differs only in the worker-restarts row', () => {
    expect(compareMarkdown(JSON_MARKDOWN, HTML_MARKDOWN)).toEqual([]);
  });

  it('reports any other differing line', () => {
    expect(compareMarkdown(JSON_MARKDOWN, HTML_MARKDOWN.replace('1.0 s', '1.1 s'))).toEqual([
      'Line 5 differs: JSON "| Wall time | 1.0 s |", HTML "| Wall time | 1.1 s |".',
    ]);
  });

  it('requires the n/a row on the HTML side', () => {
    expect(compareMarkdown(JSON_MARKDOWN, JSON_MARKDOWN)).toEqual([
      `Line 4: expected ${JSON.stringify(HTML_WORKER_RESTARTS_ROW)} in the HTML Markdown, found "| Worker restarts (usually after failures) | 3 |".`,
    ]);
  });

  it('reports a different line count and a missing worker-restarts row', () => {
    expect(compareMarkdown('a\nb', 'a')).toEqual(['The JSON Markdown has 2 lines and the HTML Markdown 1.', 'The JSON Markdown has 0 worker-restarts rows instead of 1.']);
  });
});

describe('main on the committed HTML fixture pairs', () => {
  const pairs = readdirSync(HTML_REPORTS_DIR)
    .filter((file) => file.endsWith('.html'))
    .map((file) => file.slice(0, -'.html'.length))
    .sort();

  it.each(pairs)('%s: JSON and HTML agree through the built CLI', (name) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(main([path.join(HTML_REPORTS_DIR, `${name}.json`), path.join(HTML_REPORTS_DIR, `${name}.html`)])).toBe(0);
    expect(error).not.toHaveBeenCalled();
    expect(log.mock.calls[0]?.[0]).toMatch(/^check-cross-format: OK\./u);
  });

  it('fails when the reports come from different runs', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(main([path.join(HTML_REPORTS_DIR, 'healthy.json'), path.join(HTML_REPORTS_DIR, 'flaky.html')])).toBe(1);
  });

  it('rejects one argument', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(main(['only-one'])).toBe(2);
  });
});
