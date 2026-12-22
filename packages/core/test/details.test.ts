// Times, colours, errors in full, steps, attachments, and console output.
// These fields are read leniently and never influence a verdict.
import { describe, expect, it } from 'vitest';
import { keepColours, stripAnsi } from '../src/ansi.js';
import { MAX_CONSOLE_CHARS, MAX_ERROR_CHARS, MAX_STEPS_PER_ATTEMPT, MAX_STEP_DEPTH, readDetails, readErrors, relativeTo } from '../src/details.js';
import { analyzeReports, parsePlaywrightReport, renderJson } from '../src/index.js';
import { formatUtcTime, parseIsoTime } from '../src/time.js';
import { report, result, spec, type JsonRecord } from './helpers.js';

const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');

describe('time without Date', () => {
  it.each([
    ['1970-01-01T00:00:00.000Z', 0],
    ['2026-12-22T12:49:10.990Z', 1797943750990],
    ['2000-02-29T23:59:59.999Z', 951868799999],
    ['2026-01-01T00:00:00Z', 1767225600000],
    ['2026-01-01T02:30:00.5+02:30', 1767225600500],
    ['1969-12-31T19:00:00-05:00', 0],
  ])('parses %s', (text, expected) => {
    expect(parseIsoTime(text)).toBe(expected);
  });

  it.each(['', 'now', '2026-12-22', '2026-13-01T00:00:00Z', '2026-12-22T24:00:00Z', '2026-12-22T12:49:10.990', '1797943750990'])('rejects %j', (text) => {
    expect(parseIsoTime(text)).toBeNull();
  });

  it('formats UTC and round-trips across leap years and centuries', () => {
    expect(formatUtcTime(1797943750990)).toBe('2026-12-22 12:49 UTC');
    for (const text of ['1999-12-31T23:59:00Z', '2000-02-29T00:00:00Z', '2024-02-29T12:00:00Z', '2100-03-01T06:07:00Z']) {
      expect(formatUtcTime(parseIsoTime(text) ?? -1)).toBe(`${text.slice(0, 10)} ${text.slice(11, 16)} UTC`);
    }
  });
});

describe('colours', () => {
  it('keeps SGR sequences and drops every other control character', () => {
    const text = '\u001b[31mred\u001b[39m\u001b[2K\u0007 a\tb\r\nc\u001b]0;title\u0007';
    expect(keepColours(text)).toBe('\u001b[31mred\u001b[39m a\tb\nc]0;title');
    expect(stripAnsi('\u001b[1;31mred\u001b[0m')).toBe('red');
  });
});

describe('readErrors', () => {
  it('prefers errors[] and falls back to error', () => {
    const errors = readErrors({ error: { message: 'short' }, errors: [{ message: 'long', location: { file: '/work/tests/a.spec.ts', line: 3, column: 5 } }, 'text', 7] }, '/work/tests');
    expect(errors).toEqual([
      { message: 'long', snippet: null, location: { file: 'a.spec.ts', line: 3, column: 5 } },
      { message: 'text', snippet: null, location: null },
    ]);
    expect(readErrors({ error: { message: 'only', snippet: '\u001b[1m> 1 |\u001b[0m x' } }, null)).toEqual([{ message: 'only', snippet: '> 1 | x', location: null }]);
    expect(readErrors({}, null)).toEqual([]);
  });

  it('cuts a huge message', () => {
    const [error] = readErrors({ errors: [{ message: 'x'.repeat(MAX_ERROR_CHARS + 5) }] }, null);
    expect(error?.message).toBe(`${'x'.repeat(MAX_ERROR_CHARS)}\n… (5 more characters)`);
  });
});

describe('readDetails', () => {
  it('reads nested steps with offsets, locations, and errors', () => {
    const { steps } = readDetails(
      {
        steps: [
          {
            title: 'pay',
            startTime: '2026-01-01T00:00:01.000Z',
            duration: 50,
            count: 2,
            location: { file: 'a.spec.ts', line: 4, column: 1 },
            error: { message: 'boom' },
            steps: [{ title: 'Click', subtitle: "getByRole('button')", duration: 20, skipped: true, error: 'text error' }, 'not a step'],
          },
        ],
      },
      null,
      false,
    );
    expect(steps).toEqual([
      {
        title: 'pay',
        subtitle: null,
        durationMs: 50,
        startMs: 1767225601000,
        location: { file: 'a.spec.ts', line: 4, column: 1 },
        error: 'boom',
        count: 2,
        skipped: false,
        steps: [{ title: 'Click', subtitle: "getByRole('button')", durationMs: 20, startMs: null, location: null, error: 'text error', count: 1, skipped: true, steps: [] }],
      },
    ]);
  });

  it('bounds the number and the depth of steps', () => {
    let nested: JsonRecord = { title: 'leaf' };
    for (let depth = 0; depth < 5000; depth++) nested = { title: 'parent', steps: [nested] };
    let depth = 0;
    for (let step = readDetails({ steps: [nested] }, null, false).steps[0]; step !== undefined; step = step.steps[0]) depth++;
    expect(depth).toBe(MAX_STEP_DEPTH + 1);
    const many = readDetails({ steps: Array.from({ length: MAX_STEPS_PER_ATTEMPT + 10 }, () => ({ title: 'x' })) }, null, false);
    expect(many.steps).toHaveLength(MAX_STEPS_PER_ATTEMPT);
  });

  it('decodes base64 text bodies of a JSON report and leaves other bodies encoded', () => {
    const { attachments } = readDetails(
      {
        attachments: [
          { name: 'note', contentType: 'text/plain', body: base64('žuto') },
          { name: 'data', contentType: 'application/json', body: base64('{"a":1}') },
          { name: 'broken', contentType: 'text/plain', body: 'not base64!' },
          { name: 'shot', contentType: 'image/png', body: 'iVBORw0K' },
          { name: 'trace', contentType: 'application/zip', path: 'C:\\work\\trace.zip' },
          null,
        ],
      },
      null,
      true,
    );
    expect(attachments.map(({ name, text, base64: body, path }) => ({ name, text, body, path }))).toEqual([
      { name: 'note', text: 'žuto', body: null, path: null },
      { name: 'data', text: '{"a":1}', body: null, path: null },
      { name: 'broken', text: null, body: 'not base64!', path: null },
      { name: 'shot', text: null, body: 'iVBORw0K', path: null },
      { name: 'trace', text: null, body: null, path: 'C:/work/trace.zip' },
    ]);
  });

  it('reads console output from JSON chunks and from HTML attachments', () => {
    expect(readDetails({ stdout: [{ text: 'a\n' }, { buffer: base64('b\n') }, 3], stderr: [{ text: 'bad' }] }, null, true)).toMatchObject({ stdout: 'a\nb\n', stderr: 'bad' });
    const html = readDetails({ attachments: [{ name: 'stdout', contentType: 'text/plain', body: 'one\n' }, { name: 'stdout', contentType: 'text/plain', body: 'two\n' }] }, null, false);
    expect(html).toMatchObject({ stdout: 'one\ntwo\n', stderr: '', attachments: [] });
  });

  it('keeps the end of a long console output', () => {
    const { stdout } = readDetails({ stdout: [{ text: `${'x'.repeat(MAX_CONSOLE_CHARS)}END` }] }, null, true);
    expect(stdout.startsWith('(3 earlier characters left out) …\n')).toBe(true);
    expect(stdout.endsWith('xEND')).toBe(true);
  });

  it('ignores oddly typed values instead of rejecting the report', () => {
    expect(readDetails({ steps: { title: 'x' }, attachments: 'none', stdout: 5 }, null, true)).toEqual({ steps: [], attachments: [], stdout: '', stderr: '' });
  });
});

describe('relativeTo', () => {
  it('cuts the root directory only', () => {
    expect(relativeTo('/work/tests', '/work/tests/a/b.spec.ts')).toBe('a/b.spec.ts');
    expect(relativeTo('C:\\work\\tests\\', 'C:\\work\\tests\\a.spec.ts')).toBe('a.spec.ts');
    expect(relativeTo('/work/tests', '/work/tests-old/a.spec.ts')).toBe('/work/tests-old/a.spec.ts');
    expect(relativeTo(null, '/x/a.spec.ts')).toBe('/x/a.spec.ts');
    // A saved run: its paths are relative to the root already.
    expect(relativeTo('..', '../pages/cart.ts')).toBe('../pages/cart.ts');
  });
});

describe('details in an analysis', () => {
  const secret = 'hunter2-secret-step';
  const failing: JsonRecord = {
    ...result({ status: 'failed', error: { message: 'Error: boom' } }),
    steps: [{ title: secret, duration: 5 }],
    stdout: [{ text: secret }],
    attachments: [{ name: secret, contentType: 'text/plain', body: base64(secret) }],
  };
  const entry = spec({ title: 'fails', status: 'unexpected' });
  (entry.tests as JsonRecord[])[0] = { ...(entry.tests as JsonRecord[])[0], results: [failing] };
  const text = JSON.stringify({
    ...report([entry]),
    config: { rootDir: '/home/someone/shop/tests', version: '1.65.1', metadata: { gitCommit: { hash: 'abcdef1234', subject: 'Fix', author: { email: 'someone@example.test' } }, ci: { prHref: 'javascript:alert(1)', buildHref: 'https://ci.example.test/1' } } },
  });

  it('are read only on request', () => {
    expect(parsePlaywrightReport(text).tests[0]?.attempts[0]?.details).toBeNull();
    expect(parsePlaywrightReport(text).info).toMatchObject({ commit: null, buildUrl: null });
    const run = parsePlaywrightReport(text, { details: true });
    expect(run.tests[0]?.attempts[0]?.details?.steps[0]?.title).toBe(secret);
    expect(run.info).toMatchObject({ playwrightVersion: '1.65.1', commit: 'abcdef1', commitSubject: 'Fix', buildUrl: 'https://ci.example.test/1', pullRequestUrl: null });
    expect(JSON.stringify(run.info)).not.toContain('someone@');
  });

  it('never change or reach the verdict, the Markdown, or the JSON output', () => {
    const [plain, detailed] = [analyzeReports({ reportText: text }), analyzeReports({ reportText: text, details: true })];
    expect(detailed.markdown).toBe(plain.markdown);
    expect(renderJson(detailed)).toBe(renderJson(plain));
    for (const output of [detailed.markdown, renderJson(detailed)]) {
      expect(output).not.toContain(secret);
      expect(output).not.toContain('/home/someone');
    }
  });
});
