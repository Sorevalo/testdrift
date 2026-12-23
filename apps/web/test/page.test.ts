// Main-thread logic that needs no DOM (message guards, the Worker client,
// policy fields, addresses) and static checks of the page markup, including
// the static pages (Terms, Privacy, the guides, 404).
import { readFileSync, readdirSync } from 'node:fs';
import { DEFAULT_POLICY, parsePolicy, type Policy } from '@sorevalo/testdrift-core';
import { describe, expect, it } from 'vitest';
import { AnalyzerClient, Latest, type WorkerPort } from '../src/client.js';
import { viewOf } from '../src/navigation.js';
import { POLICY_FIELDS, fieldForPath, inputText, parseInput, policyJson, valuesFromPolicy } from '../src/policy-form.js';
import { SAMPLE_NAMES, isWorkerRequest, isWorkerResponse, type WorkerRequest } from '../src/protocol.js';

describe('message guards', () => {
  const files = [{ path: 'a.json', file: new File(['{}'], 'a.json') }];

  it('accept well-formed requests only', () => {
    const base = { requestId: 1, policyText: null };
    expect(isWorkerRequest({ ...base, type: 'open', input: { kind: 'sample', sample: 'broken' } })).toBe(true);
    expect(isWorkerRequest({ ...base, type: 'open', input: { kind: 'files', files }, policyText: '{}' })).toBe(true);
    expect(isWorkerRequest({ ...base, type: 'open', input: { kind: 'sample', sample: 'constructor' } })).toBe(false);
    expect(isWorkerRequest({ ...base, type: 'open', input: { kind: 'files', files: [{ path: 'a.json', file: 'a.json' }] } })).toBe(false);
    expect(isWorkerRequest({ ...base, type: 'open', input: null })).toBe(false);
    expect(isWorkerRequest({ requestId: 1, type: 'open', input: { kind: 'files', files } })).toBe(false);
    expect(isWorkerRequest({ ...base, type: 'baseline', input: null })).toBe(true);
    expect(isWorkerRequest({ ...base, type: 'baseline', input: { kind: 'files', files } })).toBe(true);
    expect(isWorkerRequest({ ...base, type: 'baseline' })).toBe(false);
    expect(isWorkerRequest({ ...base, type: 'history', input: { kind: 'files', files } })).toBe(true);
    expect(isWorkerRequest({ ...base, type: 'judge' })).toBe(true);
    expect(isWorkerRequest({ requestId: 1, type: 'judge' })).toBe(false);
    expect(isWorkerRequest({ type: 'details', requestId: 1, report: 1, test: 0 })).toBe(true);
    expect(isWorkerRequest({ type: 'details', requestId: 1, report: 1 })).toBe(false);
    expect(isWorkerRequest({ type: 'attachment', requestId: 1, report: 1, test: 0, path: 'data/a.png' })).toBe(true);
    expect(isWorkerRequest({ type: 'attachment', requestId: 1, report: 1, test: 0 })).toBe(false);
    expect(isWorkerRequest({ type: 'policy', requestId: 1, input: { kind: 'default' } })).toBe(true);
    expect(isWorkerRequest({ type: 'policy', requestId: 1, input: { kind: 'text', text: '{}' } })).toBe(true);
    expect(isWorkerRequest({ type: 'policy', requestId: 1, input: { kind: 'file', file: files[0]?.file } })).toBe(true);
    expect(isWorkerRequest({ type: 'policy', requestId: 1, input: { kind: 'text', text: 1 } })).toBe(false);
    expect(isWorkerRequest({ type: 'scan-spec', requestId: 1, source: 'test()' })).toBe(true);
    expect(isWorkerRequest({ type: 'scan-spec', requestId: 1 })).toBe(false);
    expect(isWorkerRequest({ type: 'eval', requestId: 1 })).toBe(false);
    expect(isWorkerRequest(null)).toBe(false);
  });

  it('accept well-formed responses only', () => {
    expect(isWorkerResponse({ type: 'error', requestId: 1, error: {} })).toBe(true);
    expect(isWorkerResponse({ type: 'report', requestId: 1, report: 1, model: {}, sources: {} })).toBe(true);
    expect(isWorkerResponse({ type: 'report', requestId: '1', report: 1, model: {}, sources: {} })).toBe(false);
    expect(isWorkerResponse({ type: 'report', requestId: 1, model: {}, sources: {} })).toBe(false);
    expect(isWorkerResponse({ type: 'details', requestId: 1, details: {} })).toBe(true);
    expect(isWorkerResponse({ type: 'attachment', requestId: 1, file: null })).toBe(true);
    expect(isWorkerResponse({ type: 'attachment', requestId: 1, file: new Blob([]) })).toBe(true);
    expect(isWorkerResponse({ type: 'attachment', requestId: 1, file: 'https://example.test/' })).toBe(false);
    expect(isWorkerResponse({ type: 'policy', requestId: 1, policy: {}, fileText: '{}' })).toBe(true);
    expect(isWorkerResponse({ type: 'policy', requestId: 1, policy: {} })).toBe(false);
    expect(isWorkerResponse({ type: 'spec-scan', requestId: 1, result: {} })).toBe(true);
    expect(isWorkerResponse({ type: 'unknown', requestId: 1 })).toBe(false);
  });
});

describe('the Worker client', () => {
  function fakeWorker() {
    const sent: WorkerRequest[] = [];
    let onMessage: (event: MessageEvent<unknown>) => void = () => undefined;
    let onError: (event: Event) => void = () => undefined;
    const port: WorkerPort = {
      postMessage: (message) => sent.push(message),
      addEventListener: (type: string, listener: unknown) => {
        if (type === 'message') onMessage = listener as typeof onMessage;
        else onError = listener as typeof onError;
      },
    };
    return {
      sent,
      client: new AnalyzerClient(port),
      answer: (data: unknown) => {
        onMessage({ data } as MessageEvent<unknown>);
      },
      crash: () => {
        onError(new Event('error'));
      },
    };
  }
  const scan = (requestId: number): WorkerRequest => ({ type: 'scan-spec', requestId, source: '' });

  it('gives every request its own answer, in whatever order they arrive', async () => {
    const { client, sent, answer } = fakeWorker();
    const first = client.call(scan);
    const second = client.call(scan);
    const [one, two] = sent.map((request) => request.requestId);
    answer({ type: 'spec-scan', requestId: two, result: { at: 2 } });
    answer({ type: 'nonsense', requestId: one });
    answer({ type: 'spec-scan', requestId: one, result: { at: 1 } });
    answer({ type: 'spec-scan', requestId: one, result: { at: 3 } });
    expect(await first).toMatchObject({ result: { at: 1 } });
    expect(await second).toMatchObject({ result: { at: 2 } });
  });

  it('answers everything with an error once the Worker has stopped', async () => {
    const { client, sent, crash } = fakeWorker();
    const waiting = client.call(scan);
    crash();
    const message = 'The analyzer stopped unexpectedly. Reload the page and try again.';
    expect(await waiting).toMatchObject({ type: 'error', error: { kind: 'internal', message } });
    expect(await client.call(scan)).toMatchObject({ type: 'error', error: { message } });
    expect(sent).toHaveLength(1);
  });

  it('keeps only the newest of several answers', async () => {
    const latest = new Latest();
    let finishSlow: (value: string) => void = () => undefined;
    const slow = latest.take(new Promise<string>((resolve) => (finishSlow = resolve)));
    const fast = latest.take(Promise.resolve('fast'));
    expect(await fast).toBe('fast');
    finishSlow('slow');
    expect(await slow).toBeNull();
  });
});

describe('addresses', () => {
  it('tell Spec Scan from the views of a report', () => {
    expect(['#/spec-scan', '#spec-scan', '#/spec-scan?x=1'].map(viewOf)).toEqual(['spec-scan', 'spec-scan', 'spec-scan']);
    expect(['', '#/overview', '#/tests?q=spec-scan', '#/spec-scanner'].map(viewOf)).toEqual(['report', 'report', 'report', 'report']);
  });
});

describe('policy fields', () => {
  /** A policy where every value differs from the default and from every other value. */
  const custom: Policy = {
    version: 1,
    failOn: { failedTests: 1, emptyRun: false, skippedWithoutReason: 2 },
    warnOn: { flakyTests: 3, retriedShare: 0.07, p95DurationMs: 4500 },
    compare: { failOn: { newFailures: 5 }, warnOn: { newFlaky: 6, p95RegressionPct: 7.5, p95RegressionMinMs: 800 } },
    limits: { minSampleForPercentiles: 9, maxReportBytes: 1_000_000 },
  };

  it('cover every value of a policy, with paths that core accepts', () => {
    for (const policy of [DEFAULT_POLICY, custom]) {
      const json = policyJson(valuesFromPolicy(policy));
      expect(JSON.parse(json)).toEqual(policy);
      expect(parsePolicy(json)).toEqual(policy);
    }
    expect(new Set(POLICY_FIELDS.map((field) => field.inputId)).size).toBe(POLICY_FIELDS.length);
  });

  it('turn an empty input into null, which core rejects with the path', () => {
    const values = valuesFromPolicy(DEFAULT_POLICY);
    values.set('pol-p95', null);
    expect(() => parsePolicy(policyJson(values))).toThrow('Invalid policy at $.warnOn.p95DurationMs: expected a number, found null.');
  });

  it('show the retried share as a percentage without float noise', () => {
    const retried = fieldForPath('$.warnOn.retriedShare');
    if (retried === undefined) throw new Error('no retried share field');
    expect(retried.kind).toBe('percent');
    expect(inputText(retried, 0.07)).toBe('7');
    expect(inputText(retried, 0.05)).toBe('5');
    expect(inputText(retried, 0.123)).toBe('12.3');
    expect(parseInput(retried, '7')).toBe(0.07);
    expect(parseInput(retried, '150')).toBe(1.5);
  });

  it('read number inputs strictly', () => {
    const failed = fieldForPath('$.failOn.failedTests');
    if (failed === undefined) throw new Error('no failed tests field');
    expect(parseInput(failed, ' 3 ')).toBe(3);
    expect(parseInput(failed, '')).toBeNull();
    expect(parseInput(failed, 'abc')).toBeNull();
    expect(parseInput(failed, '1e400')).toBeNull();
    expect(parseInput(failed, '-1')).toBe(-1);
    expect(inputText(failed, 30000)).toBe('30000');
    expect(inputText(failed, null)).toBe('');
  });

  it('find the field a core error points at', () => {
    expect(fieldForPath('$.compare.warnOn.p95RegressionMinMs')?.inputId).toBe('pol-p95-growth-ms');
    expect(fieldForPath('$.warnOn.slowTests')).toBeUndefined();
    expect(fieldForPath('$')).toBeUndefined();
  });
});

const GUIDES = readdirSync(new URL('../guides/', import.meta.url)).map((name) => `guides/${name}`);

const ICONS = `    <link rel="icon" type="image/png" sizes="96x96" href="/favicon.png" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
`;

describe('index.html', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const words = html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

  it('defaults to Night with the theme switch on', () => {
    expect(html).toMatch(/<html lang="en" data-theme="dark">/);
    expect(html).toMatch(/<button id="theme-switch"[^>]*role="switch"[^>]*aria-checked="true"/);
  });

  it('has no inline script, style element, or style attribute; JSON-LD is data', () => {
    for (const script of html.match(/<script\b[^>]*>/g) ?? []) expect(script).toMatch(/\bsrc="|^<script type="application\/ld\+json">$/);
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle=/i);
  });

  it('uses the favicon file for the tab icon and the header logo, with a PNG of it for search results', () => {
    expect(html).toContain(ICONS);
    expect(html).toMatch(/<img src="\/favicon.svg"/);
  });

  it('says first what to do, what TestDrift is, and that nothing leaves the page', () => {
    expect(words).toContain(
      'Open a Playwright report. See what to fix. TestDrift is a report viewer for Playwright tests. It groups failures by their cause, shows what changed since another run, finds flaky tests, and gives a PASS / WARN / FAIL verdict with the rules behind it. Nothing is uploaded: this page cannot make network requests.',
    );
    expect(words).toContain('The playwright-report folder, its index.html, a JSON report, or the ZIP file from your CI.');
  });

  it('shows in a search result what people look for: a Playwright report viewer online', () => {
    expect(html).toContain('<title>Playwright report viewer online: open HTML or ZIP · TestDrift</title>');
    expect(html).toMatch(
      /<meta\s+name="description"\s+content="Open a Playwright HTML report, JSON file or CI ZIP in your browser\. Failures grouped by cause, run comparison, flaky tests\. Nothing is uploaded\."/,
    );
  });

  it('tells search engines the name of the site, what it is, and who publishes it, without an offer or a rating', () => {
    const data: unknown = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? 'null');
    const publisher = { '@type': 'Organization', name: 'Sorevalo', url: 'https://sorevalo.com/' };
    const common = { name: 'TestDrift', url: 'https://testdrift.sorevalo.com/', publisher };
    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', ...common },
        { '@type': 'WebApplication', ...common, applicationCategory: 'DeveloperApplication' },
      ],
    });
    expect(JSON.stringify(data)).not.toMatch(/"(?:offers|price\w*|aggregateRating|review\w*)":/i);
    // What it says about TestDrift is also what the page says.
    const description = /"description": "A (report viewer for Playwright tests\. [^"]*)"/.exec(html)?.[1] ?? 'no description';
    expect(words).toContain(`TestDrift is a ${description}`);
  });

  it('accepts every form of a report in every report input, and only JSON for a policy', () => {
    const inputOf = (id: string): string => new RegExp(`<input id="${id}" type="file"[^>]*>`).exec(html)?.[0] ?? '';
    for (const id of ['file-report', 'file-baseline', 'file-history']) {
      expect(inputOf(id)).toContain('accept=".html,.htm,.json,.zip,text/html,application/json,application/zip" multiple');
    }
    expect(inputOf('folder-report')).toContain('webkitdirectory');
    expect(inputOf('file-policy')).toContain('accept=".json,application/json"');
  });

  it('shows how to use it on every run, with commands that copy exactly what they show', () => {
    const commands = [...html.matchAll(/<div class="command"><code>([^<]+)<\/code><button type="button" class="command-copy" data-copy="([^"]+)"/g)];
    expect(commands.map(([, shown]) => shown)).toEqual(["reporter: [['testdrift/reporter']]", 'npx testdrift report', 'npx testdrift check']);
    for (const [, shown, copied] of commands) expect(copied).toBe(shown);
  });

  it('has a labelled input for every policy field and no default-policy placeholder', () => {
    for (const field of POLICY_FIELDS) {
      const type = field.kind === 'boolean' ? 'checkbox' : 'number';
      expect(html).toMatch(new RegExp(`<label for="${field.inputId}">[^<]+</label\\s*>\\s*<input id="${field.inputId}"[^>]* type="${type}"`));
    }
    expect([...html.matchAll(/<fieldset class="field-group" disabled>/g)]).toHaveLength(5);
  });

  it('offers every bundled example', () => {
    expect([...html.matchAll(/data-sample="([^"]+)"/g)].map((match) => match[1])).toEqual([...SAMPLE_NAMES]);
  });

  it('labels Spec Scan as heuristic and names the ESLint plugin as authoritative', () => {
    const panel = /<section id="panel-spec"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(panel).toContain('<strong>Heuristic preview.</strong>');
    expect(panel.replace(/\s+/g, ' ')).toContain('<code>@sorevalo/eslint-plugin-testdrift</code> in your editor and CI is authoritative.');
  });

  it('has no price wording', () => {
    expect(html).not.toMatch(/\b(price|pricing|free|cost|euro|eur|usd|rsd)\b|€|\$/i);
  });

  it('has the one-line footer with only the legal links and the contact', () => {
    const footer = /<footer[\s\S]*<\/footer>/.exec(html)?.[0] ?? '';
    expect([...footer.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual(['/terms', '/privacy', 'mailto:support@sorevalo.com']);
    const legal = /<p class="legal">([\s\S]*?)<\/p>/.exec(footer)?.[1] ?? '';
    expect(legal.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).toBe('© 2026 TestDrift · Terms · Privacy · support@sorevalo.com');
    expect(footer).not.toMatch(/<button/);
  });
});

describe('static pages', () => {
  const read = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const index = read('index.html');
  const block = (html: string, tag: 'header' | 'footer'): string => new RegExp(`<${tag} class="site-${tag}">[\\s\\S]*?</${tag}>`).exec(html)?.[0] ?? '';
  const pages = { terms: read('terms.html'), privacy: read('privacy.html'), notFound: read('404.html') };
  const all = ['terms.html', 'privacy.html', '404.html', 'reporter.html', 'guides.html', ...GUIDES].map((name) => ({ name, html: read(name) }));

  it('share the header and footer of the analyzer, byte for byte', () => {
    expect(block(index, 'header')).not.toBe('');
    expect(block(index, 'footer')).not.toBe('');
    for (const { name, html } of all) {
      expect(block(html, 'header'), name).toBe(block(index, 'header'));
      expect(block(html, 'footer'), name).toBe(block(index, 'footer'));
    }
  });

  it('open in Night and load only the icons, the stylesheets, and the small page script', () => {
    for (const { name, html } of all) {
      expect(html, name).toContain(ICONS);
      expect(html, name).toMatch(/<html lang="en" data-theme="dark">/);
      expect([...html.matchAll(/<script\b[^>]*>/g)].map((match) => match[0]), name).toEqual(['<script type="module" src="/src/page.ts">']);
      expect(html).toContain('<link rel="stylesheet" href="/src/styles.css" />');
      expect(html).not.toMatch(/<style\b|\sstyle=/i);
    }
  });

  it('name the operator, city, country, and contact, with no placeholder', () => {
    for (const html of [pages.terms, pages.privacy]) {
      expect(html).toContain('Milan Ivanović');
      expect(html).toContain('Niš, Republic of Serbia');
      expect(html).toContain('<a href="mailto:support@sorevalo.com">support@sorevalo.com</a>');
      expect(html).not.toContain('[FILL IN');
    }
  });

  it('say in plain words that reports never leave the browser and no data is collected', () => {
    const privacy = pages.privacy.replace(/\s+/g, ' ');
    expect(privacy).toContain('The page cannot make network requests');
    expect(privacy).toContain('Your files and results are therefore never uploaded, and we never receive them.');
    expect(privacy).toContain('We collect no data through the analyzer.');
    expect(privacy).not.toMatch(/connect-src/);
  });

  it('keep the 404 page out of search results and link back to the analyzer', () => {
    expect(pages.notFound).toContain('<meta name="robots" content="noindex" />');
    expect(pages.notFound).toContain('<a href="/">Back to the analyzer</a>');
  });

  it('have no price wording outside the code examples of the guides', () => {
    for (const { name, html } of all) {
      const copy = name.startsWith('guides/') ? html.replace(/<pre\b[\s\S]*?<\/pre>/g, '') : html;
      expect(copy, name).not.toMatch(/\b(price|pricing|free|cost|euro|eur|usd|rsd)\b|€|\$/i);
    }
  });
});

describe('the guides and /reporter', () => {
  const read = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const list = read('guides.html');
  const articles = [...GUIDES, 'reporter.html'].map((name) => ({ name, html: read(name) }));

  it('are all on the list, and nothing else is', () => {
    const listed = [...(/<ul class="guide-list">[\s\S]*?<\/ul>/.exec(list)?.[0] ?? '').matchAll(/<a href="([^"]+)">/g)].map((match) => match[1]);
    expect(listed.sort()).toEqual(articles.map(({ name }) => `/${name.replace('.html', '')}`).sort());
  });

  it('say who checked them, with which version of Playwright, and when', () => {
    for (const { name, html } of articles) {
      expect(html, name).toMatch(/<p class="doc-meta">Milan Ivanović, Senior QA Engineer · Checked with Playwright \d+\.\d+\.\d+ · [A-Z][a-z]+ \d{1,2}, \d{4}<\/p>/);
    }
  });

  it('describe every picture and know its size, so that the text does not jump while it loads', () => {
    for (const { name, html } of articles) {
      const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? '';
      for (const [tag] of main.matchAll(/<img\b[^>]*>/g)) {
        const [, file = '', width, height, alt = ''] = /^<img src="\/(images\/[\w-]+\.png)" width="(\d+)" height="(\d+)" alt="([^"]+)" \/>$/.exec(tag) ?? [];
        const bytes = readFileSync(new URL(`../public/${file}`, import.meta.url));
        expect([String(bytes.readUInt32BE(16)), String(bytes.readUInt32BE(20))], `${name}: ${tag}`).toEqual([width, height]);
        expect(alt.length, `${name}: ${tag}`).toBeGreaterThan(40);
      }
    }
  });

  it('show the same picture of the report as the README', () => {
    const [site, readme] = ['../public/images/report-overview.png', '../../../docs/images/report-overview.png'].map((file) => readFileSync(new URL(file, import.meta.url)));
    expect(readme?.equals(site ?? Buffer.alloc(0))).toBe(true);
  });

  it('let the keyboard scroll what can be wider than a phone', () => {
    for (const { name, html } of articles) {
      for (const [tag] of html.matchAll(/<pre\b[^>]*>/g)) expect(tag, name).toBe('<pre tabindex="0">');
      for (const [tag] of html.matchAll(/<div class="guide-scroll"[^>]*>/g)) expect(tag, name).toMatch(/ role="region" aria-label(?:ledby)?="[^"]+" tabindex="0">$/);
    }
  });
});
