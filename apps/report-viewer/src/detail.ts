// One test in full: what failed, the code, what the page looked like, and
// the steps that led there.
import type { AttachmentView, AttemptView, ErrorView, StepView, TestDetails, TestView } from '@sorevalo/testdrift-core';
import { ansiNodes } from './ansi.js';
import { copyButton } from './clipboard.js';
import type { ViewerContext } from './context.js';
import { h, icon, plural, s, type Child } from './dom.js';
import { issueText, mainAttempt, promptText, rerunText } from './issue.js';
import { chip, empty, linkButton, statusIcon } from './parts.js';
import { CHANGE_WORD, KIND_WORD, STATUS_WORD, duration, localTime, percent } from './text.js';
import { outcomeStrip } from './trends.js';

const HOOKS = /^(?:Before|After) Hooks$|^Worker Cleanup$/;
const TWINS_SHOWN = 6;

interface Navigation {
  readonly step: (direction: 1 | -1) => void;
  readonly position: (index: number) => { readonly at: number; readonly of: number };
}

function attemptName(index: number): string {
  return index === 0 ? 'First run' : `Retry ${String(index)}`;
}

function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'detail-section' }, h('h3', { text: title }), ...children);
}

/** A section that opens on demand. */
function fold(title: string, open: boolean, ...children: Child[]): HTMLElement {
  return h('details', { class: 'fold', attrs: { open } }, h('summary', {}, icon('chevron'), h('span', { text: title })), ...children);
}

function codeFrame(error: ErrorView): HTMLElement | null {
  if (error.frame.length === 0) return null;
  const column = error.frame.find((line) => line.number === null)?.text.indexOf('^') ?? -1;
  const rows = error.frame.flatMap((line) => {
    if (line.number === null) return [];
    return [
      h(
        'li',
        { class: line.marked ? 'is-marked' : '' },
        h('span', { class: 'line-number', text: String(line.number) }),
        // The caret of Playwright's code frame becomes a mark on the character itself.
        line.marked && column >= 0 && column < line.text.length
          ? h('code', {}, line.text.slice(0, column), h('mark', { text: /^\w+|^./.exec(line.text.slice(column))?.[0] ?? '' }), line.text.slice(column + (/^\w+|^./.exec(line.text.slice(column))?.[0].length ?? 0)))
          : h('code', { text: line.text }),
      ),
    ];
  });
  return h('figure', { class: 'code' }, error.location === null ? null : h('figcaption', { text: error.location }), h('ol', { attrs: { tabindex: 0, 'aria-label': 'Code around the failing line' } }, ...rows));
}

/** The coloured line `Expected: …` of the message, without its label. */
function valueNodes(error: ErrorView, field: 'Expected' | 'Received', fallback: string): (Node | string)[] {
  const line = error.body.split('\n').find((candidate) => candidate.startsWith(field));
  const at = line?.indexOf(':') ?? -1;
  return line === undefined || at === -1 ? [fallback] : ansiNodes(line.slice(at + 1).trim());
}

function errorCard(error: ErrorView): HTMLElement {
  const compared = error.expected !== null || error.received !== null;
  const rows: Child[] = [
    error.locator === null ? null : h('div', { class: 'fact' }, h('dt', { text: 'Locator' }), h('dd', {}, h('code', { text: error.locator }))),
    error.expected === null ? null : h('div', { class: 'fact fact-expected' }, h('dt', { text: 'Expected' }), h('dd', {}, h('code', {}, ...valueNodes(error, 'Expected', error.expected)))),
    error.received === null ? null : h('div', { class: 'fact fact-received' }, h('dt', { text: 'Received' }), h('dd', {}, h('code', {}, ...valueNodes(error, 'Received', error.received)))),
  ];
  // A deep difference is only readable in full.
  const fullOpen = !compared && error.body.includes('\n');
  return h(
    'section',
    { class: 'error-card' },
    h('div', { class: 'error-head' }, chip(KIND_WORD[error.kind], 'failed'), h('p', { class: 'error-headline', text: error.headline })),
    rows.some((row) => row !== null) ? h('dl', { class: 'facts' }, ...rows) : null,
    codeFrame(error),
    fold('Full message', fullOpen, h('pre', { class: 'message', attrs: { tabindex: 0 } }, ...ansiNodes(error.body))),
    error.callLog.length === 0 ? null : fold('Call log', false, h('pre', { class: 'message', attrs: { tabindex: 0 }, text: error.callLog.join('\n') })),
    error.stack.length < 2 ? null : fold('Stack', false, h('pre', { class: 'message', attrs: { tabindex: 0 }, text: error.stack.join('\n') })),
  );
}

function zoom(url: string, name: string): void {
  const dialog = h('dialog', { class: 'zoom', attrs: { 'aria-label': name } });
  const close = h('button', { class: 'icon-button zoom-close', attrs: { type: 'button', 'aria-label': 'Close' }, on: { click: () => { dialog.close(); } } }, icon('close'));
  const picture = h('img', { attrs: { src: url, alt: name } });
  dialog.append(close, picture);
  dialog.addEventListener('click', (event) => {
    if (event.target !== close) dialog.close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
}

/** Screenshot comparisons attach `<name>-expected.png`, `-actual.png`, and `-diff.png`. */
export function snapshotSets(attachments: readonly AttachmentView[]): { readonly name: string; readonly images: ReadonlyMap<string, AttachmentView> }[] {
  const sets = new Map<string, Map<string, AttachmentView>>();
  for (const attachment of attachments) {
    const match = attachment.kind === 'image' ? /^(.*)-(expected|actual|diff|previous)(\.\w+)?$/.exec(attachment.name) : null;
    if (match === null) continue;
    const [, name = '', role = ''] = match;
    const set = sets.get(name) ?? new Map<string, AttachmentView>();
    set.set(role, attachment);
    sets.set(name, set);
  }
  return [...sets].filter(([, images]) => images.size > 1).map(([name, images]) => ({ name, images }));
}

export class DetailPane {
  readonly element = h('div', { class: 'detail-pane', attrs: { id: 'test-detail' } });
  readonly #context: ViewerContext;
  readonly #navigation: Navigation;
  #shown: number | null | undefined;
  /** Guards against an answer that arrives after another test was opened. */
  #request = 0;

  constructor(context: ViewerContext, navigation: Navigation) {
    this.#context = context;
    this.#navigation = navigation;
  }

  show(index: number | null): void {
    if (index === this.#shown) return;
    this.#shown = index;
    this.#request += 1;
    const request = this.#request;
    if (index === null) {
      this.element.replaceChildren(this.#nothing());
      return;
    }
    const test = this.#context.model.tests[index];
    if (test === undefined) return;
    this.element.setAttribute('aria-busy', 'true');
    this.#context.host.details(index).then(
      (details) => {
        if (request !== this.#request) return;
        this.element.setAttribute('aria-busy', 'false');
        this.#render(index, test, details, mainAttempt(details));
        this.element.scrollTop = 0;
      },
      () => {
        if (request !== this.#request) return;
        this.element.setAttribute('aria-busy', 'false');
        this.element.replaceChildren(empty('This test could not be loaded', 'The report file may be damaged. Create it again.'));
      },
    );
  }

  #nothing(): HTMLElement {
    const { failed, flaky } = this.#context.model.counts;
    // The list starts with what needs attention, so its first test is the one to open.
    return failed + flaky === 0
      ? empty('Pick a test', 'Its steps, attachments, and console output open here.')
      : empty('Pick a test', 'Its error, code, screenshots, and steps open here.', linkButton('Open the first failure', () => { this.#navigation.step(1); }, 'button'));
  }

  #render(index: number, test: TestView, details: TestDetails, attemptIndex: number): void {
    const { model, go } = this.#context;
    const broken = test.status === 'failed' || test.status === 'flaky';
    const attempt = details.attempts[attemptIndex];
    const { at, of } = this.#navigation.position(index);
    const trend = model.history?.trends.find((entry) => entry.test === index);
    const place = `${test.file}${test.line === null ? '' : `:${String(test.line)}`}`;
    const head = h(
      'header',
      { class: 'detail-head' },
      h(
        'div',
        { class: 'detail-nav' },
        h('button', { class: 'icon-button back-button', attrs: { type: 'button', 'aria-label': 'Back to the list' }, on: { click: () => { go({ test: null }); } } }, icon('back'), h('span', { text: 'All tests' })),
        at === -1 ? null : h('span', { class: 'detail-position', text: `${String(at + 1)} of ${String(of)}` }),
        h('button', { class: 'icon-button is-up', attrs: { type: 'button', 'aria-label': 'Previous test', title: 'Previous test (k)', disabled: at <= 0 }, on: { click: () => { this.#navigation.step(-1); } } }, icon('chevron')),
        h('button', { class: 'icon-button is-down', attrs: { type: 'button', 'aria-label': 'Next test', title: 'Next test (j)', disabled: at === of - 1 }, on: { click: () => { this.#navigation.step(1); } } }, icon('chevron')),
      ),
      h('h2', { class: 'detail-title' }, statusIcon(test.status), h('span', { text: test.title })),
      h(
        'p',
        { class: 'detail-meta' },
        h('code', { text: place }),
        test.project === '' ? null : chip(test.project),
        ...test.tags.map((tag) => h('button', { class: 'chip chip-tag', text: `@${tag}`, attrs: { type: 'button', title: `Show tests tagged @${tag}` }, on: { click: () => { go({ query: `@${tag}`, group: 'status' }); } } })),
        test.change === null ? null : chip(CHANGE_WORD[test.change], test.change === 'new-failure' || test.change === 'still-failing' ? 'failed' : test.change === 'fixed' || test.change === 'faster' ? 'passed' : 'flaky'),
      ),
      trend === undefined || model.history === null
        ? null
        : h('p', { class: 'detail-trend' }, outcomeStrip(trend.outcomes), h('span', { text: trend.flakeRate > 0 ? `Unstable in ${percent(trend.flakeRate)} of runs` : `Failed in ${String(trend.failed)} of ${plural(trend.executed, 'run')}` })),
      h(
        'div',
        { class: 'detail-actions' },
        copyButton('Re-run command', () => rerunText([test]), { icon: 'play', title: rerunText([test]), id: 'copy-rerun' }),
        broken ? copyButton('Bug report', () => issueText(model, test, details, attemptIndex), { title: 'Markdown for Jira, GitHub, or Azure Boards', id: 'copy-issue' }) : null,
        broken ? copyButton('AI prompt', () => promptText(model, test, details, attemptIndex), { title: 'The error, code, steps, and page snapshot for an AI assistant', id: 'copy-prompt' }) : null,
        this.#context.host.linkable ? copyButton('Link', () => location.href, { icon: 'link', title: 'A link to this test in this report', id: 'copy-link' }) : null,
      ),
    );

    const body: Child[] = [];
    if (test.status === 'skipped') body.push(h('p', { class: 'skip-note' }, statusIcon('skipped'), test.note ?? ''));
    if (details.attempts.length > 1) body.push(this.#attemptTabs(index, test, details, attemptIndex));
    if (attempt !== undefined) body.push(...this.#attempt(attempt));
    const notes = details.annotations.filter((annotation) => annotation.type !== 'skip' && annotation.type !== 'fixme');
    if (notes.length > 0) body.push(section('Annotations', h('dl', { class: 'facts' }, ...notes.map((note) => h('div', { class: 'fact' }, h('dt', { text: note.type }), h('dd', { text: note.description ?? '' }))))));
    body.push(this.#twins(index, test));
    this.element.replaceChildren(head, h('div', { class: 'detail-body' }, ...body));
  }

  #attemptTabs(index: number, test: TestView, details: TestDetails, selected: number): HTMLElement {
    return h(
      'div',
      { class: 'attempts', attrs: { role: 'group', 'aria-label': 'Attempts' } },
      ...details.attempts.map((attempt, attemptIndex) =>
        h(
          'button',
          {
            class: 'attempt',
            attrs: { type: 'button', 'aria-pressed': attemptIndex === selected ? 'true' : 'false' },
            on: {
              click: () => {
                this.#render(index, test, details, attemptIndex);
              },
            },
          },
          statusIcon(attempt.status === 'passed' ? 'passed' : attempt.status === 'skipped' ? 'skipped' : 'failed'),
          attemptName(attemptIndex),
          h('span', { class: 'attempt-time', text: duration(attempt.durationMs) }),
        ),
      ),
    );
  }

  #attempt(attempt: AttemptView): Child[] {
    const sets = snapshotSets(attempt.attachments);
    const inSets = new Set(sets.flatMap((set) => [...set.images.values()]));
    const media = attempt.attachments.filter((attachment) => (attachment.kind === 'image' || attachment.kind === 'video') && !inSets.has(attachment));
    const files = attempt.attachments.filter((attachment) => attachment.kind !== 'image' && attachment.kind !== 'video');
    const failedStep = attempt.steps.some((step) => step.failed);
    return [
      ...attempt.errors.map(errorCard),
      ...sets.map((set) => this.#snapshots(set.name, set.images)),
      media.length === 0 ? null : section(media.some((attachment) => attachment.kind === 'image') ? 'What the page looked like' : 'Video', h('div', { class: 'media' }, ...media.map((attachment) => this.#media(attachment)))),
      attempt.steps.length === 0 ? null : section('Steps', this.#steps(attempt.steps, Math.max(1, attempt.durationMs), failedStep)),
      attempt.stdout === '' && attempt.stderr === ''
        ? null
        : section(
            'Console output',
            attempt.stderr === '' ? null : h('pre', { class: 'message is-error', attrs: { tabindex: 0, 'aria-label': 'Standard error' } }, ...ansiNodes(attempt.stderr)),
            attempt.stdout === '' ? null : h('pre', { class: 'message', attrs: { tabindex: 0, 'aria-label': 'Standard output' } }, ...ansiNodes(attempt.stdout)),
          ),
      files.length === 0 ? null : section('Files', h('ul', { class: 'files' }, ...files.map((attachment) => this.#file(attachment)))),
      h('p', { class: 'attempt-facts', text: [attempt.startMs === null ? null : `Started ${localTime(attempt.startMs)}`, attempt.worker === null ? null : `worker ${String(attempt.worker)}`, `took ${duration(attempt.durationMs)}`].filter((part) => part !== null).join(' · ') }),
    ];
  }

  /** Fills a place once the host has an address for the attachment. */
  #withUrl(attachment: AttachmentView, holder: HTMLElement, show: (url: string) => Node): HTMLElement {
    this.#context.host.attachmentUrl(attachment).then(
      (url) => {
        holder.replaceChildren(url === null ? h('p', { class: 'missing-file', text: `${attachment.name}: ${this.#context.host.missingFileHint}` }) : show(url));
      },
      () => {
        holder.replaceChildren(h('p', { class: 'missing-file', text: `${attachment.name} could not be read.` }));
      },
    );
    return holder;
  }

  #media(attachment: AttachmentView): HTMLElement {
    return this.#withUrl(attachment, h('div', { class: `media-item is-${attachment.kind}` }), (url) =>
      attachment.kind === 'video'
        ? h('video', { attrs: { src: url, controls: true, preload: 'metadata', 'aria-label': attachment.name } })
        : h('button', { class: 'image-button', attrs: { type: 'button', 'aria-label': `Enlarge ${attachment.name}` }, on: { click: () => { zoom(url, attachment.name); } } }, h('img', { attrs: { src: url, alt: attachment.name, loading: 'lazy' } })),
    );
  }

  /** Expected, actual, and difference of a screenshot assertion, one at a time in the same place. */
  #snapshots(name: string, images: ReadonlyMap<string, AttachmentView>): HTMLElement {
    const roles = ['diff', 'actual', 'expected', 'previous'].filter((role) => images.has(role));
    const words: Readonly<Record<string, string>> = { diff: 'Difference', actual: 'Actual', expected: 'Expected', previous: 'Previous' };
    const stage = h('div', { class: 'media-item is-image' });
    const buttons = roles.map((role) =>
      h('button', { class: 'attempt', text: words[role] ?? role, attrs: { type: 'button', 'aria-pressed': 'false' }, on: { click: () => { select(role); } } }),
    );
    const select = (role: string): void => {
      const attachment = images.get(role);
      buttons.forEach((button, index) => {
        button.setAttribute('aria-pressed', String(roles[index] === role));
      });
      if (attachment !== undefined) this.#withUrl(attachment, stage, (url) => h('button', { class: 'image-button', attrs: { type: 'button', 'aria-label': `Enlarge ${attachment.name}` }, on: { click: () => { zoom(url, attachment.name); } } }, h('img', { attrs: { src: url, alt: attachment.name } })));
    };
    select(roles[0] ?? 'actual');
    return section(`Screenshot comparison: ${name}`, h('div', { class: 'attempts', attrs: { role: 'group', 'aria-label': 'Version' } }, ...buttons), stage);
  }

  #file(attachment: AttachmentView): HTMLElement {
    if (attachment.text !== null) return h('li', {}, fold(attachment.name, false, h('pre', { class: 'message', attrs: { tabindex: 0 }, text: attachment.text })));
    const holder = h('span', { class: 'file-link', text: attachment.name });
    this.#withUrl(attachment, holder, (url) => h('a', { text: attachment.name, attrs: { href: url, download: attachment.path?.split('/').pop() ?? attachment.name } }));
    const path = attachment.path;
    return h(
      'li',
      { class: 'file' },
      icon('file'),
      holder,
      attachment.kind === 'trace' && path !== null ? copyButton('Copy trace command', () => `npx playwright show-trace ${/^[\w./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`}`, { class: 'link', title: 'Opens the trace in Playwright’s trace viewer; run it in the folder of this report' }) : null,
    );
  }

  #steps(steps: readonly StepView[], totalMs: number, hasFailure: boolean): HTMLElement {
    const item = (step: StepView): HTMLElement => {
      const opensHere = step.failed;
      const offset = step.offsetMs === null ? null : Math.min(99, (step.offsetMs / totalMs) * 100);
      const row: Child[] = [
        h('span', { class: `step-mark ${step.failed ? 'is-failed' : step.skipped ? 'is-skipped' : ''}` }, icon(step.failed ? 'failed' : step.skipped ? 'skipped' : 'check')),
        h('span', { class: 'step-text' }, step.title, step.subtitle === null ? null : h('code', { text: step.subtitle }), step.count > 1 ? h('span', { class: 'step-count', text: `× ${String(step.count)}` }) : null, step.location === null ? null : h('span', { class: 'step-place', text: step.location })),
        offset === null
          ? null
          : s('svg', { class: `step-bar ${step.failed ? 'tone-failed' : ''}`, height: 6, 'aria-hidden': 'true', focusable: 'false' }, s('rect', { class: 'meter-track', width: '100%', height: 6, rx: 3 }), s('rect', { class: 'meter-fill', x: `${offset.toFixed(2)}%`, width: `${Math.max(1, Math.min(100 - offset, (step.durationMs / totalMs) * 100)).toFixed(2)}%`, height: 6, rx: 3 })),
        h('span', { class: 'step-time', text: duration(step.durationMs) }),
      ];
      if (step.steps.length === 0) return h('li', {}, h('div', { class: 'step' }, h('span', { class: 'step-chevron' }), ...row));
      return h('li', {}, h('details', { attrs: { open: opensHere } }, h('summary', { class: 'step' }, h('span', { class: 'step-chevron' }, icon('chevron')), ...row), h('ol', { class: 'steps' }, ...step.steps.map(item))));
    };
    const own = steps.filter((step) => !HOOKS.test(step.title) || (hasFailure && step.failed));
    const hooks = steps.filter((step) => !own.includes(step));
    return h(
      'div',
      { class: 'step-tree' },
      own.length === 0 ? h('p', { class: 'muted', text: 'The test has no steps of its own.' }) : h('ol', { class: 'steps' }, ...own.map(item)),
      hooks.length === 0 ? null : fold(`Setup and teardown, ${duration(hooks.reduce((sum, step) => sum + step.durationMs, 0))}`, false, h('ol', { class: 'steps' }, ...hooks.map(item))),
    );
  }

  #twins(index: number, test: TestView): HTMLElement | null {
    const { model, go } = this.#context;
    const problem = test.problem === null ? undefined : model.problems[test.problem];
    if (problem === undefined) return null;
    const others = [...problem.failed, ...problem.flaky].filter((other) => other !== index);
    if (others.length === 0) return null;
    return section(
      `The same problem in ${plural(others.length, 'more test')}`,
      h(
        'ul',
        { class: 'twins' },
        ...others.slice(0, TWINS_SHOWN).map((other) => {
          const twin = model.tests[other];
          if (twin === undefined) return null;
          return h('li', {}, h('button', { class: 'twin', attrs: { type: 'button' }, on: { click: () => { go({ test: twin.id }); } } }, statusIcon(twin.status), h('span', { text: twin.title }), h('span', { class: 'muted', text: [twin.file, twin.project].filter((part) => part !== '').join(' · ') })));
        }),
      ),
      others.length <= TWINS_SHOWN ? null : linkButton(`Show all ${String(others.length + 1)}`, () => { go({ query: `problem:${problem.id}`, group: 'none' }); }),
    );
  }

  /** For screen readers and tests: the status in words. */
  static describe(test: TestView): string {
    return `${STATUS_WORD[test.status]}: ${test.title}`;
  }
}
