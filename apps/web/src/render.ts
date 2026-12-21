// Renders a Worker AnalysisView: verdict banner, KPI tiles, worker load as SVG
// bars, the diagnostics table, and the PR Markdown. Also the verdict banner,
// KPI tile, and inline error helpers the other tabs share.
import type { Verdict } from '@sorevalo/testdrift-core';
import { MAX_TABLE_ROWS, filterRows, type DiagnosticsFilter } from './diagnostics.js';
import { el, svgEl } from './dom.js';
import type { AnalysisView, ErrorView, MetricsView, RuleView, TestRow, WorkerLoadView } from './protocol.js';

export interface VerdictElements {
  readonly verdictBox: HTMLElement;
  readonly verdictBadge: HTMLElement;
  readonly verdictSubtitle: HTMLElement;
  readonly verdictReasons: HTMLElement;
}

export interface SingleRunElements extends VerdictElements {
  readonly kpiGrid: HTMLElement;
  readonly workerBars: HTMLElement;
  readonly workerNote: HTMLElement;
  readonly diagnosticsBody: HTMLElement;
  readonly diagnosticsNote: HTMLElement;
  readonly markdown: HTMLElement;
}

/** Offending tests shown under a rule; the Markdown lists up to 20. */
const OFFENDERS_SHOWN = 3;

function reasonItem(rule: RuleView): HTMLLIElement {
  const item = el('li', {}, [el('strong', { text: `${rule.level} ` }), rule.message]);
  if (rule.tests.length > 0) {
    const shown = rule.tests.slice(0, OFFENDERS_SHOWN).join(' · ');
    const more = rule.tests.length > OFFENDERS_SHOWN || rule.moreTests > 0 ? ' · …' : '';
    item.append(el('span', { className: 'offenders', text: shown + more }));
  }
  return item;
}

export function kpi(label: string, value: string, sub: string): HTMLDivElement {
  return el('div', { className: 'kpi' }, [
    el('div', { className: 'kpi-label', text: label }),
    el('div', { className: 'kpi-val', text: value }),
    el('div', { className: 'kpi-sub', text: sub }),
  ]);
}

function kpiTiles(metrics: MetricsView): HTMLDivElement[] {
  return [
    kpi('Executed', String(metrics.executed), `${String(metrics.total)} in report`),
    kpi('Passed / failed', `${String(metrics.passed)} / ${String(metrics.failed)}`, `${String(metrics.skipped)} skipped`),
    kpi('Flaky (this run)', String(metrics.flaky), `${metrics.retriedShareText} retried`),
    kpi('Skips w/o reason', String(metrics.skippedWithoutReason), 'no skip or fixme description'),
    kpi(
      'P50 / P95',
      `${metrics.p50Text} / ${metrics.p95Text}`,
      metrics.percentilesAvailable ? 'last attempt per test' : `needs ≥ ${String(metrics.minSampleForPercentiles)} executed tests`,
    ),
    kpi('CI time', metrics.ciTimeText, 'all attempts summed'),
  ];
}

/**
 * One worker bar. No viewBox scaling: widths are percentages and the corner
 * radius is in pixels, so both ends stay fully round at any width.
 */
function workerBar(fraction: number): SVGSVGElement {
  const svg = svgEl('svg', { class: 'bar', 'aria-hidden': 'true', focusable: 'false' });
  const width = `${String(Math.max(2, Math.round(fraction * 100)))}%`;
  svg.append(
    svgEl('rect', { class: 'bar-track', width: '100%', height: '10', rx: '5' }),
    svgEl('rect', { class: 'bar-fill', width, height: '10', rx: '5' }),
  );
  return svg;
}

function workerRows(workers: readonly WorkerLoadView[] | null): HTMLElement[] {
  if (workers === null) {
    return [
      el('p', {
        className: 'muted-note',
        text: 'The HTML report does not record parallel slots, so worker load is not available. Use the JSON reporter to see it.',
      }),
    ];
  }
  if (workers.length === 0) return [el('p', { className: 'muted-note', text: 'No executed tests, so no worker timing.' })];
  const max = Math.max(1, ...workers.map((worker) => worker.latencyMs));
  return workers.map((worker) =>
    el('div', { className: 'worker-row' }, [
      el('span', { text: `Worker ${String(worker.parallelIndex)}` }),
      workerBar(worker.latencyMs / max),
      el('span', { className: 'num-right', text: worker.latencyText }),
    ]),
  );
}

const STATUS_PILL: Readonly<Record<TestRow['status'], string>> = {
  passed: 'PASS',
  failed: 'FAIL',
  flaky: 'WARN',
  skipped: 'MUTED',
};

function statusPill(row: TestRow): HTMLSpanElement {
  // A test with a retry that ended passed counts as flaky even when Playwright reported it as passed.
  const status = row.status === 'passed' && row.flakyInRun ? 'flaky' : row.status;
  return el('span', { className: `pill ${STATUS_PILL[status]}`, text: status.toUpperCase() });
}

/**
 * Slot and worker of the last attempt: `p1 / w3` from a JSON report (as
 * before), `w3` from an HTML report, which records no slot, and `—` otherwise,
 * including an HTML attempt that never ran on a worker (`workerIndex` -1).
 */
function workerCell(row: TestRow): string {
  if (row.workerIndex === null) return '—';
  if (row.parallelIndex !== null) return `p${String(row.parallelIndex)} / w${String(row.workerIndex)}`;
  return row.workerIndex >= 0 ? `w${String(row.workerIndex)}` : '—';
}

function tableRow(row: TestRow): HTMLTableRowElement {
  const worker = workerCell(row);
  return el('tr', {}, [
    el('td', {}, [el('strong', { text: row.title }), el('div', { className: 'cell-sub', text: `${row.file} · ${row.projectName}` })]),
    el('td', {}, [statusPill(row)]),
    el('td', { text: row.tags.length === 0 ? '—' : row.tags.join(', ') }),
    el('td', { className: 'num', text: row.latencyText }),
    el('td', { className: 'num', text: String(row.attempts) }),
    el('td', { text: worker }),
    el('td', { className: 'cell-detail', text: row.detail }),
  ]);
}

export function renderDiagnostics(elements: SingleRunElements, view: AnalysisView, filter: DiagnosticsFilter): void {
  const rows = filterRows(view.tests, filter);
  if (rows.length === 0) {
    elements.diagnosticsBody.replaceChildren(el('tr', {}, [el('td', { text: 'No tests match this filter.', attrs: { colspan: '7' } })]));
  } else {
    elements.diagnosticsBody.replaceChildren(...rows.slice(0, MAX_TABLE_ROWS).map(tableRow));
  }
  const capped = rows.length > MAX_TABLE_ROWS;
  elements.diagnosticsNote.hidden = !capped;
  elements.diagnosticsNote.textContent = capped
    ? `Showing the first ${String(MAX_TABLE_ROWS)} of ${String(rows.length)} tests. The verdict and the PR summary cover all of them.`
    : '';
}

/** The verdict banner: badge, how many rules triggered, and each rule with a few offenders. */
export function renderVerdict(elements: VerdictElements, verdict: Verdict, rules: readonly RuleView[]): void {
  const count = rules.length;
  elements.verdictBox.className = `verdict ${verdict}`;
  elements.verdictBadge.textContent = verdict;
  elements.verdictSubtitle.textContent =
    count === 0 ? 'All policy checks passed.' : `${String(count)} policy ${count === 1 ? 'rule' : 'rules'} triggered.`;
  elements.verdictReasons.replaceChildren(...rules.map(reasonItem));
}

export function renderSingleRun(elements: SingleRunElements, view: AnalysisView, filter: DiagnosticsFilter): void {
  renderVerdict(elements, view.verdict, view.rules);
  elements.kpiGrid.replaceChildren(...kpiTiles(view.metrics));
  elements.workerBars.replaceChildren(...workerRows(view.workers));
  elements.workerNote.textContent =
    view.metrics.workerRestarts === null
      ? 'Worker restarts: not recorded in HTML reports.'
      : `Worker restarts (usually after failures): ${String(view.metrics.workerRestarts)}. Valid for a single unmerged report.`;
  renderDiagnostics(elements, view, filter);
  elements.markdown.textContent = view.markdown;
}

/**
 * Shows an inline error with its JSON path after a short lead ("Could not use
 * this file."), and an optional closing note; hides the box for null.
 */
export function renderError(box: HTMLElement, error: ErrorView | null, lead = 'Could not use this file.', note = ''): void {
  if (error === null) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const where = error.entry === null ? error.path : `${error.entry} › ${error.path}`;
  box.replaceChildren(el('strong', { text: `${lead} ` }), `${error.message} `, el('code', { text: where }));
  if (note !== '') box.append(` ${note}`);
  box.hidden = false;
}
