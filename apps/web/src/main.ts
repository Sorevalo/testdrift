// Page entry. Holds no analysis logic: reports go to the Worker, which runs
// packages/core and answers with a ready-to-render view.
import { isDiagnosticsFilter, type DiagnosticsFilter } from './diagnostics.js';
import { byId } from './dom.js';
import { isSampleName, isWorkerResponse, type AnalysisView, type SampleName, type SourceView, type WorkerRequest } from './protocol.js';
import { renderDiagnostics, renderError, renderSingleRun, type SingleRunElements } from './render.js';
import { initTabs } from './tabs.js';
import { initThemeSwitch } from './theme.js';

const SAMPLE_LABELS: Readonly<Record<SampleName, string>> = {
  healthy: 'Healthy',
  flaky: 'Flaky',
  slow: 'Slow',
  empty: 'Empty run',
};
const INITIAL_SAMPLE: SampleName = 'flaky';
const COPY_LABEL = 'Copy PR Markdown';
const COPY_FEEDBACK_MS = 1200;

initThemeSwitch(document.documentElement, byId('theme-switch', HTMLButtonElement));
initTabs(byId('mode-tabs', HTMLElement));

const elements: SingleRunElements = {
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
const results = byId('single-results', HTMLElement);
const sourceLabel = byId('source-label', HTMLElement);
const errorBox = byId('error-single', HTMLElement);
const fileInput = byId('file-single', HTMLInputElement);
const dropZone = byId('drop-single', HTMLElement);
const copyButton = byId('copy-md', HTMLButtonElement);
const filterButtons = [...byId('table-filters', HTMLElement).querySelectorAll<HTMLButtonElement>('button[data-filter]')];

let currentView: AnalysisView | null = null;
let currentFilter: DiagnosticsFilter = 'all';
let latestRequestId = 0;

function describeSource(source: SourceView): string {
  return source.kind === 'sample' && isSampleName(source.name) ? `${SAMPLE_LABELS[source.name]} sample report` : source.name;
}

function setBusy(busy: boolean): void {
  results.setAttribute('aria-busy', String(busy));
}

const worker = new Worker(new URL('./worker/worker.ts', import.meta.url), { type: 'module' });

worker.addEventListener('message', (event: MessageEvent<unknown>) => {
  const response = event.data;
  // Only the latest request counts; answers to earlier ones are dropped.
  if (!isWorkerResponse(response) || response.requestId !== latestRequestId) return;
  setBusy(false);
  if (response.type === 'error') {
    renderError(errorBox, response.error);
    return;
  }
  renderError(errorBox, null);
  currentView = response.view;
  sourceLabel.textContent = `Showing: ${describeSource(response.source)}`;
  renderSingleRun(elements, response.view, currentFilter);
});

worker.addEventListener('error', () => {
  setBusy(false);
  renderError(errorBox, { kind: 'internal', message: 'The analyzer stopped unexpectedly. Reload the page and try again.', path: '$' });
});

function send(request: WorkerRequest): void {
  setBusy(true);
  worker.postMessage(request);
}

function analyzeSample(sample: SampleName): void {
  latestRequestId += 1;
  send({ type: 'analyze-sample', requestId: latestRequestId, sample });
}

function analyzeFile(file: File): void {
  latestRequestId += 1;
  send({ type: 'analyze-file', requestId: latestRequestId, file });
}

for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-sample]')) {
  const sample = button.dataset.sample;
  if (!isSampleName(sample)) throw new Error(`TestDrift: unknown sample "${String(sample)}".`);
  button.addEventListener('click', () => {
    analyzeSample(sample);
  });
}

byId('pick-single', HTMLButtonElement).addEventListener('click', () => {
  fileInput.click();
});
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file !== undefined) analyzeFile(file);
  // Lets the same file be picked again after it was edited.
  fileInput.value = '';
});

dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('dragover');
});
dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dropZone.classList.remove('dragover');
  const file = event.dataTransfer?.files[0];
  if (file !== undefined) analyzeFile(file);
});

for (const button of filterButtons) {
  const filter = button.dataset.filter;
  if (!isDiagnosticsFilter(filter)) throw new Error(`TestDrift: unknown diagnostics filter "${String(filter)}".`);
  button.addEventListener('click', () => {
    currentFilter = filter;
    for (const other of filterButtons) {
      const on = other === button;
      other.classList.toggle('is-active', on);
      other.setAttribute('aria-pressed', String(on));
    }
    if (currentView !== null) renderDiagnostics(elements, currentView, currentFilter);
  });
}

copyButton.addEventListener('click', () => {
  const markdown = currentView?.markdown ?? '';
  // The Clipboard API is missing outside secure contexts, so failures include a thrown TypeError.
  Promise.resolve()
    .then(() => navigator.clipboard.writeText(markdown))
    .then(
      () => {
        copyButton.textContent = 'Copied';
      },
      () => {
        copyButton.textContent = 'Copy failed';
      },
    )
    .finally(() => {
      setTimeout(() => {
        copyButton.textContent = COPY_LABEL;
      }, COPY_FEEDBACK_MS);
    });
});

analyzeSample(INITIAL_SAMPLE);
