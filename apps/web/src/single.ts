// The Single run tab: one report (a bundled sample or a chosen file) judged
// with the editor's policy. Holds no analysis logic: the Worker answers with a
// ready-to-render view.
import { busyIndicator } from './busy.js';
import type { Send } from './client.js';
import { wireCopyButton } from './copy.js';
import { isDiagnosticsFilter, type DiagnosticsFilter } from './diagnostics.js';
import { byId } from './dom.js';
import { wireDropZone, wireFilePicker } from './files.js';
import { isSampleName, type AnalysisView, type ReportInput, type SampleName, type SourceView, type WorkerResponse } from './protocol.js';
import { renderDiagnostics, renderError, renderSingleRun, type SingleRunElements } from './render.js';

export const SAMPLE_LABELS: Readonly<Record<SampleName, string>> = {
  healthy: 'Healthy',
  flaky: 'Flaky',
  slow: 'Slow',
  empty: 'Empty run',
  'compare-baseline': 'Baseline (main)',
  'compare-pr': 'PR',
};

export function describeSource(source: SourceView): string {
  return source.kind === 'sample' && isSampleName(source.name) ? `${SAMPLE_LABELS[source.name]} sample report` : source.name;
}

export class SingleRun {
  readonly #send: Send;
  readonly #policyText: () => string | null;
  readonly #elements: SingleRunElements;
  readonly #busy = busyIndicator({
    host: byId('single-host', HTMLElement),
    region: byId('single-results', HTMLElement),
    status: byId('busy-single', HTMLElement),
  });
  readonly #sourceLabel = byId('source-label', HTMLElement);
  readonly #errorBox = byId('error-single', HTMLElement);
  readonly #filterButtons = [...byId('table-filters', HTMLElement).querySelectorAll<HTMLButtonElement>('button[data-filter]')];
  #view: AnalysisView | null = null;
  #filter: DiagnosticsFilter = 'all';
  /** The report on screen, and the one requested last while it is still on its way. */
  #shown: ReportInput | null = null;
  #pending: ReportInput | null = null;

  constructor(send: Send, policyText: () => string | null) {
    this.#send = send;
    this.#policyText = policyText;
    this.#elements = {
      verdictBox: byId('verdict-box', HTMLElement),
      verdictBadge: byId('verdict-badge', HTMLElement),
      verdictSubtitle: byId('verdict-subtitle', HTMLElement),
      verdictReasons: byId('verdict-reasons', HTMLElement),
      kpiGrid: byId('kpi-grid', HTMLElement),
      workerBars: byId('worker-bars', HTMLElement),
      workerNote: byId('worker-note', HTMLElement),
      diagnosticsBody: byId('diag-tbody', HTMLElement),
      diagnosticsNote: byId('diag-note', HTMLElement),
      markdown: byId('md-output', HTMLElement),
    };

    for (const button of document.querySelectorAll<HTMLButtonElement>('#panel-single button[data-sample]')) {
      const sample = button.dataset.sample;
      if (!isSampleName(sample)) throw new Error(`TestDrift: unknown sample "${String(sample)}".`);
      button.addEventListener('click', () => {
        this.analyze({ kind: 'sample', sample });
      });
    }
    const analyzeFile = (file: File): void => {
      this.analyze({ kind: 'file', file });
    };
    wireFilePicker(byId('pick-single', HTMLButtonElement), byId('file-single', HTMLInputElement), analyzeFile);
    wireDropZone(byId('drop-single', HTMLElement), analyzeFile);

    for (const button of this.#filterButtons) {
      const filter = button.dataset.filter;
      if (!isDiagnosticsFilter(filter)) throw new Error(`TestDrift: unknown diagnostics filter "${String(filter)}".`);
      button.addEventListener('click', () => {
        this.#selectFilter(button, filter);
      });
    }
    wireCopyButton(byId('copy-md', HTMLButtonElement), () => this.#view?.markdown ?? '');
  }

  analyze(report: ReportInput): void {
    this.#pending = report;
    this.#busy.start();
    const policyText = this.#policyText();
    this.#send((requestId) => ({ type: 'analyze', requestId, report, policyText }));
  }

  /** Judges the current report again, after the policy changed. */
  rerun(): void {
    const report = this.#pending ?? this.#shown;
    if (report !== null) this.analyze(report);
  }

  handle(response: WorkerResponse): void {
    const requested = this.#pending;
    this.#pending = null;
    this.#busy.stop();
    if (response.type === 'error') {
      renderError(this.#errorBox, response.error);
      return;
    }
    if (response.type !== 'analysis') return;
    renderError(this.#errorBox, null);
    this.#shown = requested;
    this.#view = response.view;
    this.#sourceLabel.textContent = `Showing: ${describeSource(response.source)}`;
    renderSingleRun(this.#elements, response.view, this.#filter);
  }

  #selectFilter(selected: HTMLButtonElement, filter: DiagnosticsFilter): void {
    this.#filter = filter;
    for (const button of this.#filterButtons) {
      const on = button === selected;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-pressed', String(on));
    }
    if (this.#view !== null) renderDiagnostics(this.#elements, this.#view, filter);
  }
}
