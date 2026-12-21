// Generated malformed input must produce a typed ParseError, never an
// uncaught exception of another type (AGENTS.md §9). The generator is seeded,
// so every run checks the same inputs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ParseError, analyzeReports, parsePolicy, scanSpecLite } from '../src/index.js';
import { report, seededRandom, spec, thrown, type JsonRecord } from './helpers.js';
import { MARKER, SHELL_HEAD, buildZip, htmlFromJsonReport, htmlPartsFromJsonReport, shell, type ZipInput } from './html-helpers.js';

const SAMPLE = readFileSync(new URL('../../../fixtures/reports/flaky.json', import.meta.url), 'utf8');

/** Runs the whole pipeline; returns 'ok' or the ParseError kind, and rethrows anything else. */
function outcome(reportText: string, extra: { baselineText?: string; policyText?: string } = {}): string {
  try {
    const analysis = analyzeReports({ reportText, ...extra });
    expect(typeof analysis.markdown).toBe('string');
    return 'ok';
  } catch (error) {
    if (error instanceof ParseError) return error.kind;
    throw error;
  }
}

function randomValue(random: () => number, depth: number): unknown {
  const pick = Math.floor(random() * (depth > 4 ? 6 : 8));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return random() < 0.5;
    case 2:
      return Math.floor(random() * 2000) - 1000;
    case 3:
      return random() * 1e6;
    case 4:
      return ['', 'expected', 'passed', 'skipped', 'chromium', '__proto__', 'a.spec.ts'][Math.floor(random() * 7)];
    case 5:
      return String.fromCharCode(...Array.from({ length: Math.floor(random() * 12) }, () => Math.floor(random() * 0xffff)));
    case 6:
      return Array.from({ length: Math.floor(random() * 4) }, () => randomValue(random, depth + 1));
    default: {
      const keys = ['suites', 'specs', 'tests', 'results', 'stats', 'title', 'id', 'file', 'status', 'duration', 'projectName', '__proto__', 'constructor'];
      const object: JsonRecord = {};
      for (let index = Math.floor(random() * 5); index > 0; index--) {
        Object.defineProperty(object, keys[Math.floor(random() * keys.length)] ?? 'x', { value: randomValue(random, depth + 1), enumerable: true, configurable: true, writable: true });
      }
      return object;
    }
  }
}

/** Replaces one random node of a parsed report with a random value. */
function mutate(random: () => number, root: unknown): unknown {
  let node: unknown = root;
  for (let step = 0; step < 12; step++) {
    if (typeof node !== 'object' || node === null) break;
    const container = node as Record<string, unknown>;
    const keys = Object.keys(container);
    const key = keys[Math.floor(random() * keys.length)];
    if (key === undefined) break;
    if (random() < 0.25 || typeof container[key] !== 'object' || container[key] === null) {
      if (random() < 0.3) Reflect.deleteProperty(container, key);
      else container[key] = randomValue(random, 3);
      return root;
    }
    node = container[key];
  }
  return root;
}

describe('generated malformed input', () => {
  it('turns random JSON values into ParseErrors', () => {
    const random = seededRandom(7);
    const kinds = new Set<string>();
    for (let index = 0; index < 500; index++) kinds.add(outcome(JSON.stringify(randomValue(random, 0))));
    expect([...kinds].sort()).toEqual(['shape']);
  });

  it('turns mutated real reports into a verdict or a ParseError', () => {
    const random = seededRandom(42);
    const kinds = new Set<string>();
    for (let index = 0; index < 400; index++) {
      kinds.add(outcome(JSON.stringify(mutate(random, JSON.parse(SAMPLE)))));
    }
    expect(kinds.has('shape')).toBe(true);
    expect(kinds.has('ok')).toBe(true);
    expect([...kinds].every((kind) => kind === 'ok' || kind === 'shape')).toBe(true);
  });

  it('turns truncated and corrupted report text into syntax errors', () => {
    const random = seededRandom(99);
    for (let index = 0; index < 200; index++) {
      const cut = Math.floor(random() * SAMPLE.length);
      expect(outcome(SAMPLE.slice(0, cut))).toBe('syntax');
      const position = Math.floor(random() * SAMPLE.length);
      const corrupted = `${SAMPLE.slice(0, position)}\u0000${SAMPLE.slice(position + 1)}`;
      expect(['syntax', 'ok']).toContain(outcome(corrupted));
    }
  });

  it('turns random policies into a valid policy or a policy error', () => {
    const random = seededRandom(3);
    const kinds = new Set<string>();
    for (let index = 0; index < 300; index++) {
      const value = randomValue(random, 1);
      const policy = typeof value === 'object' && value !== null && !Array.isArray(value) ? { version: 1, ...value } : value;
      try {
        expect(parsePolicy(JSON.stringify(policy)).version).toBe(1);
        kinds.add('ok');
      } catch (error) {
        if (!(error instanceof ParseError)) throw error;
        kinds.add(error.kind);
      }
    }
    expect([...kinds].sort()).toEqual(['ok', 'policy']);
  });

  it.each([
    ['an array', '[]'],
    ['a number', '42'],
    ['a string', '"report"'],
    ['null', 'null'],
    ['wrong types everywhere', '{"suites": {}, "stats": []}'],
  ])('rejects %s as a report with a shape error', (_name, text) => {
    expect(outcome(text)).toBe('shape');
  });
});

describe('deep nesting', () => {
  it('handles a deeply nested JSON array without a stack overflow', () => {
    const depth = 100_000;
    expect(outcome(`${'['.repeat(depth)}${']'.repeat(depth)}`)).toBe('shape');
  });

  it('handles deeply nested objects inside an ignored field', () => {
    const depth = 50_000;
    const nested = `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;
    const text = JSON.stringify(report([spec()])).replace('"errors":[]', `"errors":[],"extra":${nested}`);
    expect(outcome(text)).toBe('ok');
  });

  it('rejects deeply nested suites with a shape error', () => {
    const depth = 5000;
    const suites = `${'{"title":"t","specs":[],"suites":['.repeat(depth)}${']}'.repeat(depth)}`;
    const text = `{"suites":[${suites}],"stats":{"duration":0,"expected":0,"skipped":0,"unexpected":0,"flaky":0}}`;
    expect(outcome(text)).toBe('shape');
  });
});

describe('huge strings', () => {
  it('accepts a 2 MB test title and cuts it in the Markdown', () => {
    const title = 'x'.repeat(2 * 1024 * 1024);
    const analysis = analyzeReports({ reportText: JSON.stringify(report([spec({ title, status: 'unexpected', results: [{ status: 'failed' }] })])) });
    expect(analysis.evaluation.verdict).toBe('FAIL');
    expect(analysis.markdown.length).toBeLessThan(5000);
  });

  it('rejects report text above maxReportBytes with a size error', () => {
    const policyText = '{"version": 1, "limits": {"maxReportBytes": 1000}}';
    expect(outcome(JSON.stringify(report([spec({ title: 'y'.repeat(2000) })])), { policyText })).toBe('size');
  });

  it('rejects a spec file above the Spec Scan limit with a size error', () => {
    const error = thrown(() => scanSpecLite('a'.repeat(512 * 1024 + 1)));
    expect(error).toBeInstanceOf(ParseError);
  });
});

describe('__proto__ and other special keys', () => {
  it('ignores __proto__ keys in a report and keeps Object.prototype clean', () => {
    const text = JSON.stringify(report([spec()])).replace('{"config"', '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"config"');
    expect(text).toContain('"__proto__"');
    expect(outcome(text)).toBe('ok');
    expect(({} as JsonRecord).polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty('polluted');
  });

  it('treats special names as ordinary titles, files, ids, and projects', () => {
    const names = ['__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString'];
    const specs = names.map((name) => spec({ id: name, title: name, file: `${name}.spec.ts`, project: name, status: 'unexpected', results: [{ status: 'failed' }] }));
    const analysis = analyzeReports({ reportText: JSON.stringify(report(specs)), baselineText: JSON.stringify(report(specs.slice(0, 2))) });
    expect(analysis.current.run.tests.map((test) => test.id)).toEqual(names.map((name) => `${name}|${name}`));
    expect(analysis.current.metrics.files.map((file) => file.file)).toEqual(names.map((name) => `${name}.spec.ts`).sort());
    expect(analysis.comparison?.added).toHaveLength(3);
    expect(analysis.comparison?.newFailures).toHaveLength(3);
    expect(Object.prototype).not.toHaveProperty('polluted');
  });
});

describe('generated malformed HTML reports', () => {
  const sampleJson = JSON.parse(SAMPLE) as JsonRecord;
  const parts = htmlPartsFromJsonReport(sampleJson);
  const valid = htmlFromJsonReport(sampleJson);
  const zip = buildZip(parts.entries).bytes;
  const ALLOWED = new Set(['ok', 'container', 'shape', 'syntax', 'size']);

  it('the unmodified sample is accepted', () => {
    expect(outcome(valid)).toBe('ok');
  });

  it('turns random bytes and random characters inside the data block into container errors', () => {
    const random = seededRandom(11);
    for (let index = 0; index < 300; index++) {
      const bytes = Uint8Array.from({ length: Math.floor(random() * 400) }, () => Math.floor(random() * 256));
      expect(outcome(shell(bytes))).toBe('container');
      const characters = String.fromCharCode(...Array.from({ length: Math.floor(random() * 40) }, () => 0x20 + Math.floor(random() * 0x5e)));
      expect(outcome(`${SHELL_HEAD}${MARKER}${characters.replaceAll('<', '')}</template>`)).toBe('container');
    }
  });

  it('turns bit flips in the archive into a verdict or a ParseError', () => {
    const random = seededRandom(1951);
    const kinds = new Set<string>();
    for (let index = 0; index < 600; index++) {
      const copy = zip.slice();
      const flips = 1 + Math.floor(random() * 3);
      for (let flip = 0; flip < flips; flip++) {
        const at = Math.floor(random() * copy.length);
        copy[at] = (copy[at] ?? 0) ^ (1 << Math.floor(random() * 8));
      }
      kinds.add(outcome(shell(copy)));
    }
    expect(kinds.has('container')).toBe(true);
    expect([...kinds].every((kind) => ALLOWED.has(kind))).toBe(true);
  });

  it('turns truncated archives and truncated data blocks into container errors', () => {
    const random = seededRandom(5);
    for (let index = 0; index < 100; index++) {
      expect(outcome(shell(zip.subarray(0, Math.floor(random() * zip.length))))).toBe('container');
      const cut = valid.indexOf(MARKER) + MARKER.length + Math.floor(random() * 1000);
      expect(outcome(`${valid.slice(0, cut)}</template>`)).toBe('container');
    }
  });

  it('turns mutated entries into a verdict or a shape error', () => {
    const random = seededRandom(77);
    const kinds = new Set<string>();
    for (let index = 0; index < 300; index++) {
      const which = Math.floor(random() * parts.entries.length);
      const entries: ZipInput[] = parts.entries.map((entry, position) =>
        position === which ? { name: entry.name, data: JSON.stringify(mutate(random, JSON.parse(String(entry.data)))) } : entry,
      );
      kinds.add(outcome(shell(buildZip(entries).bytes)));
    }
    expect(kinds.has('shape')).toBe(true);
    expect(kinds.has('ok')).toBe(true);
    expect([...kinds].every((kind) => kind === 'ok' || kind === 'shape')).toBe(true);
  });

  it('handles deep nesting inside an entry without a stack overflow', () => {
    const depth = 50_000;
    const nested = `${'['.repeat(depth)}${']'.repeat(depth)}`;
    const withExtra = (data: string, field: string): string => data.replace(/^\{/, `{"${field}":${nested},`);
    const ignored = parts.entries.map((entry) => (entry.name === 'report.json' ? { ...entry, data: withExtra(String(entry.data), 'extra') } : entry));
    expect(outcome(shell(buildZip(ignored).bytes))).toBe('ok');
    const required = parts.entries.map((entry, position) => (position === 0 ? { ...entry, data: String(entry.data).replace(/"tests":\[/, `"tests":[${nested},`) } : entry));
    expect(outcome(shell(buildZip(required).bytes))).toBe('shape');
  });

  it('accepts a 2 MB title inside an entry and cuts it in the Markdown', () => {
    const title = 'x'.repeat(2 * 1024 * 1024);
    const text = htmlFromJsonReport(report([spec({ title, status: 'unexpected', results: [{ status: 'failed' }] })]));
    const analysis = analyzeReports({ reportText: text });
    expect(analysis.evaluation.verdict).toBe('FAIL');
    expect(analysis.markdown.length).toBeLessThan(5000);
  });
});
