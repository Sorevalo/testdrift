// The Tests view: a searchable list on the left, the open test on the right.
import type { ReportModel, TestStatus, TestView } from '@sorevalo/testdrift-core';
import { copyButton } from './clipboard.js';
import type { ViewerContext } from './context.js';
import { DetailPane } from './detail.js';
import { h, icon, plural } from './dom.js';
import { rerunText } from './issue.js';
import { appendLazily, chip, empty, linkButton, statusIcon, statusMark } from './parts.js';
import { filterTests, parseQuery, searchText, withField } from './query.js';
import { GROUPINGS, type Grouping, type Route } from './route.js';
import { CHANGE_WORD, STATUS_ORDER, STATUS_WORD, duration } from './text.js';

const GROUPING_WORD: Readonly<Record<Grouping, string>> = { status: 'Status', problem: 'Problem', file: 'File', project: 'Project', tag: 'Tag', none: 'None' };

export interface TestGroup {
  readonly key: string;
  readonly label: string;
  readonly tests: readonly number[];
}

/** Splits tests into the groups of the list. A test with several tags appears under each. */
export function groupTests(model: ReportModel, tests: readonly number[], grouping: Grouping): TestGroup[] {
  if (grouping === 'none') return tests.length === 0 ? [] : [{ key: 'all', label: '', tests }];
  const groups = new Map<string, { label: string; rank: number; tests: number[] }>();
  const add = (key: string, label: string, rank: number, index: number): void => {
    const group = groups.get(key) ?? { label, rank, tests: [] };
    group.tests.push(index);
    groups.set(key, group);
  };
  for (const index of tests) {
    const test = model.tests[index];
    if (test === undefined) continue;
    // Groups that hold failures come first.
    const rank = STATUS_ORDER.indexOf(test.status);
    if (grouping === 'status') add(test.status, STATUS_WORD[test.status], rank, index);
    else if (grouping === 'file') add(test.file, test.file, 0, index);
    else if (grouping === 'project') add(test.project, test.project === '' ? 'No project' : test.project, 0, index);
    else if (grouping === 'problem') {
      const problem = test.problem === null ? undefined : model.problems[test.problem];
      if (problem === undefined) add('', 'No problem', Number.MAX_SAFE_INTEGER, index);
      else add(problem.id, problem.title, test.problem ?? 0, index);
    } else if (test.tags.length === 0) add('', 'No tag', Number.MAX_SAFE_INTEGER, index);
    else for (const tag of new Set(test.tags)) add(tag, `@${tag}`, 0, index);
  }
  return [...groups].sort(([a, first], [b, second]) => first.rank - second.rank || (a < b ? -1 : a > b ? 1 : 0)).map(([key, { label, tests: members }]) => ({ key, label, tests: members }));
}

/** Failures of one problem stay together; the rest keeps the order of the model. */
function defaultOrder(model: ReportModel, tests: readonly number[]): number[] {
  const rank = (index: number): number => {
    const test = model.tests[index];
    return test === undefined ? 0 : STATUS_ORDER.indexOf(test.status) * 1e6 + (test.problem ?? 0);
  };
  return [...tests].sort((a, b) => rank(a) - rank(b) || a - b);
}

function bySlowest(model: ReportModel, tests: readonly number[]): number[] {
  return [...tests].sort((a, b) => (model.tests[b]?.latencyMs ?? -1) - (model.tests[a]?.latencyMs ?? -1) || a - b);
}

/** `checkout › pays` with the describe part set back. */
export function titleNodes(title: string): (Node | string)[] {
  const at = title.lastIndexOf(' › ');
  return at === -1 ? [title] : [h('span', { class: 'title-path', text: title.slice(0, at + 3) }), title.slice(at + 3)];
}

export class TestsView {
  readonly element: HTMLElement;
  readonly #context: ViewerContext;
  readonly #texts: readonly string[];
  readonly #list = h('div', { class: 'test-list', attrs: { id: 'test-list' } });
  readonly #summary = h('p', { class: 'list-summary', attrs: { 'aria-live': 'polite' } });
  readonly #search: HTMLInputElement;
  readonly #statusButtons = new Map<TestStatus, HTMLButtonElement>();
  readonly #grouping: HTMLSelectElement;
  readonly #slowest: HTMLButtonElement;
  readonly #copyFailed: HTMLButtonElement;
  readonly #detail: DetailPane;
  /** Shown tests in list order, for the keyboard and the next / previous buttons. */
  #order: readonly number[] = [];
  #rows = new Map<number, HTMLElement>();
  #listKey = '';
  #matching: readonly number[] = [];

  constructor(context: ViewerContext) {
    this.#context = context;
    const { model, go } = context;
    this.#texts = model.tests.map(searchText);
    this.#search = h('input', {
      class: 'search-input',
      attrs: { id: 'test-search', type: 'search', placeholder: 'Search titles, errors, files, @tags', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Search tests', 'aria-describedby': 'search-help' },
      on: {
        input: () => {
          go({ query: this.#search.value });
        },
      },
    });
    for (const status of STATUS_ORDER) {
      const button = h(
        'button',
        {
          class: `filter filter-${status}`,
          attrs: { type: 'button', 'aria-pressed': 'false', disabled: model.counts[status] === 0 },
          on: {
            click: () => {
              const on = button.getAttribute('aria-pressed') === 'true';
              go({ query: withField(context.route().query, 'status', on ? null : status) });
            },
          },
        },
        statusMark(status),
        h('span', { class: 'filter-count', text: String(model.counts[status]) }),
      );
      button.setAttribute('aria-label', `${STATUS_WORD[status]}: ${String(model.counts[status])}`);
      this.#statusButtons.set(status, button);
    }
    const groupings = GROUPINGS.filter((grouping) => (grouping === 'problem' ? model.problems.length > 0 : grouping === 'project' ? model.run.projects.length > 1 : grouping === 'tag' ? model.tests.some((test) => test.tags.length > 0) : true));
    this.#grouping = h(
      'select',
      {
        attrs: { id: 'test-grouping' },
        on: {
          change: () => {
            go({ group: GROUPINGS.find((grouping) => grouping === this.#grouping.value) ?? 'status' });
          },
        },
      },
      ...groupings.map((grouping) => h('option', { text: GROUPING_WORD[grouping], attrs: { value: grouping } })),
    );
    this.#slowest = h('button', { class: 'toggle', text: 'Slowest first', attrs: { type: 'button', 'aria-pressed': 'false' }, on: { click: () => { go({ sort: context.route().sort === 'slowest' ? 'default' : 'slowest' }); } } });
    this.#copyFailed = copyButton('Copy command', () => rerunText(this.#matching.map((index) => model.tests[index]).filter((test) => test !== undefined)), { class: 'link', icon: 'play', title: 'Copies a command that runs exactly the tests in this list' });
    this.#detail = new DetailPane(context, {
      step: (direction) => {
        this.step(direction);
      },
      position: (index) => ({ at: this.#order.indexOf(index), of: this.#order.length }),
    });
    this.element = h(
      'div',
      { class: 'tests' },
      h(
        'div',
        { class: 'tests-list-pane' },
        h(
          'div',
          { class: 'list-tools' },
          h('div', { class: 'search' }, icon('search'), this.#search, h('kbd', { text: '/', attrs: { 'aria-hidden': 'true' } })),
          h('p', { class: 'sr-only', attrs: { id: 'search-help' }, text: 'Free words search titles, errors, files, projects, and tags. Fields narrow the result: status:failed, project:name, file:name, tag:name, is:retried. A minus sign excludes.' }),
          h('div', { class: 'filters', attrs: { role: 'group', 'aria-label': 'Filter by status' } }, ...this.#statusButtons.values()),
          h('div', { class: 'list-options' }, h('label', {}, 'Group by', this.#grouping), this.#slowest),
        ),
        h('div', { class: 'list-status' }, this.#summary, this.#copyFailed),
        this.#list,
      ),
      this.#detail.element,
    );
  }

  render(route: Route): void {
    const { model } = this.#context;
    if (document.activeElement !== this.#search || this.#search.value === '') this.#search.value = route.query;
    const terms = parseQuery(route.query);
    const statuses = terms.filter((term) => term.field === 'status' && !term.exclude).map((term) => term.value);
    for (const [status, button] of this.#statusButtons) button.setAttribute('aria-pressed', String(statuses.includes(status)));
    this.#grouping.value = route.group;
    this.#slowest.setAttribute('aria-pressed', String(route.sort === 'slowest'));

    const key = JSON.stringify([route.query, route.group, route.sort]);
    if (key !== this.#listKey) {
      this.#listKey = key;
      this.#matching = filterTests(model, terms, this.#texts);
      this.#renderList(route);
    }
    const selected = route.test === null ? -1 : model.tests.findIndex((test) => test.id === route.test);
    this.element.classList.toggle('has-selection', selected !== -1);
    this.#mark(selected);
    this.#detail.show(selected === -1 ? null : selected);
  }

  focusSearch(): void {
    this.#search.focus();
    this.#search.select();
  }

  /** Opens the next or previous test of the list. */
  step(direction: 1 | -1): void {
    const { model, route, go } = this.#context;
    if (this.#order.length === 0) return;
    const at = this.#order.findIndex((index) => model.tests[index]?.id === route().test);
    const next = at === -1 ? (direction === 1 ? 0 : this.#order.length - 1) : Math.min(this.#order.length - 1, Math.max(0, at + direction));
    const target = this.#order[next];
    if (target !== undefined) go({ test: model.tests[target]?.id ?? null });
  }

  #mark(selected: number): void {
    for (const [index, row] of this.#rows) {
      if (index === selected) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
    this.#rows.get(selected)?.scrollIntoView({ block: 'nearest' });
  }

  #row(index: number): HTMLElement {
    const { model, go } = this.#context;
    const test = model.tests[index];
    if (test === undefined) return h('li');
    const note = test.status === 'passed' ? null : test.note;
    const button = h(
      'button',
      {
        class: 'test-row',
        attrs: { type: 'button' },
        on: {
          click: () => {
            go({ test: test.id });
          },
        },
      },
      statusIcon(test.status),
      h(
        'span',
        { class: 'test-text' },
        h('span', { class: 'test-title' }, ...titleNodes(test.title)),
        note === null ? null : h('span', { class: 'test-note', text: note }),
        h('span', { class: 'test-place', text: [`${test.file}${test.line === null ? '' : `:${String(test.line)}`}`, test.project].filter((part) => part !== '').join('  ·  ') }),
      ),
      h('span', { class: 'test-side' }, h('span', { class: 'test-time', text: duration(test.latencyMs) }), test.change === 'new-failure' || test.change === 'new-flaky' ? chip('New', 'failed', CHANGE_WORD[test.change]) : null),
    );
    if (this.#context.route().test === test.id) button.setAttribute('aria-current', 'true');
    this.#rows.set(index, button);
    return h('li', {}, button);
  }

  #renderList(route: Route): void {
    const { model, go } = this.#context;
    const sort = route.sort === 'slowest' ? bySlowest : defaultOrder;
    const groups = groupTests(model, sort(model, this.#matching), route.group);
    this.#order = [...new Set(groups.flatMap((group) => group.tests))];
    this.#rows = new Map();
    const problemTerm = parseQuery(route.query).find((term) => term.field === 'problem' && !term.exclude);
    const problem = problemTerm === undefined ? undefined : model.problems.find((entry) => entry.id === problemTerm.value);
    this.#summary.textContent =
      problem !== undefined ? `Problem: ${problem.title}` : route.query === '' ? plural(model.tests.length, 'test') : `${String(this.#matching.length)} of ${plural(model.tests.length, 'test')}`;
    this.#copyFailed.hidden = this.#matching.length === 0 || this.#matching.length === model.tests.length;
    this.#list.replaceChildren();
    if (problem !== undefined) this.#list.append(linkButton('Show all tests', () => { go({ query: '', group: 'status' }); }, 'link list-reset'));
    if (this.#order.length === 0) {
      this.#list.append(
        model.tests.length === 0
          ? empty('No tests in this report', 'Check the test filter (--grep, --project, --shard) and the test directory.')
          : empty('No test matches', 'Remove a word or a filter to see more.', linkButton('Clear the search', () => { go({ query: '' }); }, 'button')),
      );
      return;
    }
    const manyPassed = route.query === '' && route.group === 'status' && model.counts.failed + model.counts.flaky > 0;
    for (const group of groups) {
      const items = h('ul', { class: 'test-rows' });
      if (group.label === '') {
        appendLazily(items, group.tests, (index) => this.#row(index));
        this.#list.append(items);
        continue;
      }
      // With something to fix, the passed tests wait behind their heading.
      const open = !(manyPassed && group.key === 'passed');
      const section = h('details', { class: 'test-group', attrs: { open } }, h('summary', {}, icon('chevron'), h('span', { class: 'group-label', text: group.label }), h('span', { class: 'group-count', text: String(group.tests.length) })), items);
      let filled = false;
      const fill = (): void => {
        if (filled) return;
        filled = true;
        appendLazily(items, group.tests, (index) => this.#row(index));
      };
      if (open) fill();
      else section.addEventListener('toggle', fill, { once: true });
      this.#list.append(section);
    }
  }

  /** Used by the keyboard help. */
  static readonly keys: readonly (readonly [string, string])[] = [
    ['/', 'Search'],
    ['j  k', 'Next and previous test'],
    ['f', 'Failed tests'],
    ['c', 'Copy the re-run command'],
    ['1 – 5', 'Switch views'],
    ['Esc', 'Close the test'],
    ['?', 'This help'],
  ];
}

export function testById(model: ReportModel, id: string | null): TestView | undefined {
  return id === null ? undefined : model.tests.find((test) => test.id === id);
}
