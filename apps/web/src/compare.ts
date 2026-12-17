// The Compare tab: a baseline report and a PR report, judged together with
// the editor's policy (the PR's own checks plus the compare section). The
// Worker runs core's compareRuns through the shared pipeline.
import { busyIndicator } from './busy.js';
import type { Send } from './client.js';
import { wireCopyButton } from './copy.js';
import { MAX_TABLE_ROWS } from './diagnostics.js';
import { byId, el } from './dom.js';
import { wireDropZone, wireFilePicker } from './files.js';
import type { ChangeRow, CompareView, ReportInput, SourceView, WorkerResponse } from './protocol.js';
import { kpi, renderError, renderVerdict, type VerdictElements } from './render.js';
import { describeSource } from './single.js';

interface Pair {
  readonly baseline: ReportInput;
  readonly current: ReportInput;
}

function sourceOf(input: ReportInput): SourceView {
  return input.kind === 'sample' ? { kind: 'sample', name: input.sample } : { kind: 'file', name: input.file.name };
}

function summaryTiles(view: CompareView): HTMLDivElement[] {
  const { summary } = view;
  const p95Sub =
    summary.p95DeltaPctText === null
      ? `needs ≥ ${String(summary.minSampleForPercentiles)} executed tests in both`
      : `${summary.p95DeltaPctText} · ${summary.p95BaselineText} → ${summary.p95CurrentText}`;
  return [
    kpi('Matched tests', String(summary.inBoth), 'same spec id + project'),
    kpi('Added / removed', `${String(summary.added)} / ${String(summary.removed)}`, 'vs baseline'),
    kpi('New failures', String(summary.newFailures), 'failed now, not before'),
    kpi('New flaky', String(summary.newFlaky), 'flaky now, not before'),
    kpi('P95 delta', summary.p95DeltaText, p95Sub),
  ];
}

function changeRow(row: ChangeRow): HTMLTableRowElement {
  return el('tr', {}, [
    el('td', {}, [el('strong', { text: row.title }), el('div', { className: 'cell-sub', text: `${row.file} · ${row.projectName}` })]),
    el('td', {}, [el('span', { className: `pill ${row.tone}`, text: row.change })]),
    el('td', { className: 'num', text: row.baselineText }),
    el('td', { className: 'num', text: row.currentText }),
    el('td', { className: 'num', text: row.deltaText }),
  ]);
}

export class CompareRuns {
  readonly #send: Send;
  readonly #policyText: () => string | null;
  readonly #verdict: VerdictElements = {
    verdictBox: byId('compare-verdict', HTMLElement),
    verdictBadge: byId('compare-badge', HTMLElement),
    verdictSubtitle: byId('compare-subtitle', HTMLElement),
    verdictReasons: byId('compare-reasons', HTMLElement),
  };
  readonly #busy = busyIndicator({
    host: byId('compare-host', HTMLElement),
    region: byId('compare-area', HTMLElement),
    status: byId('busy-compare', HTMLElement),
  });
  readonly #empty = byId('compare-empty', HTMLElement);
  readonly #results = byId('compare-results', HTMLElement);
  readonly #sourceLabel = byId('compare-source', HTMLElement);
  readonly #errorBox = byId('error-compare', HTMLElement);
  readonly #baseLabel = byId('base-label', HTMLElement);
  readonly #currentLabel = byId('curr-label', HTMLElement);
  #baseline: ReportInput | null = null;
  #current: ReportInput | null = null;
  #view: CompareView | null = null;
  /** The pair on screen, and the one requested last while it is still on its way. */
  #shown: Pair | null = null;
  #pending: Pair | null = null;

  constructor(send: Send, policyText: () => string | null) {
    this.#send = send;
    this.#policyText = policyText;
    const setBaseline = (file: File): void => {
      this.#choose({ kind: 'file', file }, this.#current);
    };
    const setCurrent = (file: File): void => {
      this.#choose(this.#baseline, { kind: 'file', file });
    };
    wireFilePicker(byId('pick-base', HTMLButtonElement), byId('file-base', HTMLInputElement), setBaseline);
    wireFilePicker(byId('pick-curr', HTMLButtonElement), byId('file-curr', HTMLInputElement), setCurrent);
    wireDropZone(byId('drop-base', HTMLElement), setBaseline);
    wireDropZone(byId('drop-curr', HTMLElement), setCurrent);
    byId('load-compare-sample', HTMLButtonElement).addEventListener('click', () => {
      this.#choose({ kind: 'sample', sample: 'compare-baseline' }, { kind: 'sample', sample: 'compare-pr' });
    });
    wireCopyButton(byId('copy-md-compare', HTMLButtonElement), () => this.#view?.markdown ?? '');
  }

  /** Compares the current pair again, after the policy changed. */
  rerun(): void {
    const pair = this.#pending ?? this.#shown;
    if (pair !== null) this.#compare(pair);
  }

  handle(response: WorkerResponse): void {
    const requested = this.#pending;
    this.#pending = null;
    this.#busy.stop();
    if (response.type === 'error') {
      renderError(this.#errorBox, response.error);
      return;
    }
    if (response.type !== 'comparison') return;
    renderError(this.#errorBox, null);
    this.#shown = requested;
    this.#view = response.view;
    this.#render(response.view, response.baseline, response.current);
  }

  #choose(baseline: ReportInput | null, current: ReportInput | null): void {
    this.#baseline = baseline;
    this.#current = current;
    this.#baseLabel.textContent = baseline === null ? 'Not loaded yet' : describeSource(sourceOf(baseline));
    this.#currentLabel.textContent = current === null ? 'Not loaded yet' : describeSource(sourceOf(current));
    if (baseline !== null && current !== null) this.#compare({ baseline, current });
  }

  #compare(pair: Pair): void {
    this.#pending = pair;
    this.#busy.start();
    const policyText = this.#policyText();
    this.#send((requestId) => ({ type: 'compare', requestId, baseline: pair.baseline, current: pair.current, policyText }));
  }

  #render(view: CompareView, baseline: SourceView, current: SourceView): void {
    this.#empty.hidden = true;
    this.#results.hidden = false;
    this.#sourceLabel.textContent = `Showing: ${describeSource(baseline)} vs ${describeSource(current)}`;
    renderVerdict(this.#verdict, view.verdict, view.rules);
    byId('compare-kpis', HTMLElement).replaceChildren(...summaryTiles(view));
    const body = byId('compare-tbody', HTMLElement);
    if (view.changes.length === 0) {
      body.replaceChildren(el('tr', {}, [el('td', { text: 'No changed tests.', attrs: { colspan: '5' } })]));
    } else {
      body.replaceChildren(...view.changes.slice(0, MAX_TABLE_ROWS).map(changeRow));
    }
    const capped = view.changes.length > MAX_TABLE_ROWS ? ` Showing the first ${String(MAX_TABLE_ROWS)} of ${String(view.changes.length)}.` : '';
    byId('compare-note', HTMLElement).textContent =
      `Lists added and removed tests, status changes, and latency changes larger than ${view.latencyThresholdText} (the P95 growth threshold in ms).${capped}`;
    byId('md-compare', HTMLElement).textContent = view.markdown;
  }
}
