// The Spec Scan (Lite) tab: core's scanSpecLite runs in the Worker on the
// pasted source. The results are a heuristic preview; the page says so and
// names the ESLint plugin as authoritative.
import type { SpecScanResult } from '@sorevalo/testdrift-core';
import { busyIndicator } from './busy.js';
import type { Send } from './client.js';
import { byId, el } from './dom.js';
import type { WorkerResponse } from './protocol.js';
import { renderError } from './render.js';
import { SPEC_SAMPLES, isSpecSampleName } from './spec-samples.js';

function plural(count: number, singular: string): string {
  return `${String(count)} ${count === 1 ? singular : `${singular}s`}`;
}

/** One line per notice and finding, in core's order (by line, then rule). */
function findingNodes(result: SpecScanResult): HTMLElement[] {
  const nodes = result.notices.map((notice) =>
    el('div', { className: 'finding' }, [el('span', { className: 'pill MUTED', text: 'notice' }), el('span', { text: notice })]),
  );
  if (result.findings.length === 0) {
    nodes.push(el('div', { className: 'finding' }, [el('span', { className: 'pill PASS', text: 'No heuristic findings.' })]));
  }
  for (const finding of result.findings) {
    nodes.push(
      el('div', { className: 'finding' }, [
        el('span', { className: 'pill WARN', text: finding.rule }),
        el('span', { text: `Line ${String(finding.line)}: ${finding.message}` }),
      ]),
    );
  }
  return nodes;
}

export class SpecScan {
  readonly #send: Send;
  readonly #input = byId('spec-input', HTMLTextAreaElement);
  readonly #busy = busyIndicator({
    host: byId('spec-host', HTMLElement),
    region: byId('spec-results', HTMLElement),
    status: byId('busy-spec', HTMLElement),
  });
  readonly #summary = byId('spec-summary', HTMLElement);
  readonly #findings = byId('spec-findings', HTMLElement);
  readonly #errorBox = byId('error-spec', HTMLElement);

  constructor(send: Send) {
    this.#send = send;
    for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-spec-sample]')) {
      const sample = button.dataset.specSample;
      if (!isSpecSampleName(sample)) throw new Error(`TestDrift: unknown spec sample "${String(sample)}".`);
      button.addEventListener('click', () => {
        this.#input.value = SPEC_SAMPLES[sample];
        this.scan();
      });
    }
    byId('run-spec-scan', HTMLButtonElement).addEventListener('click', () => {
      this.scan();
    });
  }

  scan(): void {
    const source = this.#input.value;
    this.#busy.start();
    this.#send((requestId) => ({ type: 'scan-spec', requestId, source }));
  }

  handle(response: WorkerResponse): void {
    this.#busy.stop();
    if (response.type === 'error') {
      renderError(this.#errorBox, response.error, 'Could not scan this spec.');
      return;
    }
    if (response.type !== 'spec-scan') return;
    renderError(this.#errorBox, null);
    const { result } = response;
    this.#summary.textContent = plural(result.findings.length, 'finding');
    this.#findings.replaceChildren(...findingNodes(result));
  }
}
