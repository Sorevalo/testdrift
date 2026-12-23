// Mapping the Playwright HTML report into the normalized model (PLAN §4.6,
// §4.7): fields, the known differences from the JSON reporter (E13), the
// ParseError contract, null worker metrics, privacy, and security.
import { describe, expect, it } from 'vitest';
import {
  ParseError,
  analyzeReports,
  computeMetrics,
  parsePlaywrightHtmlReport,
  renderJson,
  testLabel,
  type PlaywrightRun,
} from '../src/index.js';
import { report, spec, thrown, type JsonRecord } from './helpers.js';
import { MARKER, SHELL_HEAD, buildZip, fileId, htmlFromJsonReport, htmlParts, htmlReport, htmlTest, shell } from './html-helpers.js';

function parse(text: string): PlaywrightRun {
  return parsePlaywrightHtmlReport(text);
}

function parseError(action: () => unknown): ParseError {
  const error = thrown(action);
  if (!(error instanceof ParseError)) throw new Error(`expected a ParseError, got ${String(error)}`);
  return error;
}

const WORKER_ROW = /^\| Worker restarts \(usually after failures\) \| .* \|$/m;

describe('mapping', () => {
  const text = htmlReport(
    [
      {
        fileName: 'tests\\cart.spec.ts',
        tests: [
          htmlTest({
            testId: 'cart-1',
            title: 'adds an item',
            path: ['cart', 'items'],
            tags: ['@smoke', '@@double', 'plain'],
            outcome: 'flaky',
            annotations: [{ type: 'issue', description: 'DEMO-1', location: { file: '/somewhere/cart.spec.ts', line: 1, column: 1 } }],
            results: [
              { status: 'failed', duration: 300, retry: 0, workerIndex: 1, errors: [{ message: '\u001b[31mError: boom\u001b[39m\n\nCall log:', codeframe: 'x' }] },
              { status: 'passed', duration: 120, retry: 1, workerIndex: 4, annotations: [{ type: 'note' }] },
            ],
          }),
          htmlTest({ testId: 'cart-1', title: 'adds an item', projectName: 'chromium', outcome: 'expected' }),
        ],
      },
      {
        fileName: 'home.spec.ts',
        tests: [
          htmlTest({ testId: 'home-1', title: 'skips', outcome: 'skipped', annotations: [{ type: 'skip' }], results: [{ status: 'skipped', duration: 0, workerIndex: -1 }] }),
          htmlTest({ testId: 'home-2', title: 'no message', outcome: 'unexpected', results: [{ status: 'failed', errors: [{}] }] }),
          htmlTest({ testId: 'home-3', title: 'never ran', outcome: 'skipped', results: [] }),
        ],
      },
    ],
    { duration: 4321.5, stats: { total: 5, expected: 1, unexpected: 1, flaky: 1, skipped: 2, ok: false } },
  );
  const run = parse(text);

  it('records the format and leaves startTime and shard empty', () => {
    expect(run.format).toBe('html');
    expect(run.shard).toBeNull();
    expect(run.stats).toEqual({ startTime: null, durationMs: 4321.5, expected: 1, skipped: 2, unexpected: 1, flaky: 1 });
  });

  it('counts the errors that Playwright recorded outside of tests', () => {
    expect(parse(htmlReport([])).info.errors).toBe(0);
    expect(parse(htmlReport([], { errors: ['Error: No tests found'] })).info.errors).toBe(1);
  });

  it('maps identity, file, title path, and status', () => {
    expect(run.tests.map((test) => [test.id, test.specId, test.file, test.titlePath.join(' › '), test.status])).toEqual([
      ['cart-1|chromium', 'cart-1', 'tests/cart.spec.ts', 'cart › items › adds an item', 'flaky'],
      ['cart-1|chromium#2', 'cart-1', 'tests/cart.spec.ts', 'adds an item', 'passed'],
      ['home-1|chromium', 'home-1', 'home.spec.ts', 'skips', 'skipped'],
      ['home-2|chromium', 'home-2', 'home.spec.ts', 'no message', 'failed'],
      ['home-3|chromium', 'home-3', 'home.spec.ts', 'never ran', 'skipped'],
    ]);
  });

  it('removes exactly one leading @ from each tag', () => {
    expect(run.tests[0]?.tags).toEqual(['smoke', '@double', 'plain']);
  });

  it('keeps annotation type and description, never the location', () => {
    expect(run.tests[0]?.annotations).toEqual([{ type: 'issue', description: 'DEMO-1' }]);
    expect(run.tests[2]?.annotations).toEqual([{ type: 'skip' }]);
    expect(run.tests[0]?.attempts[1]?.annotations).toEqual([{ type: 'note' }]);
  });

  it('maps attempts with a null parallel slot and the first error line', () => {
    expect(run.tests[0]?.attempts).toMatchObject([
      { status: 'failed', durationMs: 300, retry: 0, workerIndex: 1, parallelIndex: null, annotations: [], errorMessage: 'Error: boom' },
      { status: 'passed', durationMs: 120, retry: 1, workerIndex: 4, parallelIndex: null, annotations: [{ type: 'note' }], errorMessage: null },
    ]);
    expect(run.tests[3]?.attempts[0]?.errorMessage).toBe('');
    expect(run.tests[2]?.attempts[0]?.workerIndex).toBe(-1);
    expect(run.tests[4]?.attempts).toEqual([]);
  });

  it('gives null worker metrics and shows them as n/a in the Markdown', () => {
    const metrics = computeMetrics(run, { minSampleForPercentiles: 20 });
    expect(metrics.workerLoad).toBeNull();
    expect(metrics.workerRestarts).toBeNull();
    const analysis = analyzeReports({ reportText: text });
    expect(analysis.markdown).toMatch(WORKER_ROW);
    expect(analysis.markdown).toContain('| Worker restarts (usually after failures) | n/a (not recorded in HTML reports) |');
  });
});

describe('known differences from the JSON reporter (E13)', () => {
  it('an anonymous describe: JSON keeps the empty title, HTML has none', () => {
    const json = report([spec({ title: 't', file: 'a.spec.ts' })]);
    const suite = (json.suites as JsonRecord[])[0] as JsonRecord;
    json.suites = [{ ...suite, specs: [], suites: [{ title: '', file: 'a.spec.ts', specs: suite.specs }] }];
    const fromJson = analyzeReports({ reportText: JSON.stringify(json) }).current.run.tests[0];
    const fromHtml = parse(htmlFromJsonReport(json)).tests[0];
    expect(fromJson?.titlePath).toEqual(['', 't']);
    expect(fromHtml?.titlePath).toEqual(['t']);
    expect(fromJson && testLabel(fromJson)).toBe('a.spec.ts ›  › t [chromium]');
    expect(fromHtml && testLabel(fromHtml)).toBe('a.spec.ts › t [chromium]');
  });

  it('duplicate tags: HTML holds them once (Playwright de-duplicates), JSON twice', () => {
    const fromJson = analyzeReports({ reportText: JSON.stringify(report([spec({ tags: ['a', 'a'] })])) }).current.run.tests[0];
    const fromHtml = parse(htmlReport([{ fileName: 'a.spec.ts', tests: [htmlTest({ tags: ['@a'] })] }])).tests[0];
    expect(fromJson?.tags).toEqual(['a', 'a']);
    expect(fromHtml?.tags).toEqual(['a']);
  });

  it.each([
    ['a test.fail() that passed', 'unexpected', 'passed', 'Expected to fail, but passed.'],
    ['an interrupted attempt', 'unexpected', 'interrupted', 'Test was interrupted.'],
  ])('%s: HTML carries the synthesized message', (_name, outcome, status, message) => {
    const run = parse(htmlReport([{ fileName: 'a.spec.ts', tests: [htmlTest({ outcome, results: [{ status, errors: [{ message }] }] })] }]));
    expect(run.tests[0]?.attempts[0]?.errorMessage).toBe(message);
    const json = analyzeReports({ reportText: JSON.stringify(report([spec({ status: outcome, results: [{ status }] })])) });
    expect(json.current.run.tests[0]?.attempts[0]?.errorMessage).toBeNull();
  });
});

describe('ParseError for HTML input', () => {
  function withTest(test: JsonRecord): string {
    return htmlReport([{ fileName: 'a.spec.ts', tests: [test] }]);
  }
  const ENTRY = `${fileId(1)}.json`;

  it('keeps path a pure JSON path inside the entry and names the entry separately', () => {
    const test = htmlTest();
    (test.results as JsonRecord[])[0] = { ...(test.results as JsonRecord[])[0], duration: 'long' };
    const error = parseError(() => parse(withTest(test)));
    expect(error).toMatchObject({ kind: 'shape', path: '$.tests[0].results[0].duration', entry: ENTRY, position: undefined });
    expect(error.message).toBe(`Invalid report (HTML entry ${ENTRY}) at $.tests[0].results[0].duration: expected a finite number, found a string.`);
  });

  it.each([
    ['testId', '$.tests[0].testId'],
    ['outcome', '$.tests[0].outcome'],
    ['path', '$.tests[0].path'],
    ['results', '$.tests[0].results'],
  ])('rejects a test without %s', (key, path) => {
    const test = htmlTest();
    Reflect.deleteProperty(test, key);
    expect(parseError(() => parse(withTest(test)))).toMatchObject({ kind: 'shape', path, entry: ENTRY });
  });

  it('rejects an attempt without errors, and an empty testId', () => {
    const test = htmlTest();
    Reflect.deleteProperty((test.results as JsonRecord[])[0] as JsonRecord, 'errors');
    expect(parseError(() => parse(withTest(test)))).toMatchObject({ path: '$.tests[0].results[0].errors', entry: ENTRY });
    expect(parseError(() => parse(withTest(htmlTest({ testId: '' }))))).toMatchObject({ path: '$.tests[0].testId' });
  });

  it('names an unknown outcome and how to fix it', () => {
    const error = parseError(() => parse(withTest(htmlTest({ outcome: 'excused' }))));
    expect(error.path).toBe('$.tests[0].outcome');
    expect(error.message).toContain('unknown test status "excused"');
    expect(error.message).toContain('upgrade TestDrift');
  });

  it('reports a JSON syntax error inside an entry with its position in that entry', () => {
    const parts = htmlParts([{ fileName: 'a.spec.ts', tests: [] }]);
    const entries = [{ name: ENTRY, data: '{"fileId": "x",\n  "tests": [,]}' }, ...parts.entries.slice(1)];
    const error = parseError(() => parse(shell(buildZip(entries).bytes)));
    expect(error).toMatchObject({ kind: 'syntax', path: '$', entry: ENTRY, position: 28, line: 2, column: 13 });
    expect(error.message).toBe(`The report (HTML entry ${ENTRY}) is not valid JSON: unexpected character "," at line 2, column 13 (position 28).`);
  });

  it('reports report.json problems against report.json', () => {
    const parts = htmlParts([]);
    const entries = [{ name: 'report.json', data: JSON.stringify({ ...parts.report, stats: [] }) }];
    expect(parseError(() => parse(shell(buildZip(entries).bytes)))).toMatchObject({ kind: 'shape', path: '$.stats', entry: 'report.json' });
  });

  it('names the baseline in container and entry errors', () => {
    const current = htmlReport([{ fileName: 'a.spec.ts', tests: [htmlTest()] }]);
    const truncated = current.slice(0, current.length - '</template>'.length);
    expect(parseError(() => analyzeReports({ reportText: current, baselineText: truncated })).message).toBe(
      'Invalid HTML baseline report: truncated report: the data block has no end.',
    );
    const broken = htmlReport([{ fileName: 'a.spec.ts', tests: [htmlTest({ outcome: 'excused' })] }]);
    expect(parseError(() => analyzeReports({ reportText: current, baselineText: broken })).message).toMatch(
      /^Invalid baseline report \(HTML entry [0-9a-f]{20}\.json\) at \$\.tests\[0\]\.outcome: /,
    );
  });

  it('applies the size guard to the HTML text first', () => {
    const text = htmlReport([{ fileName: 'a.spec.ts', tests: [htmlTest()] }]);
    const error = parseError(() => parsePlaywrightHtmlReport(text, { maxReportBytes: 100 }));
    expect(error).toMatchObject({ kind: 'size', path: '$', entry: undefined });
    expect(error.message).toBe('The report is larger than the limit of 100 bytes.');
  });

  it.each([
    ['a <-document without the data block', `${SHELL_HEAD}<p>nothing</p>`, 'Invalid HTML report: no Playwright report data block found.'],
    ['a data block without its end', `${SHELL_HEAD}${MARKER}UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==`, 'Invalid HTML report: truncated report: the data block has no end.'],
    ['a data block that is not base64', `${SHELL_HEAD}${MARKER}not base64!</template>`, 'Invalid HTML report: the data block is not valid base64 (its length, 11, is not a multiple of 4).'],
    ['a data block that is not a ZIP archive', `${SHELL_HEAD}${MARKER}aGVsbG8gd29ybGQh</template>`, 'Invalid HTML report: not a ZIP archive.'],
  ])('rejects %s with a container error', (_name, text, message) => {
    const error = parseError(() => parse(text));
    expect(error).toMatchObject({ kind: 'container', path: '$', entry: undefined, message });
  });
});

describe('worker metrics follow the format', () => {
  it('are null for an HTML run without any attempt, and [] / 0 for a JSON run without one', () => {
    const htmlRun = parse(htmlReport([]));
    expect(computeMetrics(htmlRun, { minSampleForPercentiles: 20 })).toMatchObject({ workerLoad: null, workerRestarts: null, emptyRun: 'no-tests' });
    const jsonRun = analyzeReports({ reportText: JSON.stringify(report([])) }).current.run;
    expect(computeMetrics(jsonRun, { minSampleForPercentiles: 20 })).toMatchObject({ workerLoad: [], workerRestarts: 0 });
  });

  it('never count an attempt without a parallel slot as a restart, nor put it in a slot', () => {
    const jsonRun = analyzeReports({ reportText: JSON.stringify(report([spec({ results: [{ workerIndex: 5, parallelIndex: 1 }] })])) }).current.run;
    const test = jsonRun.tests[0];
    if (test === undefined) throw new Error('expected a test');
    const withoutSlot: PlaywrightRun = {
      ...jsonRun,
      tests: [{ ...test, attempts: test.attempts.map((attempt) => ({ ...attempt, parallelIndex: null })) }],
    };
    expect(computeMetrics(jsonRun, { minSampleForPercentiles: 20 })).toMatchObject({ workerRestarts: 1, workerLoad: [{ parallelIndex: 1, tests: 1 }] });
    expect(computeMetrics(withoutSlot, { minSampleForPercentiles: 20 })).toMatchObject({ workerRestarts: 0, workerLoad: [] });
  });

  it('are written as null in the JSON output, with format version 1', () => {
    const json = JSON.parse(renderJson(analyzeReports({ reportText: htmlReport([{ fileName: 'a.spec.ts', tests: [htmlTest()] }]) }))) as {
      formatVersion: number;
      metrics: Record<string, unknown>;
    };
    expect(json.formatVersion).toBe(1);
    expect(json.metrics.workerLoad).toBeNull();
    expect(json.metrics.workerRestarts).toBeNull();
    expect(Object.keys(json.metrics)).toContain('workerLoad');
  });
});

describe('privacy', () => {
  it('never reads or echoes metadata, options, machines, steps, attachments, or code frames', () => {
    const test = htmlTest({ outcome: 'unexpected', results: [{ status: 'failed', errors: [{ message: 'Error: visible', codeframe: 'SECRET-FRAME' }] }] });
    ((test.results as JsonRecord[])[0] as JsonRecord).steps = [{ title: 'SECRET-STEP' }];
    ((test.results as JsonRecord[])[0] as JsonRecord).attachments = [{ name: 'SECRET-ATTACHMENT', path: '/home/someone/trace.zip' }];
    const text = htmlReport([{ fileName: 'a.spec.ts', tests: [test] }], {
      metadata: { gitCommit: { hash: 'SECRET-META', author: 'someone@example.com' }, ci: { commitHref: 'https://example.com/SECRET-URL' } },
      options: { title: 'SECRET-OPTION' },
      machines: [{ tag: ['SECRET-MACHINE'] }],
    });
    const analysis = analyzeReports({ reportText: text });
    const output = `${analysis.markdown}\n${renderJson(analysis)}\n${JSON.stringify(analysis.current.run)}`;
    expect(output).toContain('a.spec.ts');
    expect(output).not.toMatch(/SECRET|someone|example\.com/);
  });
});

describe('security', () => {
  it('treats __proto__, constructor, and prototype as ordinary titles, files, annotation types, and tags', () => {
    const names = ['__proto__', 'constructor', 'prototype'];
    const text = htmlReport(
      names.map((name) => ({
        fileName: `${name}.spec.ts`,
        tests: [htmlTest({ testId: name, title: name, projectName: name, tags: [`@${name}`], annotations: [{ type: name, description: name }], outcome: 'unexpected', results: [{ status: 'failed' }] })],
      })),
    );
    const analysis = analyzeReports({ reportText: text });
    expect(analysis.current.run.tests.map((test) => [test.id, test.file, test.tags, test.annotations])).toEqual(
      names.map((name) => [`${name}|${name}`, `${name}.spec.ts`, [name], [{ type: name, description: name }]]),
    );
    expect(analysis.evaluation.verdict).toBe('FAIL');
    expect(Object.prototype).not.toHaveProperty('polluted');
  });

  it('ignores __proto__ keys inside entries', () => {
    const parts = htmlParts([{ fileName: 'a.spec.ts', tests: [htmlTest()] }]);
    const entries = parts.entries.map((entry) => ({
      ...entry,
      data: String(entry.data).replace(/^\{/, '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},'),
    }));
    expect(parse(shell(buildZip(entries).bytes)).tests).toHaveLength(1);
    expect(({} as JsonRecord).polluted).toBeUndefined();
  });

  it('escapes XSS and Markdown injection titles exactly as for JSON input', () => {
    const titles = ['<script>alert(1)</script>', '[link](https://example.test) ![img](x.png)', '@owner `code` | pipe', '<img src=x onerror=alert(1)>'];
    const json = report(titles.map((title, index) => spec({ id: `x${String(index)}`, title, status: 'unexpected', results: [{ status: 'failed' }] })));
    const fromJson = analyzeReports({ reportText: JSON.stringify(json) }).markdown;
    const fromHtml = analyzeReports({ reportText: htmlFromJsonReport(json) }).markdown;
    expect(fromHtml.replace(WORKER_ROW, '')).toBe(fromJson.replace(WORKER_ROW, ''));
    expect(fromHtml).not.toContain('<script>');
    expect(fromHtml).not.toContain('<img');
    expect(fromHtml).not.toContain('](https://');
    expect(fromHtml).toContain('@\u200Bowner');
  });
});
