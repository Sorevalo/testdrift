// Changes against a baseline and history over several runs.
import type { ChangeKind, ChangeView, ReportModel, TrendKind } from '@sorevalo/testdrift-core';
import { formatSignedDuration } from '@sorevalo/testdrift-core';
import type { ViewerContext } from './context.js';
import { h, plural, s, type Child } from './dom.js';
import { appendLazily, card, chip, empty, statusIcon } from './parts.js';
import { CHANGE_WORD, TREND_WORD, duration, percent } from './text.js';

const CELL = 12;
const OUTCOME_WORD: Readonly<Record<string, string>> = { P: 'passed', F: 'failed', K: 'flaky', S: 'skipped', '-': 'not in this run' };

/**
 * One mark per run, oldest first. The outcomes differ in shape as well as in
 * colour: a dot for passed, a tall block for failed, a triangle for flaky, and
 * a ring for skipped.
 */
export function outcomeStrip(outcomes: string): SVGSVGElement {
  const marks = Array.from(outcomes, (outcome, index) => {
    const x = index * CELL;
    if (outcome === 'F') return s('rect', { class: 'mark-failed', x: x + 1, y: 1, width: CELL - 2, height: 14, rx: 2 });
    if (outcome === 'K') return s('path', { class: 'mark-flaky', d: `M${String(x + CELL / 2)} 2.5L${String(x + CELL - 1)} 13.5H${String(x + 1)}z` });
    if (outcome === 'S') return s('circle', { class: 'mark-skipped', cx: x + CELL / 2, cy: 8, r: 2.6 });
    if (outcome === 'P') return s('circle', { class: 'mark-passed', cx: x + CELL / 2, cy: 8, r: 2.6 });
    return null;
  });
  const words = Array.from(outcomes, (outcome) => OUTCOME_WORD[outcome] ?? '').join(', ');
  return s('svg', { class: 'outcomes', width: outcomes.length * CELL, height: 16, role: 'img', 'aria-label': `Runs from oldest to newest: ${words}` }, ...marks);
}

const CHANGE_TONE: Readonly<Record<ChangeKind, string>> = {
  'new-failure': 'failed',
  'still-failing': 'failed',
  'new-flaky': 'flaky',
  fixed: 'passed',
  slower: 'flaky',
  faster: 'passed',
  status: 'plain',
  added: 'plain',
  removed: 'plain',
};

export function changeSummary(model: ReportModel): string {
  const rows = model.changes?.rows ?? [];
  const count = (kind: ChangeKind): number => rows.filter((row) => row.kind === kind).length;
  const parts = [
    count('new-failure') > 0 ? plural(count('new-failure'), 'new failure') : null,
    count('still-failing') > 0 ? `${String(count('still-failing'))} still failing` : null,
    count('new-flaky') > 0 ? `${String(count('new-flaky'))} newly flaky` : null,
    count('fixed') > 0 ? `${String(count('fixed'))} fixed` : null,
    count('slower') > 0 ? `${String(count('slower'))} slower` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? 'Nothing got worse since the baseline.' : `${parts.join(', ')}.`;
}

function changeRow({ model, go }: ViewerContext, row: ChangeView): HTMLElement {
  const cells: Child[] = [
    h('span', { class: 'change-kind' }, chip(CHANGE_WORD[row.kind], CHANGE_TONE[row.kind])),
    h('span', { class: 'change-text' }, h('span', { class: 'test-title', text: row.title }), h('span', { class: 'test-place', text: [row.file, row.project].filter((part) => part !== '').join('  ·  ') })),
    h('span', { class: 'change-before' }, row.before === null ? h('span', { class: 'muted', text: 'not there' }) : statusIcon(row.before), row.beforeMs === null ? null : duration(row.beforeMs)),
    h('span', { class: 'change-after' }, row.after === null ? h('span', { class: 'muted', text: 'gone' }) : statusIcon(row.after), row.afterMs === null ? null : duration(row.afterMs)),
    h('span', { class: 'change-delta', text: row.beforeMs === null || row.afterMs === null ? '' : formatSignedDuration(row.afterMs - row.beforeMs) }),
  ];
  const id = row.test === null ? undefined : model.tests[row.test]?.id;
  if (id === undefined) return h('li', {}, h('div', { class: 'change' }, ...cells));
  return h('li', {}, h('button', { class: 'change', attrs: { type: 'button' }, on: { click: () => { go({ tab: 'tests', query: '', group: 'status', test: id }); } } }, ...cells));
}

export function renderChanges(context: ViewerContext, noBaseline: () => HTMLElement): HTMLElement {
  const { changes } = context.model;
  if (changes === null) return noBaseline();
  const p95 = changes.p95BaselineMs === null || changes.p95CurrentMs === null ? '' : ` 95% of tests took ${duration(changes.p95CurrentMs)} or less, ${duration(changes.p95BaselineMs)} in the baseline.`;
  const list = h('ul', { class: 'changes', attrs: { id: 'change-list' } });
  appendLazily(list, changes.rows, (row) => changeRow(context, row));
  return card(
    'Since the baseline',
    { note: `${changeSummary(context.model)}${p95} ${plural(changes.inBoth, 'test')} in both runs.` },
    changes.rows.length === 0
      ? empty('No differences', `No test changed its status, and none got more than ${duration(changes.latencyThresholdMs)} slower or faster.`)
      : h('div', {}, h('div', { class: 'change change-header', attrs: { 'aria-hidden': 'true' } }, h('span', { text: 'Change' }), h('span', { text: 'Test' }), h('span', { text: 'Baseline' }), h('span', { text: 'This run' }), h('span', { text: 'Time' })), list),
  );
}

const TREND_TONE: Readonly<Record<TrendKind, string>> = { 'new-failure': 'failed', broken: 'failed', flaky: 'flaky', fixed: 'passed', stable: 'plain' };

/** Failed and flaky tests per run as columns, with the values of the chosen run below. */
function runChart(model: ReportModel): HTMLElement {
  const runs = model.history?.runs ?? [];
  const most = Math.max(1, ...runs.map((run) => run.failed + run.flaky));
  const height = 96;
  const step = 100 / runs.length;
  const readout = h('p', { class: 'readout', attrs: { 'aria-live': 'polite' } });
  const describe = (index: number): void => {
    const run = runs[index];
    if (run === undefined) return;
    const name = [run.label, run.startText].filter((part) => part !== null).join(', ');
    readout.textContent = `${name === '' ? `Run ${String(index + 1)}` : name}: ${run.verdict}, ${String(run.failed)} failed, ${String(run.flaky)} flaky, ${String(run.passed)} passed, ${duration(run.wallMs)}`;
  };
  const columns = runs.map((run, index) => {
    const failed = (run.failed / most) * height;
    const flaky = (run.flaky / most) * height;
    // Columns stay slim: 20 px, or less when many runs share the width.
    const slim = runs.length <= 30;
    const place = slim ? { x: `${(index * step + step / 2).toFixed(3)}%`, width: 20, transform: 'translate(-10)' } : { x: `${(index * step + step * 0.18).toFixed(3)}%`, width: `${(step * 0.64).toFixed(3)}%` };
    const column = s(
      'g',
      { class: 'column', tabindex: 0, role: 'img', 'aria-label': `Run ${String(index + 1)}: ${String(run.failed)} failed, ${String(run.flaky)} flaky` },
      s('rect', { class: 'column-hit', x: `${(index * step).toFixed(3)}%`, y: 0, width: `${step.toFixed(3)}%`, height: height + 14 }),
      run.failed + run.flaky === 0 ? s('circle', { class: 'mark-passed', cx: `${(index * step + step / 2).toFixed(3)}%`, cy: height - 3, r: 2.6 }) : null,
      run.failed === 0 ? null : s('rect', { class: 'fill-failed', ...place, y: height - failed, height: Math.max(2, failed), rx: 2 }),
      run.flaky === 0 ? null : s('rect', { class: 'fill-flaky', ...place, y: height - failed - flaky - (run.failed === 0 ? 0 : 2), height: Math.max(2, flaky), rx: 2 }),
    );
    for (const name of ['pointerover', 'focusin']) {
      column.addEventListener(name, () => {
        describe(index);
      });
    }
    return column;
  });
  describe(runs.length - 1);
  return h(
    'div',
    { class: 'run-chart' },
    h('ul', { class: 'chart-legend' }, h('li', {}, h('span', { class: 'swatch swatch-failed' }), 'Failed'), h('li', {}, h('span', { class: 'swatch swatch-flaky' }), 'Flaky'), h('li', { class: 'muted', text: `Highest column: ${plural(most, 'test')}` })),
    s('svg', { class: 'columns', height: height + 4 }, s('line', { class: 'axis', x1: 0, x2: '100%', y1: height + 1, y2: height + 1 }), ...columns),
    readout,
  );
}

export function renderHistory(context: ViewerContext, noHistory: () => HTMLElement): HTMLElement {
  const { model, go } = context;
  const { history } = model;
  if (history === null) return noHistory();
  const list = h('ul', { class: 'trends', attrs: { id: 'trend-list' } });
  appendLazily(list, history.trends, (trend) => {
    const id = trend.test === null ? undefined : model.tests[trend.test]?.id;
    const since = trend.failingSince === null ? null : history.runs[trend.failingSince];
    const sinceName = since === null || since === undefined ? null : (since.label ?? since.startText ?? `run ${String((trend.failingSince ?? 0) + 1)}`);
    const facts = trend.kind === 'broken' && sinceName !== null ? `failing since ${sinceName}` : trend.flakeRate > 0 ? `unstable in ${percent(trend.flakeRate)} of runs` : `failed in ${String(trend.failed)} of ${plural(trend.executed, 'run')}`;
    const cells: Child[] = [
      h('span', { class: 'change-kind' }, chip(TREND_WORD[trend.kind], TREND_TONE[trend.kind])),
      h('span', { class: 'change-text' }, h('span', { class: 'test-title', text: trend.label }), h('span', { class: 'test-place', text: facts })),
      outcomeStrip(trend.outcomes),
    ];
    if (id === undefined) return h('li', {}, h('div', { class: 'trend' }, ...cells));
    return h('li', {}, h('button', { class: 'trend', attrs: { type: 'button' }, on: { click: () => { go({ tab: 'tests', query: '', group: 'status', test: id }); } } }, ...cells));
  });
  const stable = `${plural(history.stableTests, 'test')} never failed in these runs.`;
  return h(
    'div',
    { class: 'stack' },
    card(`The last ${String(history.runs.length)} runs`, {}, runChart(model)),
    card(
      'Tests that drift',
      { note: `${stable} Each strip shows the runs from oldest to newest: a block failed, a triangle passed only on a retry.` },
      history.trends.length === 0 ? empty('Nothing drifts', 'Every test had the same result in every run.') : list,
    ),
  );
}
