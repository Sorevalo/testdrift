// The first screen: the verdict and why, the problems behind the failures,
// and where the time went. Every number leads to the tests behind it.
import type { ProblemView, ReportModel, RuleId, TestStatus } from '@sorevalo/testdrift-core';
import { copyButton } from './clipboard.js';
import type { ViewerContext } from './context.js';
import { h, icon, plural, s } from './dom.js';
import { rerunText } from './issue.js';
import { card, chip, linkButton, meter, statusMark } from './parts.js';
import type { Route } from './route.js';
import { KIND_WORD, STATUS_ORDER, STATUS_WORD, duration, percent } from './text.js';

const PROBLEMS_SHOWN = 8;
const SLOWEST_SHOWN = 6;

/** The run in one or two sentences. */
export function summarySentence(model: ReportModel): string {
  const { total, executed, failed, flaky, skippedWithoutReason } = model.counts;
  if (total === 0) return 'The report contains no tests, so nothing was checked.';
  if (executed === 0) return `${total === 1 ? 'The only test was' : `All ${String(total)} tests were`} skipped, so nothing was checked.`;
  const causes = model.problems.filter((problem) => problem.failed.length > 0).length;
  const sentences: string[] = [];
  if (failed === 0) {
    const all = executed === 1 ? 'The test' : `All ${String(executed)} tests`;
    sentences.push(flaky === 0 ? `${all} passed in ${duration(model.run.wallMs)}.` : `${all} passed, ${String(flaky)} only on a retry.`);
  } else {
    sentences.push(`${String(failed)} of ${plural(executed, 'test')} failed${causes < failed ? `, and they come down to ${plural(causes, 'problem')}` : ''}.`);
    if (flaky > 0) sentences.push(`${String(flaky)} more passed only on a retry.`);
  }
  if (skippedWithoutReason > 0) sentences.push(`${String(skippedWithoutReason)} ${skippedWithoutReason === 1 ? 'is' : 'are'} skipped without a reason.`);
  return sentences.join(' ');
}

/** Where the tests behind a rule are. */
const RULE_ROUTES: Readonly<Partial<Record<RuleId, Partial<Route>>>> = {
  'failOn.failedTests': { query: 'status:failed' },
  'failOn.skippedWithoutReason': { query: 'is:no-reason' },
  'warnOn.flakyTests': { query: 'status:flaky' },
  'warnOn.retriedShare': { query: 'is:retried' },
  'warnOn.p95DurationMs': { query: '', group: 'none', sort: 'slowest' },
  'compare.failOn.newFailures': { query: 'is:new-failure' },
  'compare.warnOn.newFlaky': { query: 'is:new-flaky' },
  'compare.warnOn.p95Regression': { query: 'is:slower' },
};

/** The counts as one segmented bar; each part leads to its tests. */
function statusBar({ model, go }: ViewerContext): HTMLElement {
  const { counts } = model;
  const parts = STATUS_ORDER.map((status) => ({ status, count: counts[status] })).filter((part) => part.count > 0);
  // Every part stays visible, however small its share; the largest gives way.
  const shares = parts.map((part) => Math.max(1.2, (part.count / Math.max(1, counts.total)) * 100));
  const excess = shares.reduce((sum, share) => sum + share, 0) - 100;
  const largest = shares.indexOf(Math.max(...shares));
  let x = 0;
  const bar = s('svg', { class: 'status-bar', height: 12, 'aria-hidden': 'true', focusable: 'false' });
  parts.forEach((part, index) => {
    const width = (shares[index] ?? 0) - (index === largest ? excess : 0);
    bar.append(s('rect', { class: `fill-${part.status}`, x: `${x.toFixed(3)}%`, width: `${width.toFixed(3)}%`, height: 12 }));
    // The gap between parts is the surface showing through.
    if (index > 0) bar.append(s('rect', { class: 'bar-gap', x: `${x.toFixed(3)}%`, width: 2, height: 12, transform: 'translate(-1)' }));
    x += width;
  });
  const show = (status: TestStatus) => (): void => {
    go({ tab: 'tests', query: `status:${status}`, group: 'status', sort: 'default', test: null });
  };
  return h(
    'div',
    { class: 'status-summary' },
    h('div', { class: 'status-bar-frame' }, bar),
    h(
      'ul',
      { class: 'status-legend' },
      ...STATUS_ORDER.map((status) =>
        h(
          'li',
          {},
          h('button', { class: 'legend-item', attrs: { type: 'button', disabled: counts[status] === 0 }, on: { click: show(status) } }, statusMark(status), h('strong', { text: String(counts[status]) }), STATUS_WORD[status].toLowerCase()),
        ),
      ),
    ),
  );
}

function verdictCard(context: ViewerContext): HTMLElement {
  const { model, go } = context;
  const failed = model.tests.filter((test) => test.status === 'failed');
  const rules = model.rules.map((rule) => {
    const route = RULE_ROUTES[rule.id];
    const parts = [chip(rule.level, rule.level === 'FAIL' ? 'failed' : 'flaky'), h('span', { class: 'rule-text', text: rule.message })];
    if (route === undefined) return h('li', {}, h('div', { class: 'rule' }, ...parts));
    const show = (): void => {
      go({ tab: 'tests', group: 'status', sort: 'default', test: null, ...route });
    };
    return h('li', {}, h('button', { class: 'rule', attrs: { type: 'button', title: 'Show these tests' }, on: { click: show } }, ...parts, icon('chevron')));
  });
  return h(
    'section',
    { class: `verdict verdict-${model.verdict.toLowerCase()}`, attrs: { 'aria-label': 'Verdict' } },
    h(
      'div',
      { class: 'verdict-main' },
      h('p', { class: 'verdict-word', attrs: { id: 'verdict-badge' }, text: model.verdict }),
      h('p', { class: 'verdict-text', attrs: { id: 'verdict-text' }, text: summarySentence(model) }),
      h(
        'div',
        { class: 'verdict-actions' },
        copyButton('Copy PR summary', () => model.markdown, { class: 'button button-primary', id: 'copy-summary', title: 'Markdown for a pull request, the same as testdrift check prints' }),
        failed.length === 0 ? null : copyButton('Copy re-run command', () => rerunText(failed), { icon: 'play', title: rerunText(failed) }),
      ),
    ),
    statusBar(context),
    rules.length === 0 ? h('p', { class: 'rules-none' }, icon('check'), 'Every policy check passed.') : h('ul', { class: 'rules', attrs: { 'aria-label': 'Policy rules that decided the verdict' } }, ...rules),
  );
}

export function problemRow({ model, go }: ViewerContext, problem: ProblemView): HTMLElement {
  const flakyOnly = problem.failed.length === 0;
  const members = flakyOnly ? problem.flaky : problem.failed;
  const [first] = members;
  const alsoFlaky = flakyOnly || problem.flaky.length === 0 ? null : `${plural(problem.flaky.length, 'flaky test')} with the same error`;
  const names = members.slice(0, 2).map((index) => model.tests[index]?.title ?? '');
  const more = new Set(members.map((index) => model.tests[index]?.title)).size - new Set(names).size;
  const meta = [[...new Set(names)].join(' · ') + (more > 0 ? ` and ${String(more)} more` : ''), problem.files.length > 2 ? plural(problem.files.length, 'file') : problem.files.join(', '), problem.projects.filter((name) => name !== '').join(', '), alsoFlaky];
  return h(
    'li',
    {},
    h(
      'button',
      {
        class: 'problem',
        attrs: { type: 'button' },
        on: {
          click: () => {
            go({ tab: 'tests', query: `problem:${problem.id}`, group: 'none', sort: 'default', test: first === undefined ? null : (model.tests[first]?.id ?? null) });
          },
        },
      },
      h('span', { class: `problem-count ${flakyOnly ? 'is-flaky' : 'is-failed'}` }, h('strong', { text: String(members.length) }), members.length === 1 ? 'test' : 'tests'),
      h(
        'span',
        { class: 'problem-body' },
        h('span', { class: 'problem-title', text: problem.title }),
        h('span', { class: 'problem-meta', text: meta.filter((part) => part !== null && part !== '').join('  ·  ') }),
      ),
      h(
        'span',
        { class: 'problem-side' },
        problem.newFailures !== null && problem.newFailures > 0 ? chip(problem.newFailures === members.length ? 'New' : `${String(problem.newFailures)} new`, 'failed', 'Did not fail in the baseline') : null,
        chip(KIND_WORD[problem.kind]),
        icon('chevron'),
      ),
    ),
  );
}

function problemList(context: ViewerContext, problems: readonly ProblemView[]): HTMLElement {
  const list = h('ul', { class: 'problems' }, ...problems.slice(0, PROBLEMS_SHOWN).map((problem) => problemRow(context, problem)));
  if (problems.length > PROBLEMS_SHOWN) {
    const more = linkButton(
      `Show ${String(problems.length - PROBLEMS_SHOWN)} more`,
      () => {
        more.closest('li')?.replaceWith(...problems.slice(PROBLEMS_SHOWN).map((problem) => problemRow(context, problem)));
      },
      'link problems-more',
    );
    list.append(h('li', {}, more));
  }
  return list;
}

function tile(label: string, value: string, sub: string): HTMLElement {
  return h('div', { class: 'tile' }, h('dt', { text: label }), h('dd', {}, h('span', { class: 'tile-value', text: value }), h('span', { class: 'tile-sub', text: sub })));
}

/** Plain advice, each line backed by a measured number. */
export function timeAdvice(model: ReportModel): string[] {
  const { health, timeline } = model;
  const advice: string[] = [];
  if (health.fixedWaitMs !== null && health.fixedWaitMs >= 500) {
    advice.push(`${plural(health.fixedWaits.length, 'test')} slept ${duration(health.fixedWaitMs)} in fixed waits. Waiting for a condition is faster and steadier.`);
  }
  if (health.retryMs > 0 && health.retryMs / Math.max(1, health.ciTimeMs) >= 0.1) {
    advice.push(`Retries used ${duration(health.retryMs)}, ${percent(health.retryMs / health.ciTimeMs)} of all test time.`);
  }
  if (timeline !== null && timeline.lanes > 1 && timeline.tailMs >= 1000 && timeline.tailMs / timeline.spanMs >= 0.15) {
    const from = timeline.spanMs - timeline.tailMs;
    const files = new Set(timeline.bars.filter(([, , , offset, length]) => offset + length > from + 1).map(([test]) => model.tests[test]?.file));
    const only = files.size === 1 ? [...files][0] : undefined;
    advice.push(`The last ${duration(timeline.tailMs)} ran on one worker${only === undefined ? '' : `, in ${only}`}. Splitting that work would shorten the run.`);
  }
  return advice;
}

function timeCard({ model, go }: ViewerContext): HTMLElement {
  const { health, run, timeline, counts } = model;
  const percentiles = health.p50Ms === null || health.p95Ms === null ? null : tile('Half of the tests', `≤ ${duration(health.p50Ms)}`, `95% take ${duration(health.p95Ms)} or less`);
  const slowest = health.slowest.slice(0, SLOWEST_SHOWN);
  const longest = Math.max(1, model.tests[slowest[0] ?? -1]?.latencyMs ?? 1);
  const advice = timeAdvice(model);
  return card(
    'Where the time went',
    {
      class: 'time-card',
      aside:
        timeline === null
          ? null
          : linkButton('Open the timeline', () => {
              go({ tab: 'timeline' });
            }),
    },
    h(
      'dl',
      { class: 'tiles' },
      tile('Run', duration(run.wallMs), timeline === null || timeline.lanes < 2 ? 'start to finish' : `${String(timeline.lanes)} workers, ${percent(timeline.utilization)} busy`),
      tile('All tests together', duration(health.ciTimeMs), 'every attempt'),
      tile('Retries', duration(health.retryMs), counts.retried === 0 ? 'nothing ran twice' : `${plural(counts.retried, 'test')} ran again`),
      percentiles,
    ),
    advice.length === 0 ? null : h('ul', { class: 'advice' }, ...advice.map((text) => h('li', { text }))),
    slowest.length === 0 ? null : h('h3', { text: 'Slowest tests' }),
    slowest.length === 0
      ? null
      : h(
          'ol',
          { class: 'slowest' },
          ...slowest.map((index) => {
            const test = model.tests[index];
            if (test === undefined) return null;
            return h(
              'li',
              {},
              h(
                'button',
                {
                  class: 'slow-row',
                  attrs: { type: 'button' },
                  on: {
                    click: () => {
                      go({ tab: 'tests', query: '', group: 'none', sort: 'slowest', test: test.id });
                    },
                  },
                },
                h('span', { class: 'slow-title', text: test.title, attrs: { title: `${test.file} · ${test.project}` } }),
                h('span', { class: 'slow-time', text: duration(test.latencyMs) }),
                meter((test.latencyMs ?? 0) / longest),
              ),
            );
          }),
        ),
  );
}

export function renderOverview(context: ViewerContext): HTMLElement {
  const { model } = context;
  const failing = model.problems.filter((problem) => problem.failed.length > 0);
  const flaky = model.problems.filter((problem) => problem.failed.length === 0);
  const main: HTMLElement[] = [];
  if (failing.length > 0) {
    const note = failing.length < model.counts.failed ? 'Tests that fail for the same reason are one problem. Biggest first.' : undefined;
    main.push(card(failing.length === 1 ? 'The problem to fix' : `${String(failing.length)} problems to fix`, note === undefined ? {} : { note }, problemList(context, failing)));
  }
  if (flaky.length > 0) main.push(card('Passed only on a retry', { note: 'These tests failed first. They will fail a run sooner or later.' }, problemList(context, flaky)));
  main.push(
    h(
      'details',
      { class: 'card markdown-card' },
      h('summary', {}, icon('chevron'), h('span', { text: 'PR summary in Markdown' })),
      h('pre', { attrs: { id: 'md-output', tabindex: 0 }, text: model.markdown }),
    ),
  );
  return h('div', { class: 'overview' }, verdictCard(context), h('div', { class: 'overview-grid' }, h('div', { class: 'stack' }, ...main), h('div', { class: 'stack' }, timeCard(context))));
}
