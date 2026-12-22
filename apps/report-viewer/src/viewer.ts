// The report: run facts on top, then one of five views. Holds the current
// route, wires tabs and keys, and rebuilds views only when they are shown.
import type { ReportModel } from '@sorevalo/testdrift-core';
import type { ReportHost, ViewerContext } from './context.js';
import { h, icon, plural, type Child } from './dom.js';
import { renderOverview } from './overview.js';
import { chip, empty } from './parts.js';
import { HOME, TABS, formatRoute, isReportAddress, parseRoute, type Route, type Tab } from './route.js';
import { TestsView, testById } from './tests.js';
import { duration, localTime } from './text.js';
import { renderTimeline } from './timeline.js';
import { renderChanges, renderHistory } from './trends.js';

export interface ViewerOptions {
  /** Keep the route in the address bar, so reloads and links work. */
  readonly routing: boolean;
  /** Shown in the Changes view without a baseline. */
  readonly noBaseline?: () => HTMLElement;
  /** Shown in the History view without earlier runs. */
  readonly noHistory?: () => HTMLElement;
  /** Placed next to the title, for example to open another report. */
  readonly actions?: () => Child[];
  /** Added to the facts below the title, for example the name of the baseline. */
  readonly facts?: () => Child[];
  /** `h2` while the page around the report has a main heading of its own (default: `h1`). */
  readonly titleTag?: () => 'h1' | 'h2';
}

const TAB_WORD: Readonly<Record<Tab, string>> = { overview: 'Overview', tests: 'Tests', timeline: 'Timeline', changes: 'Changes', history: 'History' };

/** Index of the tab a key moves to, or null for keys the tab list ignores. */
export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowRight') return (current + 1) % count;
  if (key === 'ArrowLeft') return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  return key === 'End' ? count - 1 : null;
}

/** Facts about the run, in one line. */
export function runFacts(model: ReportModel): string[] {
  const { run } = model;
  const facts = [
    run.startMs === null ? null : localTime(run.startMs),
    duration(run.wallMs),
    run.projects.length === 0 ? null : run.projects.length > 4 ? plural(run.projects.length, 'project') : run.projects.join(', '),
    run.workers === null ? null : plural(run.workers, 'worker'),
    run.shard === null ? null : `shard ${run.shard}`,
    run.reports > 1 ? `${String(run.reports)} reports joined` : null,
    run.branch === null ? null : run.branch,
    run.commit === null ? null : `${run.commit}${run.commitSubject === null ? '' : ` ${run.commitSubject}`}`,
    run.playwrightVersion === null ? null : `Playwright ${run.playwrightVersion}`,
  ];
  return facts.filter((fact) => fact !== null);
}

/** Some browsers refuse history changes for local files; the view still changes. */
function pushAddress(address: string): void {
  try {
    history.pushState(null, '', address);
  } catch {
    // See above.
  }
}

function replaceAddress(address: string): void {
  try {
    history.replaceState(null, '', address);
  } catch {
    // See above.
  }
}

export class ReportViewer {
  readonly element = h('div', { class: 'report' });
  readonly #host: ReportHost;
  readonly #options: ViewerOptions;
  #model: ReportModel;
  #route: Route = HOME;
  #context: ViewerContext;
  #tabs = new Map<Tab, HTMLButtonElement>();
  #panels = new Map<Tab, HTMLElement>();
  #tests: TestsView | null = null;
  readonly #onHash = (): void => {
    // Addresses of other parts of the page leave the report where it is.
    if (isReportAddress(location.hash)) this.#apply(parseRoute(location.hash));
  };
  readonly #onKey = (event: KeyboardEvent): void => {
    this.#key(event);
  };

  constructor(model: ReportModel, host: ReportHost, options: ViewerOptions) {
    this.#model = model;
    this.#host = host;
    this.#options = options;
    this.#context = this.#createContext();
    if (options.routing) {
      this.#route = parseRoute(location.hash);
      window.addEventListener('hashchange', this.#onHash);
    }
    document.addEventListener('keydown', this.#onKey);
    this.#build();
  }

  /** Shows another model, for example after the policy changed, and keeps the place. */
  update(model: ReportModel): void {
    this.#model = model;
    if (testById(model, this.#route.test) === undefined) this.#route = { ...this.#route, test: null };
    this.#context = this.#createContext();
    this.#build();
  }

  /** Returns to the first screen, for a new report. */
  reset(model: ReportModel): void {
    this.#route = HOME;
    if (this.#options.routing) replaceAddress(formatRoute(HOME));
    this.update(model);
  }

  /** The address of the current place, for a link that leads back to it. */
  get address(): string {
    return formatRoute(this.#route);
  }

  go(route: Partial<Route>): void {
    const next = { ...this.#route, ...route };
    if (formatRoute(next) === formatRoute(this.#route)) return;
    // Typing and stepping replace the current entry; changing the view adds one.
    const newEntry = next.tab !== this.#route.tab;
    if (this.#options.routing) {
      if (newEntry) pushAddress(formatRoute(next));
      else replaceAddress(formatRoute(next));
    }
    this.#apply(next);
  }

  destroy(): void {
    window.removeEventListener('hashchange', this.#onHash);
    document.removeEventListener('keydown', this.#onKey);
    this.element.remove();
  }

  #createContext(): ViewerContext {
    return {
      model: this.#model,
      host: this.#host,
      route: () => this.#route,
      go: (route) => {
        this.go(route);
      },
    };
  }

  #build(): void {
    const model = this.#model;
    this.#tests = null;
    this.#tabs = new Map();
    this.#panels = new Map();
    const counts: Readonly<Record<Tab, Child>> = {
      overview: null,
      tests: h('span', { class: 'tab-count', text: String(model.counts.total) }),
      timeline: null,
      changes: model.changes === null ? null : h('span', { class: 'tab-count', text: String(model.changes.rows.length) }),
      history: model.history === null ? null : h('span', { class: 'tab-count', text: String(model.history.runs.length) }),
    };
    const tablist = h('div', { class: 'tabs', attrs: { role: 'tablist', 'aria-label': 'Report views' } });
    TABS.forEach((tab, index) => {
      const button = h(
        'button',
        {
          class: 'tab',
          attrs: { type: 'button', role: 'tab', id: `view-tab-${tab}`, 'aria-controls': `view-${tab}` },
          on: {
            click: () => {
              this.go({ tab });
            },
          },
        },
        TAB_WORD[tab],
        counts[tab],
      );
      button.addEventListener('keydown', (event) => {
        const next = nextTabIndex(event.key, index, TABS.length);
        const target = next === null ? undefined : TABS[next];
        if (target === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        this.go({ tab: target });
        this.#tabs.get(target)?.focus();
      });
      this.#tabs.set(tab, button);
      this.#panels.set(tab, h('div', { class: `panel panel-${tab}`, attrs: { role: 'tabpanel', id: `view-${tab}`, 'aria-labelledby': `view-tab-${tab}`, tabindex: 0 } }));
      tablist.append(button);
    });
    const { run } = model;
    const links = [
      run.pullRequestUrl === null ? null : h('a', { text: run.pullRequestTitle ?? 'Pull request', attrs: { href: run.pullRequestUrl, rel: 'noreferrer', target: '_blank' } }),
      run.buildUrl === null ? null : h('a', { text: 'CI build', attrs: { href: run.buildUrl, rel: 'noreferrer', target: '_blank' } }),
    ];
    const parts = [
      h(
        'header',
        { class: 'run-head' },
        h(
          'div',
          { class: 'run-head-text' },
          h('div', { class: 'run-title' }, chip(model.verdict, model.verdict === 'PASS' ? 'passed' : model.verdict === 'WARN' ? 'flaky' : 'failed'), h(this.#options.titleTag?.() ?? 'h1', { text: model.title })),
          h('p', { class: 'run-facts' }, ...runFacts(model).map((fact) => h('span', { text: fact })), ...links, ...(this.#options.facts?.() ?? [])),
        ),
        this.#options.actions === undefined ? null : h('div', { class: 'run-actions' }, ...this.#options.actions()),
      ),
      run.missingShards.length === 0
        ? null
        : h('p', { class: 'run-warning', attrs: { role: 'note' } }, icon('flaky'), `This run is not complete: ${run.missingShards.length === 1 ? 'shard' : 'shards'} ${run.missingShards.join(', ')} ${run.missingShards.length === 1 ? 'has' : 'have'} no report here.`),
      tablist,
      ...this.#panels.values(),
    ];
    this.element.replaceChildren(...parts.filter((part) => part !== null));
    this.#show();
  }

  #apply(route: Route): void {
    const before = this.#route.tab;
    this.#route = route;
    this.#show();
    if (route.tab !== before) this.element.scrollIntoView({ block: 'start' });
  }

  #show(): void {
    const { tab } = this.#route;
    this.element.dataset.view = tab;
    for (const [name, button] of this.#tabs) {
      const on = name === tab;
      button.setAttribute('aria-selected', String(on));
      button.tabIndex = on ? 0 : -1;
      const panel = this.#panels.get(name);
      if (panel !== undefined) panel.hidden = !on;
    }
    const panel = this.#panels.get(tab);
    if (panel === undefined) return;
    if (tab === 'tests') {
      if (this.#tests === null) {
        this.#tests = new TestsView(this.#context);
        panel.replaceChildren(this.#tests.element);
      }
      this.#tests.render(this.#route);
      return;
    }
    // The other views depend on the model only, so they are built once.
    if (panel.childElementCount > 0) return;
    const noBaseline = this.#options.noBaseline ?? (() => h('div', { class: 'card' }, empty('No baseline', 'Create this report with --baseline <report of the main branch> to see what changed.')));
    const noHistory = this.#options.noHistory ?? (() => h('div', { class: 'card' }, empty('No history yet', 'Create this report with --history <file> on every run to see which tests drift.')));
    panel.append(tab === 'overview' ? renderOverview(this.#context) : tab === 'timeline' ? renderTimeline(this.#context) : tab === 'changes' ? renderChanges(this.#context, noBaseline) : renderHistory(this.#context, noHistory));
  }

  #key(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !this.element.isConnected || this.element.closest('[hidden]') !== null) return;
    if (document.querySelector('dialog[open]') !== null) return;
    const { target } = event;
    if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]') !== null) {
      // Escape leaves the search box, so the other keys work again.
      if (event.key === 'Escape') target.blur();
      return;
    }
    const tab = TABS[Number(event.key) - 1];
    if (tab !== undefined) this.go({ tab });
    else if (event.key === '/') {
      this.go({ tab: 'tests' });
      this.#tests?.focusSearch();
    } else if (event.key === 'j' || event.key === 'k') {
      this.go({ tab: 'tests' });
      this.#tests?.step(event.key === 'j' ? 1 : -1);
    } else if (event.key === 'f') this.go({ tab: 'tests', query: 'status:failed', group: 'status', sort: 'default', test: null });
    else if (event.key === 'c') document.getElementById(this.#route.tab === 'tests' ? 'copy-rerun' : 'copy-summary')?.click();
    else if (event.key === 'Escape' && this.#route.test !== null) this.go({ test: null });
    else if (event.key === '?') this.#help();
    else return;
    event.preventDefault();
  }

  #help(): void {
    const dialog = h('dialog', { class: 'help', attrs: { 'aria-label': 'Keyboard shortcuts' } });
    dialog.append(
      h('h2', { text: 'Keyboard shortcuts' }),
      h('dl', {}, ...TestsView.keys.map(([keys, word]) => h('div', {}, h('dt', {}, ...keys.split(/\s{2,}/).map((key) => h('kbd', { text: key }))), h('dd', { text: word })))),
      h('button', { class: 'button', text: 'Close', attrs: { type: 'button' }, on: { click: () => { dialog.close(); } } }),
    );
    dialog.addEventListener('close', () => {
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
  }
}
