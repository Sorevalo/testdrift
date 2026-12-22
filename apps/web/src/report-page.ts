// The report part of the page: what is open, where it came from, and the
// viewer that shows it. Holds no analysis logic; the Worker answers with a
// report model, and with the details of a test when one is opened.
import type { AttachmentView, ReportModel } from '@sorevalo/testdrift-core';
import type { ReportHost } from '../../report-viewer/src/context.js';
import { h, icon } from '../../report-viewer/src/dom.js';
import { card } from '../../report-viewer/src/parts.js';
import { ReportViewer } from '../../report-viewer/src/viewer.js';
import { busyIndicator } from './busy.js';
import { Latest, type AnalyzerClient } from './client.js';
import { byId } from './dom.js';
import { renderError } from './error-box.js';
import { onPicked, wireFilePicker } from './files.js';
import { isSampleName, type InputFile, type ReportInput, type SampleName, type SourcesView, type WorkerRequest } from './protocol.js';

/** Screenshots of the bundled example, by their path in its report. */
const SAMPLE_FILES = new Map(Object.entries(import.meta.glob('../../../fixtures/showcase/data/*.png', { eager: true, query: '?url', import: 'default' })).map(([path, url]) => [`data/${path.split('/').at(-1) ?? ''}`, url]));

type Files = readonly InputFile[] | Promise<readonly InputFile[]>;

export interface ReportPageOptions {
  readonly client: AnalyzerClient;
  readonly policyText: () => string | null;
  /** `Default policy`, `Edited policy`, or the name of the imported file. */
  readonly policyName: () => string;
  readonly openPolicy: () => void;
}

/** A place for a file that a view is missing, with a button and room to drop on. */
function dropCard(options: { readonly id: string; readonly target: string; readonly title: string; readonly note: string; readonly button: string; readonly pick: () => void }): HTMLElement {
  return card(
    options.title,
    {},
    h(
      'div',
      { class: 'dropzone', attrs: { id: options.id, 'data-drop': options.target } },
      icon('open', 'dropzone-icon'),
      h('p', { text: options.note }),
      h('button', { class: 'button', text: options.button, attrs: { type: 'button' }, on: { click: options.pick } }),
    ),
  );
}

export class ReportPage {
  readonly #options: ReportPageOptions;
  readonly #latest = new Latest();
  readonly #busy = busyIndicator({
    host: byId('report-host', HTMLElement),
    region: byId('report-view', HTMLElement),
    status: byId('busy-report', HTMLElement),
  });
  readonly #start = byId('start', HTMLElement);
  readonly #view = byId('report-view', HTMLElement);
  readonly #errorBox = byId('error-report', HTMLElement);
  readonly #notes = byId('report-notes', HTMLElement);
  readonly #reportInput = byId('file-report', HTMLInputElement);
  readonly #folderInput = byId('folder-report', HTMLInputElement);
  readonly #baselineInput = byId('file-baseline', HTMLInputElement);
  readonly #historyInput = byId('file-history', HTMLInputElement);
  readonly #sampleButtons = new Map<SampleName, HTMLButtonElement>();
  readonly #host: ReportHost;
  readonly #siteTitle = document.title;
  #viewer: ReportViewer | null = null;
  #sources: SourcesView | null = null;
  #report = 0;
  #format: ReportModel['run']['format'] = 'html';
  /** Which test an attachment belongs to, from the details shown so far. */
  readonly #testOf = new Map<string, number>();
  readonly #urls = new Map<string, Promise<string | null>>();

  constructor(options: ReportPageOptions) {
    this.#options = options;
    const open = (files: readonly InputFile[]): void => {
      this.open(files);
    };
    wireFilePicker(byId('pick-report', HTMLButtonElement), this.#reportInput, open);
    wireFilePicker(byId('pick-folder', HTMLButtonElement), this.#folderInput, open);
    onPicked(this.#baselineInput, (files) => {
      this.setBaseline(files);
    });
    onPicked(this.#historyInput, (files) => {
      this.addHistory(files);
    });
    for (const button of document.querySelectorAll<HTMLButtonElement>('#example-bar button[data-sample]')) {
      const sample = button.dataset.sample;
      if (!isSampleName(sample)) throw new Error(`TestDrift: unknown example "${String(sample)}".`);
      this.#sampleButtons.set(sample, button);
      button.addEventListener('click', () => {
        this.openSample(sample);
      });
    }
    this.#host = this.#createHost();
  }

  /** The address of the open view, so another part of the page can lead back to it. */
  get address(): string {
    return this.#viewer?.address ?? '#/overview';
  }

  openSample(sample: SampleName): void {
    void this.#request((policyText) => (requestId) => ({ type: 'open', requestId, input: { kind: 'sample', sample }, policyText }));
  }

  open(files: Files): void {
    void this.#withFiles(files, (input, policyText) => (requestId) => ({ type: 'open', requestId, input, policyText }));
  }

  setBaseline(files: Files | null): void {
    if (files === null) void this.#request((policyText) => (requestId) => ({ type: 'baseline', requestId, input: null, policyText }));
    else void this.#withFiles(files, (input, policyText) => (requestId) => ({ type: 'baseline', requestId, input, policyText }));
  }

  addHistory(files: Files): void {
    void this.#withFiles(files, (input, policyText) => (requestId) => ({ type: 'history', requestId, input, policyText }));
  }

  /** Judges the open report again, after the policy changed. */
  judge(): void {
    void this.#request((policyText) => (requestId) => ({ type: 'judge', requestId, policyText }));
  }

  async #withFiles(files: Files, build: (input: ReportInput, policyText: string | null) => (requestId: number) => WorkerRequest): Promise<void> {
    this.#busy.start();
    try {
      // Reading a dropped folder can take a moment.
      const input: ReportInput = { kind: 'files', files: await files };
      await this.#request((policyText) => build(input, policyText));
    } catch {
      this.#busy.stop();
      renderError(this.#errorBox, { kind: 'input', message: 'The browser could not read these files. Drop them again, or use the buttons.', path: null, entry: null });
    }
  }

  async #request(build: (policyText: string | null) => (requestId: number) => WorkerRequest): Promise<void> {
    this.#busy.start();
    const response = await this.#latest.take(this.#options.client.call(build(this.#options.policyText())));
    // A newer request is on its way; its answer ends the busy state.
    if (response === null) return;
    this.#busy.stop();
    if (response.type === 'error') {
      renderError(this.#errorBox, response.error);
      this.#errorBox.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (response.type !== 'report') return;
    renderError(this.#errorBox, null);
    this.#show(response.report, response.model, response.sources);
  }

  #show(report: number, model: ReportModel, sources: SourcesView): void {
    const opened = report !== this.#report;
    this.#report = report;
    this.#sources = sources;
    this.#format = model.run.format;
    // The start screen makes room for a report of one's own.
    this.#start.hidden = sources.sample === null;
    for (const [sample, button] of this.#sampleButtons) button.setAttribute('aria-pressed', String(sample === sources.sample));
    this.#notes.textContent = sources.notes.join(' ');
    this.#notes.hidden = sources.notes.length === 0;
    document.body.dataset.report = sources.sample === null ? 'own' : 'example';
    // Tells several open reports apart in the tabs of the browser.
    document.title = sources.sample === null ? `${model.verdict} · ${model.title}` : this.#siteTitle;
    if (this.#viewer === null) {
      this.#viewer = new ReportViewer(model, this.#host, {
        routing: true,
        noBaseline: () => this.#noBaseline(),
        noHistory: () => this.#noHistory(),
        actions: () => this.#actions(),
        facts: () => this.#facts(),
      });
      this.#view.replaceChildren(this.#viewer.element);
      return;
    }
    if (!opened) {
      this.#viewer.update(model);
      return;
    }
    this.#viewer.reset(model);
    this.#forgetFiles();
    if (sources.sample === null) window.scrollTo({ top: 0 });
  }

  #actions(): HTMLElement[] {
    const policy = h('button', { class: 'button', attrs: { type: 'button', id: 'open-policy', 'aria-haspopup': 'dialog', title: 'The limits that decide PASS, WARN, or FAIL' }, on: { click: this.#options.openPolicy } }, icon('sliders'), this.#options.policyName());
    if (this.#sources?.sample !== null) return [policy];
    return [
      policy,
      h('button', { class: 'button', attrs: { type: 'button', id: 'open-another' }, on: { click: () => { this.#reportInput.click(); } } }, icon('open'), 'Open another report'),
      h('button', { class: 'icon-button', attrs: { type: 'button', id: 'open-folder', 'aria-label': 'Open a report folder', title: 'Open a report folder' }, on: { click: () => { this.#folderInput.click(); } } }, icon('folder')),
    ];
  }

  #facts(): HTMLElement[] {
    const baseline = this.#sources?.baseline ?? null;
    if (baseline === null) return [];
    return [
      h(
        'span',
        { class: 'baseline-fact' },
        h('span', { text: `compared with ${baseline}`, attrs: { id: 'baseline-label' } }),
        h('button', { class: 'fact-remove', attrs: { type: 'button', 'aria-label': `Stop comparing with ${baseline}`, title: 'Stop comparing' }, on: { click: () => { this.setBaseline(null); } } }, icon('close')),
      ),
    ];
  }

  #noBaseline(): HTMLElement {
    return dropCard({
      id: 'drop-baseline',
      target: 'baseline',
      title: 'What changed since another run?',
      note: 'Drop the report of the main branch, or of any earlier run, to see new failures, fixed tests, and tests that became slower.',
      button: 'Choose the other report',
      pick: () => {
        this.#baselineInput.click();
      },
    });
  }

  #noHistory(): HTMLElement {
    return dropCard({
      id: 'drop-history',
      target: 'history',
      title: 'Which tests drift?',
      note: 'Drop reports of earlier runs, several at once, or a history file from the command line. Tests that go back and forth stand out at once.',
      button: 'Choose earlier reports',
      pick: () => {
        this.#historyInput.click();
      },
    });
  }

  #createHost(): ReportHost {
    // The hint depends on the open report, so it is read when it is needed.
    const hint = (): string => (this.#format === 'html' ? 'open the whole playwright-report folder, not only index.html, to see it.' : 'open the folder that holds the report and its test-results to see it.');
    return {
      details: async (test) => {
        const response = await this.#options.client.call((requestId) => ({ type: 'details', requestId, report: this.#report, test }));
        if (response.type !== 'details') throw new Error('The Worker sent no details.');
        for (const attachment of response.details.attempts.flatMap((attempt) => attempt.attachments)) {
          if (attachment.path !== null) this.#testOf.set(attachment.path, test);
        }
        return response.details;
      },
      attachmentUrl: (attachment) => this.#urlOf(attachment),
      get missingFileHint() {
        return hint();
      },
      linkable: false,
    };
  }

  #urlOf(attachment: AttachmentView): Promise<string | null> {
    const { path } = attachment;
    if (path === null) return Promise.resolve(attachment.base64 === null ? null : this.#urlOfBase64(attachment, attachment.base64));
    const bundled = this.#sources?.sample === 'broken' ? SAMPLE_FILES.get(path) : undefined;
    if (bundled !== undefined) return Promise.resolve(bundled);
    const known = this.#urls.get(path) ?? this.#requestFile(path);
    this.#urls.set(path, known);
    return known;
  }

  async #requestFile(path: string): Promise<string | null> {
    const response = await this.#options.client.call((requestId) => ({ type: 'attachment', requestId, report: this.#report, test: this.#testOf.get(path) ?? -1, path }));
    return response.type === 'attachment' && response.file !== null ? URL.createObjectURL(response.file) : null;
  }

  /** Images that a JSON report holds inline; other content is not offered. */
  #urlOfBase64({ kind, contentType }: AttachmentView, base64: string): string | null {
    if (kind !== 'image' && kind !== 'video') return null;
    const key = `${contentType}:${String(base64.length)}:${base64.slice(-64)}`;
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
    this.#urls.set(key, Promise.resolve(url));
    return url;
  }

  /** Frees the files of the report that was open before. */
  #forgetFiles(): void {
    for (const url of this.#urls.values()) {
      void url.then((address) => {
        if (address !== null) URL.revokeObjectURL(address);
      });
    }
    this.#urls.clear();
    this.#testOf.clear();
  }
}
