// @ts-check
// scripts/verify-dist.mjs (AGENTS.md §8) on synthetic dist trees, and the
// committed _headers file against the verbatim block in AGENTS.md §8.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGE_RULES, visibleHtml } from '../lib/pages.mjs';
import { renderSitemap } from '../sitemap.mjs';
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

/**
 * A page with everything that a search result and the preview of a shared link need.
 * @param {string} address
 * @param {string} title
 */
function page(address, title) {
  return `<!doctype html>
<html lang="en" data-theme="dark">
  <head>
    <title>${title} · TestDrift</title>
    <meta name="description" content="All about ${title}." />
    <link rel="canonical" href="https://testdrift.sorevalo.com${address}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="TestDrift" />
    <meta property="og:title" content="${title} · TestDrift" />
    <meta property="og:description" content="All about ${title}." />
    <meta property="og:url" content="https://testdrift.sorevalo.com${address}" />
    <meta property="og:image" content="https://testdrift.sorevalo.com/og.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="A report" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" type="image/png" sizes="96x96" href="/favicon.png" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <script type="module" crossorigin src="/assets/index-a1.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-b2.css">
  </head>
  <body>
    <main>
      <h1>${title}</h1>
      <p>${'Words that are there without a script. '.repeat(6)}</p>
    </main>
    <a href="/">Home</a> <a href="/guides">Guides</a> <a href="/reporter">Reporter</a> <a href="/terms">Terms</a> <a href="/privacy#top">Privacy</a>
    <a href="mailto:support@sorevalo.com">support@sorevalo.com</a> <a href="https://github.com/Sorevalo/testdrift">Source</a>
  </body>
</html>
`;
}

const NOT_FOUND = '<!doctype html><html lang="en"><head><title>Page not found</title><meta name="robots" content="noindex" /></head><body><a href="/">Home</a></body></html>';

/**
 * The first bytes of a PNG file, up to its size.
 * @param {number} width
 * @param {number} height
 */
function png(width, height) {
  const header = Buffer.from('\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\0\0\0\0\0', 'latin1');
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
}

/**
 * A complete site. Its sitemap knows the given pages, so a changed page only
 * has the problem that the change causes.
 * @param {Record<string, string>} [changed] pages by file name
 */
function goodDist(changed = {}) {
  const pages = Object.entries({
    'index.html': page('/', 'Open a report'),
    'terms.html': page('/terms', 'Terms'),
    'privacy.html': page('/privacy', 'Privacy'),
    'reporter.html': page('/reporter', 'Reporter'),
    'guides.html': page('/guides', 'Guides'),
    '404.html': NOT_FOUND,
    ...changed,
  }).map(([name, html]) => ({ name, html }));
  return [
    file('_headers', HEADERS),
    ...pages.map(({ name, html }) => file(name, html)),
    file('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    file('favicon.png', png(96, 96)),
    file('og.png', png(1200, 630)),
    file('robots.txt', 'User-agent: *\nAllow: /\n\nSitemap: https://testdrift.sorevalo.com/sitemap.xml\n'),
    file('sitemap.xml', renderSitemap(pages, '', '2026-12-23')),
    file('assets/index-a1.js', 'const evaluation = 1; document.createElement("p").textContent = String(evaluation);'),
    file('assets/index-b2.css', 'body { color: red; }'),
  ];
}

/**
 * The same site with another content for one file.
 * @param {string} name
 * @param {(text: string) => string | Buffer} change
 */
function distWith(name, change) {
  return goodDist().map((entry) => (entry.name === name ? file(name, change(entry.bytes.toString('utf8'))) : entry));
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
    expect(sizes.indexHtml).toBe(Buffer.byteLength(page('/', 'Open a report')));
  });

  it('requires every page, the icons, the files for search engines and shared links, and _headers', () => {
    expect(REQUIRED_FILES).toEqual([
      '_headers',
      'index.html',
      'terms.html',
      'privacy.html',
      'reporter.html',
      'guides.html',
      '404.html',
      'favicon.svg',
      'favicon.png',
      'og.png',
      'robots.txt',
      'sitemap.xml',
    ]);
    const { problems } = verifyDist(goodDist().filter((entry) => entry.name !== 'privacy.html' && entry.name !== '_headers'));
    expect(problems).toContain('missing _headers');
    expect(problems).toContain('missing privacy.html');
    // The links to /privacy no longer resolve either.
    expect(problems).toContain('index.html: <a href="/privacy#top"> does not resolve to a file in dist');
  });

  it('rejects placeholders unless ALLOW_PLACEHOLDERS is set', () => {
    const dist = distWith('terms.html', (html) => html.replace('Terms</a>', 'Terms</a> [FILL IN: city]'));
    expect(verifyDist(dist).problems).toEqual(['terms.html: contains a [FILL IN placeholder']);
    expect(verifyDist(dist, { allowPlaceholders: true }).problems).toEqual([]);
    expect(checkPlaceholders('a.js', 'const x = "[FILL IN";')).toEqual(['a.js: contains a [FILL IN placeholder']);
  });
});

describe('pages that people can find and share', () => {
  /** @param {(html: string) => string} change */
  const problemsOfTerms = (change) => verifyDist(goodDist({ 'terms.html': change(page('/terms', 'Terms')) })).problems;
  /** @param {string} name */
  const withoutMeta = (name) => (/** @type {string} */ html) => html.replace(new RegExp(` *<meta (?:name|property)="${name}"[^>]*>\\n`), '');

  it('need their content in the HTML, not in a script', () => {
    const shell = problemsOfTerms((html) => html.replace(/<main>[\s\S]*<\/main>/, '<main><div id="root"></div></main>'));
    expect(shell).toEqual([
      'terms.html: needs exactly one visible <h1>',
      'terms.html: <main> has 0 characters of text without JavaScript, at least 200 are needed',
    ]);
    const hidden = problemsOfTerms((html) => html.replace('<main>', '<main><div hidden>').replace('</main>', '</div></main>'));
    expect(hidden).toEqual(shell);
  });

  it('need one main heading; one in a hidden part of the page does not count', () => {
    expect(problemsOfTerms((html) => html.replace(/<h1>.*<\/h1>/, ''))).toEqual(['terms.html: needs exactly one visible <h1>']);
    expect(problemsOfTerms((html) => html.replace('</h1>', '</h1><h1>Again</h1>'))).toEqual(['terms.html: needs exactly one visible <h1>']);
    expect(problemsOfTerms((html) => html.replace('</h1>', '</h1><section hidden><div><h1>Another view</h1></div></section>'))).toEqual([]);
  });

  it('need a title of their own that fits and names the site', () => {
    /** @param {string} title */
    const titled = (title) => problemsOfTerms((html) => html.replaceAll('Terms · TestDrift', title));
    expect(titled('')).toContain('terms.html: needs exactly one <title>');
    expect(titled('Terms')).toEqual(['terms.html: the title does not name TestDrift']);
    expect(titled(`${'x'.repeat(PAGE_RULES.titleCharacters - 'TestDrift'.length)}TestDrift`)).toEqual([]);
    expect(titled(`${'x'.repeat(PAGE_RULES.titleCharacters - 'TestDrift'.length + 1)}TestDrift`)).toEqual(['terms.html: the title has 71 characters, at most 70 are shown']);
    expect(titled('Open a report · TestDrift')).toEqual(['terms.html: has the title of index.html']);
    expect(problemsOfTerms((html) => html.replace(/<title>.*<\/title>/, ''))).toContain('terms.html: needs exactly one <title>');
  });

  it('need a description of their own that fits', () => {
    /** @param {string} description */
    const described = (description) => problemsOfTerms((html) => html.replaceAll('All about Terms.', description));
    expect(described('')).toContain('terms.html: needs exactly one description');
    expect(described('x'.repeat(PAGE_RULES.descriptionCharacters))).toEqual([]);
    expect(described('x'.repeat(PAGE_RULES.descriptionCharacters + 1))).toEqual(['terms.html: the description has 156 characters, at most 155 are shown']);
    expect(described('All about Open a report.')).toEqual(['terms.html: has the description of index.html']);
    expect(problemsOfTerms(withoutMeta('description'))).toContain('terms.html: needs exactly one description');
  });

  it('need their own clean address as the canonical one', () => {
    const expected = ['terms.html: needs exactly one canonical address: https://testdrift.sorevalo.com/terms'];
    expect(problemsOfTerms((html) => html.replace(/<link rel="canonical"[^>]*>/, ''))).toEqual(expected);
    for (const address of ['https://testdrift.sorevalo.com/', 'https://testdrift.sorevalo.com/terms.html', '/terms']) {
      expect(problemsOfTerms((html) => html.replace('rel="canonical" href="https://testdrift.sorevalo.com/terms"', `rel="canonical" href="${address}"`)), address).toEqual(expected);
    }
  });

  it.each(['og:type', 'og:site_name', 'og:title', 'og:description', 'og:url', 'og:image', 'og:image:width', 'og:image:height', 'og:image:alt', 'twitter:card'])(
    'need %s',
    (name) => {
      expect(problemsOfTerms(withoutMeta(name))).toEqual([`terms.html: needs exactly one ${name}`]);
    },
  );

  it('say the same in a shared link as in a search result', () => {
    expect(problemsOfTerms((html) => html.replace('og:title" content="Terms', 'og:title" content="Old terms'))).toEqual([
      'terms.html: og:title is "Old terms · TestDrift", expected "Terms · TestDrift"',
    ]);
    expect(problemsOfTerms((html) => html.replace('og:url" content="https://testdrift.sorevalo.com/terms', 'og:url" content="https://testdrift.sorevalo.com/'))).toEqual([
      'terms.html: og:url is "https://testdrift.sorevalo.com/", expected "https://testdrift.sorevalo.com/terms"',
    ]);
  });

  it('need a picture of 1200x630 that the site serves', () => {
    for (const picture of ['/og.png', 'og.png', 'https://example.com/og.png', 'https://testdrift.sorevalo.com/favicon.svg', 'https://testdrift.sorevalo.com/missing.png']) {
      expect(problemsOfTerms((html) => html.replace('https://testdrift.sorevalo.com/og.png', picture)), picture).toEqual([
        `terms.html: og:image "${picture}" is not a 1200x630 PNG file of this site`,
      ]);
    }
    const problems = verifyDist(distWith('og.png', () => png(630, 1200))).problems;
    expect(problems.map((problem) => problem.split(':')[0]).sort()).toEqual(['guides.html', 'index.html', 'privacy.html', 'reporter.html', 'terms.html']);
  });

  it('need a link from another page', () => {
    const alone = page('/alone', 'Alone');
    expect(verifyDist(goodDist({ 'alone.html': alone })).problems).toEqual(['alone.html: no other page links to /alone']);
    // A link from itself or from the 404 page does not help anybody to find it.
    const link = '<a href="/alone">Alone</a></body>';
    const found = { 'alone.html': alone.replace('</body>', link), '404.html': NOT_FOUND.replace('</body>', link) };
    expect(verifyDist(goodDist(found)).problems).toEqual(['alone.html: no other page links to /alone']);
    expect(verifyDist(goodDist({ 'alone.html': alone, 'terms.html': page('/terms', 'Terms').replace('</body>', link) })).problems).toEqual([]);
  });

  it('may be in a folder, with the folder in their address', () => {
    const guide = page('/guides/open', 'Open');
    const list = page('/guides', 'Guides').replace('</main>', '<a href="/guides/open">Open</a></main>');
    expect(verifyDist(goodDist({ 'guides.html': list, 'guides/open.html': guide })).problems).toEqual([]);
    expect(verifyDist(goodDist({ 'guides.html': list, 'guides/open.html': guide.replace('rel="canonical" href="https://testdrift.sorevalo.com/guides/open"', 'rel="canonical" href="https://testdrift.sorevalo.com/open"') })).problems).toEqual([
      'guides/open.html: needs exactly one canonical address: https://testdrift.sorevalo.com/guides/open',
    ]);
  });

  it('may not be kept out of search results, except the 404 page', () => {
    expect(problemsOfTerms((html) => html.replace('</head>', '<meta name="robots" content="noindex, follow" /></head>'))).toContain('terms.html: noindex keeps the page out of search results');
    expect(verifyDist(goodDist({ '404.html': NOT_FOUND.replace(/<meta name="robots"[^>]*>/, '') })).problems).toContain('404.html: needs noindex');
  });

  it('have a place in the sitemap, with the date of their last change', () => {
    /** @param {(xml: string) => string} change */
    const problems = (change) => verifyDist(distWith('sitemap.xml', change)).problems;
    expect(problems((xml) => xml.replace(/ {2}<url>\s*<loc>[^<]*\/terms<\/loc>[\s\S]*?<\/url>\n/, ''))).toEqual(['sitemap.xml: /terms is missing; run "npm run sitemap"']);
    for (const date of ['', '23.12.2026', '2026-13-01', '2026-12-32']) {
      expect(problems((xml) => xml.replace('/terms</loc>\n    <lastmod>2026-12-23', `/terms</loc>\n    <lastmod>${date}`)), date).toEqual(['sitemap.xml: /terms has no date of its last change']);
    }
    expect(problems((xml) => xml.replace('</urlset>', '<url><loc>https://testdrift.sorevalo.com/old</loc><lastmod>2026-12-23</lastmod></url></urlset>'))).toEqual([
      'sitemap.xml: https://testdrift.sorevalo.com/old is not a page of the site',
    ]);
  });

  it('may not change without a new date in the sitemap', () => {
    const stale = ['sitemap.xml: /terms has changed since 2026-12-23; run "npm run sitemap"'];
    expect(verifyDist(distWith('terms.html', (html) => html.replace('Words', 'New words'))).problems).toEqual(stale);
    expect(verifyDist(distWith('terms.html', (html) => html.replaceAll('All about', 'More about'))).problems).toEqual(stale);
    // The header and other markup do not count as a change.
    expect(verifyDist(distWith('terms.html', (html) => html.replace('<main>', '<main class="wide">').replace('Home</a>', 'Start</a>'))).problems).toEqual([]);
  });

  it('show the same date as the sitemap', () => {
    /** @param {string} date */
    const terms = (date) => page('/terms', 'Terms').replace('</h1>', `</h1><p class="doc-meta">Last updated: ${date}</p>`);
    const dist = goodDist({ 'terms.html': terms('December 5, 2026') });
    expect(verifyDist(dist).problems).toEqual([]);
    expect(dist.find((entry) => entry.name === 'sitemap.xml')?.bytes.toString()).toContain('/terms</loc>\n    <lastmod>2026-12-05<');
    const other = dist.map((entry) => (entry.name === 'terms.html' ? file(entry.name, terms('November 30, 2026')) : entry));
    expect(verifyDist(other).problems).toEqual(['sitemap.xml: /terms has the date 2026-12-05, but the page shows 2026-11-30; run "npm run sitemap"']);
  });

  it('have an icon that Google can show next to a search result', () => {
    for (const icon of [png(48, 48), png(96, 64), '<svg xmlns="http://www.w3.org/2000/svg"></svg>']) {
      expect(verifyDist(distWith('favicon.png', () => icon)).problems).toEqual(['favicon.png: is not a 96x96 PNG file']);
    }
  });

  it('can be read by every crawler', () => {
    expect(verifyDist(distWith('robots.txt', () => 'User-agent: *\nAllow: /\n')).problems).toEqual(['robots.txt: missing "Sitemap: https://testdrift.sorevalo.com/sitemap.xml"']);
    expect(verifyDist(distWith('robots.txt', (text) => text.replace('Allow: /', 'Disallow: /'))).problems).toEqual([
      'robots.txt: Disallow would hide pages, scripts, or styles from search engines',
    ]);
    // An empty Disallow allows everything.
    expect(verifyDist(distWith('robots.txt', (text) => text.replace('Allow: /', 'Disallow:'))).problems).toEqual([]);
  });

  it('are read as a browser shows them before any script has run', () => {
    expect(visibleHtml('<p>a</p><div hidden><div>b</div>c</div><p>d</p>')).toBe('<p>a</p><p>d</p>');
    expect(visibleHtml('<input type="file" hidden><p>a</p><!-- b --><script type="application/ld+json">{}</script>')).toBe('<p>a</p>');
  });
});

describe('npm run sitemap', () => {
  const pages = [
    { name: 'terms.html', html: page('/terms', 'Terms') },
    { name: 'index.html', html: page('/', 'Open a report') },
    { name: '404.html', html: NOT_FOUND },
  ];
  const first = renderSitemap(pages, '', '2026-12-21');

  it('lists every page except the 404 page, in a fixed order', () => {
    expect([...first.matchAll(/<loc>([^<]*)<\/loc>\s*<lastmod>([^<]*)</g)].map((match) => match.slice(1))).toEqual([
      ['https://testdrift.sorevalo.com/', '2026-12-21'],
      ['https://testdrift.sorevalo.com/terms', '2026-12-21'],
    ]);
  });

  it('keeps the date of a page until its content changes', () => {
    expect(renderSitemap(pages, first, '2027-01-05')).toBe(first);
    const edited = pages.map((entry) => (entry.name === 'terms.html' ? { ...entry, html: entry.html.replace('Words', 'New words') } : entry));
    const next = renderSitemap(edited, first, '2027-01-05');
    expect([...next.matchAll(/<lastmod>([^<]*)</g)].map((match) => match[1])).toEqual(['2026-12-21', '2027-01-05']);
  });

  describe('for a page that shows a date', () => {
    /**
     * @param {string} date
     * @param {string} [words]
     */
    const dated = (date, words = 'Words') => [
      { name: 'terms.html', html: page('/terms', 'Terms').replace('</h1>', `</h1><p class="doc-meta">Last updated: ${date}</p>`).replace('Words', words) },
    ];
    const before = renderSitemap(dated('December 17, 2026'), '', '2026-12-23');
    /** @param {string} xml */
    const dateIn = (xml) => /<lastmod>([^<]*)</.exec(xml)?.[1];

    it('takes that date, also when only the date was corrected', () => {
      expect(dateIn(before)).toBe('2026-12-17');
      expect(dateIn(renderSitemap(dated('December 22, 2026'), before, '2027-01-05'))).toBe('2026-12-22');
    });

    it('refuses a changed page that still shows its old date', () => {
      expect(() => renderSitemap(dated('December 17, 2026', 'New words'), before, '2027-01-05')).toThrow(
        "the content has changed, so write today's date (2027-01-05) on the page first: terms.html (shows 2026-12-17)",
      );
      expect(dateIn(renderSitemap(dated('January 5, 2027', 'New words'), before, '2027-01-05'))).toBe('2027-01-05');
      // A second change on the same day.
      const today = renderSitemap(dated('January 5, 2027', 'New words'), before, '2027-01-05');
      expect(dateIn(renderSitemap(dated('January 5, 2027', 'Newer words'), today, '2027-01-05'))).toBe('2027-01-05');
    });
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
    expect(checkHtml('a.html', '<script type="application/ld+json">{"name":"a",}</script>')).toEqual(['a.html: JSON-LD is not valid JSON']);
  });

  it('rejects price wording and allows "zero-dependency"', () => {
    expect(checkHtml('a.html', '<p>A zero-dependency analyzer.</p>')).toEqual([]);
    for (const copy of ['dependency-free', 'Pricing', 'no cost', 'EUR', '€5', '$5', 'in usd', 'RSD']) {
      expect(checkHtml('a.html', `<p>${copy}</p>`), copy).toHaveLength(1);
    }
    expect(checkHtml('a.html', '<p>European</p>')).toEqual([]);
  });

  it('lets the code examples of the guides, and nothing else, hold what the copy may not', () => {
    const example = '<pre tabindex="0"><code>if: ${{ !cancelled() }}\nscript-src \'self\'</code></pre>';
    expect(checkHtml('guides/a.html', `<p>A workflow:</p>${example}`)).toEqual([]);
    expect(checkHtml('guides/a.html', `${example}<p>It is free.</p>${example}`)).toEqual(['guides/a.html: price wording "free"']);
    expect(checkHtml('guides/a.html', '<p><code>${{ github.run_id }}</code></p>')).toEqual(['guides/a.html: price wording "$"']);
    expect(checkHtml('guides/a.html', `<img src="/images/a.png" alt="script-src">${example}`)).toEqual(['guides/a.html: CSP directive name "script-src" in page copy']);
    for (const name of ['index.html', 'reporter.html', 'guides.html']) {
      expect(checkHtml(name, example), name).toEqual([`${name}: price wording "$"`, `${name}: CSP directive name "script-src" in page copy`]);
    }
  });

  it('rejects pictures that load after the page', () => {
    expect(checkHtml('guides/a.html', '<img src="/images/a.png" alt="" loading="lazy">')).toEqual([
      'guides/a.html: loading="lazy" on <img>, but nothing may be requested after the page has loaded',
    ]);
    expect(checkHtml('guides/a.html', '<img src="/images/a.png" alt="" loading="eager">')).toEqual([]);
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
