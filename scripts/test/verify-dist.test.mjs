// @ts-check
// scripts/verify-dist.mjs (AGENTS.md §8) on synthetic dist trees, and the
// committed _headers file against the verbatim block in AGENTS.md §8.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUDGETS,
  REQUIRED_FILES,
  checkAssets,
  checkBudgets,
  checkHeaders,
  checkHtml,
  checkJs,
  checkLinks,
  checkPlaceholders,
  verifyDist,
} from '../verify-dist.mjs';

const HEADERS = readFileSync(new URL('../../apps/web/public/_headers', import.meta.url), 'utf8');
const AGENTS = readFileSync(new URL('../../AGENTS.md', import.meta.url), 'utf8');

/**
 * @param {string} name
 * @param {string | Buffer} content
 */
function file(name, content) {
  return { name, bytes: Buffer.isBuffer(content) ? content : Buffer.from(content) };
}

const PAGE = `<!doctype html>
<html lang="en" data-theme="dark">
  <head>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <script type="module" crossorigin src="/assets/index-a1.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-b2.css">
  </head>
  <body>
    <a href="/">Home</a> <a href="/terms">Terms</a> <a href="/privacy#top">Privacy</a>
    <a href="mailto:support@sorevalo.com">support@sorevalo.com</a> <a href="https://github.com/Sorevalo/testdrift">Source</a>
  </body>
</html>
`;

function goodDist() {
  return [
    file('_headers', HEADERS),
    ...['index.html', 'terms.html', 'privacy.html', '404.html'].map((name) => file(name, PAGE)),
    file('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    file('assets/index-a1.js', 'const evaluation = 1; document.createElement("p").textContent = String(evaluation);'),
    file('assets/index-b2.css', 'body { color: red; }'),
  ];
}

describe('_headers', () => {
  it('is the verbatim block from AGENTS.md §8', () => {
    const block = /\*\*`apps\/web\/public\/_headers` \(verbatim\):\*\*\n\n {2}```text\n([\s\S]*?)\n {2}```/.exec(AGENTS)?.[1];
    expect(block).toBeDefined();
    const expected = (block ?? '')
      .split('\n')
      .map((line) => line.replace(/^ {2}/, ''))
      .join('\n');
    expect(HEADERS).toBe(`${expected}\n`);
  });

  it('forbids connections and allows the module Worker', () => {
    expect(checkHeaders(HEADERS)).toEqual([]);
    expect(checkHeaders(HEADERS.replace("connect-src 'none'", "connect-src 'self'"))).toEqual(["_headers: missing connect-src 'none'"]);
    expect(checkHeaders(HEADERS.replace("worker-src 'self'; ", ''))).toEqual(["_headers: missing worker-src 'self'"]);
  });
});

describe('verifyDist', () => {
  it('accepts a complete, clean dist', () => {
    const { problems, sizes } = verifyDist(goodDist());
    expect(problems).toEqual([]);
    expect(sizes.indexHtml).toBe(Buffer.byteLength(PAGE));
  });

  it('requires every page, the favicon, and _headers', () => {
    expect(REQUIRED_FILES).toEqual(['_headers', 'index.html', 'terms.html', 'privacy.html', '404.html', 'favicon.svg']);
    const { problems } = verifyDist(goodDist().filter((entry) => entry.name !== 'privacy.html' && entry.name !== '_headers'));
    expect(problems).toContain('missing _headers');
    expect(problems).toContain('missing privacy.html');
    // The links to /privacy no longer resolve either.
    expect(problems).toContain('index.html: <a href="/privacy#top"> does not resolve to a file in dist');
  });

  it('rejects placeholders unless ALLOW_PLACEHOLDERS is set', () => {
    const dist = [...goodDist().filter((entry) => entry.name !== 'terms.html'), file('terms.html', PAGE.replace('Terms</a>', 'Terms</a> [FILL IN: city]'))];
    expect(verifyDist(dist).problems).toEqual(['terms.html: contains a [FILL IN placeholder']);
    expect(verifyDist(dist, { allowPlaceholders: true }).problems).toEqual([]);
    expect(checkPlaceholders('a.js', 'const x = "[FILL IN";')).toEqual(['a.js: contains a [FILL IN placeholder']);
  });
});

describe('checkHtml', () => {
  it('rejects inline script and style in every form', () => {
    expect(checkHtml('a.html', '<script>alert(1)</script>')).toEqual(['a.html: inline <script> without src']);
    expect(checkHtml('a.html', '<script type="module">import "./x.js";</script>')).toEqual(['a.html: inline <script> without src']);
    expect(checkHtml('a.html', '<style>p { color: red }</style>')).toEqual(['a.html: <style> element']);
    expect(checkHtml('a.html', '<p style="color: red">x</p>')).toEqual(['a.html: style= attribute on <p>']);
    expect(checkHtml('a.html', '<button onclick="go()">x</button>')).toEqual(['a.html: inline event handler onclick= on <button>']);
    expect(checkHtml('a.html', '<a href="javascript:go()">x</a>')).toEqual(['a.html: javascript: URL in href= on <a>']);
    expect(checkHtml('a.html', '<script type="module" src="/assets/a.js"></script>')).toEqual([]);
  });

  it('ignores markup inside comments', () => {
    expect(checkHtml('a.html', '<!-- <script>alert(1)</script> --><p>ok</p>')).toEqual([]);
  });

  it('accepts JSON-LD only when "<" is escaped', () => {
    expect(checkHtml('a.html', '<script type="application/ld+json">{"name":"a\\u003cb"}</script>')).toEqual([]);
    expect(checkHtml('a.html', '<script type="application/ld+json">{"name":"a<b"}</script>')).toEqual(['a.html: JSON-LD must escape "<" as \\u003c']);
  });

  it('rejects price wording and allows "zero-dependency"', () => {
    expect(checkHtml('a.html', '<p>A zero-dependency analyzer.</p>')).toEqual([]);
    for (const copy of ['dependency-free', 'Pricing', 'no cost', 'EUR', '€5', '$5', 'in usd', 'RSD']) {
      expect(checkHtml('a.html', `<p>${copy}</p>`), copy).toHaveLength(1);
    }
    expect(checkHtml('a.html', '<p>European</p>')).toEqual([]);
  });

  it('keeps CSP directive names out of the page copy', () => {
    expect(checkHtml('a.html', '<p>The Content-Security-Policy forbids connections.</p>')).toEqual([]);
    expect(checkHtml('a.html', "<p>connect-src 'none'</p>")).toEqual(['a.html: CSP directive name "connect-src" in page copy']);
  });
});

describe('checkLinks', () => {
  const files = new Set(['index.html', 'terms.html', 'favicon.svg', 'assets/a.js']);

  it('accepts root-relative clean URLs to existing files and skips external links', () => {
    const html = '<a href="/">a</a><a href="/terms">b</a><img src="/favicon.svg"><script src="/assets/a.js"></script><a href="#x">c</a><a href="mailto:a@b.c">d</a><a href="https://sorevalo.com">e</a>';
    expect(checkLinks('index.html', html, files)).toEqual([]);
  });

  it('rejects .html links, missing targets, relative links, and other schemes', () => {
    expect(checkLinks('index.html', '<a href="/terms.html">x</a>', files)).toEqual(['index.html: <a href="/terms.html"> must use the clean URL /terms']);
    expect(checkLinks('index.html', '<a href="/index.html">x</a>', files)).toEqual(['index.html: <a href="/index.html"> must use the clean URL /index']);
    expect(checkLinks('index.html', '<a href="/privacy">x</a>', files)).toEqual(['index.html: <a href="/privacy"> does not resolve to a file in dist']);
    expect(checkLinks('index.html', '<img src="favicon.svg">', files)).toEqual([
      'index.html: <img src="favicon.svg"> is not root-relative (404.html is served at any depth)',
    ]);
    expect(checkLinks('index.html', '<a href="http://sorevalo.com">x</a>', files)).toEqual([
      'index.html: <a href="http://sorevalo.com"> uses a scheme other than https: or mailto:',
    ]);
    expect(checkLinks('index.html', '<img src="data:image/png;base64,AA">', files)).toHaveLength(1);
  });
});

describe('checkJs', () => {
  it('matches forbidden APIs as tokens, not as parts of names', () => {
    expect(checkJs('a.js', 'const evaluation = prefetch; e.styles = 1; x.styleSheet;')).toEqual([]);
    expect(checkJs('a.js', 'eval("1")')).toEqual(['a.js: forbidden API eval()']);
    expect(checkJs('a.js', 'await fetch(url)')).toEqual(['a.js: forbidden API fetch()']);
    expect(checkJs('a.js', 'el.innerHTML = s')).toEqual(['a.js: forbidden API innerHTML']);
    expect(checkJs('a.js', 'el.style.color = "red"')).toEqual(['a.js: forbidden API .style']);
    expect(checkJs('a.js', 'el.setAttribute("style", s)')).toEqual(['a.js: forbidden API setAttribute("style")']);
    expect(checkJs('a.js', 'new Function("return 1")')).toEqual(['a.js: forbidden API new Function()']);
    expect(checkJs('a.js', 'localStorage.x = 1; navigator.sendBeacon(u)')).toEqual(['a.js: forbidden API sendBeacon', 'a.js: forbidden API localStorage']);
  });

  it('lets an explicit allow-list entry through for its file only', () => {
    const allowList = [{ file: /^assets\/worker-[\w-]+\.js$/, id: 'eval()', reason: 'test' }];
    expect(checkJs('assets/worker-x1.js', 'eval(1)', allowList)).toEqual([]);
    expect(checkJs('assets/index-x1.js', 'eval(1)', allowList)).toEqual(['assets/index-x1.js: forbidden API eval()']);
  });
});

describe('checkAssets', () => {
  it('rejects anything that the page would request later', () => {
    expect(checkAssets(new Set(['index.html', 'favicon.svg', 'assets/index-1.js', 'assets/index-1.css']))).toEqual([]);
    expect(checkAssets(new Set(['assets/shot-1.png', 'assets/report-1.json', 'assets/index-1.js'])).map((problem) => problem.split(':')[0])).toEqual(['assets/shot-1.png', 'assets/report-1.json']);
  });
});

describe('checkBudgets', () => {
  it('measures index.html raw, JS and CSS gzipped, and every file', () => {
    // Incompressible bytes from a fixed xorshift sequence, so gzip cannot shrink them below the budget.
    const random = Buffer.alloc(BUDGETS.jsGzipBytes + 1000);
    let state = 0x9e3779b9;
    for (let index = 0; index < random.length; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      random[index] = state & 0xff;
    }
    const { problems } = checkBudgets([
      file('index.html', 'x'.repeat(BUDGETS.indexHtmlBytes + 1)),
      file('assets/a.js', random),
      file('assets/b.css', random),
      file('assets/big.svg', Buffer.alloc(BUDGETS.fileBytes + 1)),
    ]);
    expect(problems).toHaveLength(4);
    expect(problems[0]).toMatch(/^index\.html is 30001 bytes \(budget 30000\)$/);
    expect(problems[1]).toMatch(/^JavaScript is \d+ bytes gzip \(budget 150000\)$/);
    expect(problems[2]).toMatch(/^CSS is \d+ bytes gzip \(budget 12000\)$/);
    expect(problems[3]).toBe('assets/big.svg is 500001 bytes (budget 500000 per file)');
  });
});
