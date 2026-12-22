// The policy panel. It starts from the built-in default, which the Worker
// sends from core, and every edit, import, and export is validated by core in
// the Worker, so errors show the same message and JSON path as the CLI. Only
// a valid policy is applied, at once and next to the open report; nothing is
// stored, so a reload returns to the default.
import type { Policy } from '@sorevalo/testdrift-core';
import { busyIndicator } from './busy.js';
import { Latest, type AnalyzerClient } from './client.js';
import { byId } from './dom.js';
import { renderError } from './error-box.js';
import { downloadText, wireFilePicker } from './files.js';
import { POLICY_FIELDS, fieldForPath, inputText, parseInput, policyJson, valuesFromPolicy, type FieldValue } from './policy-form.js';
import type { ErrorView, PolicyInput } from './protocol.js';

export const POLICY_FILE_NAME = 'testdrift.policy.json';

/** What a policy request is for. */
type Action = { readonly kind: 'init' | 'reset' | 'edit' | 'export' } | { readonly kind: 'import'; readonly name: string };

export class PolicyEditor {
  readonly #client: AnalyzerClient;
  readonly #onChange: () => void;
  readonly #latest = new Latest();
  readonly #panel = byId('policy-panel', HTMLDialogElement);
  readonly #inputs = new Map(POLICY_FIELDS.map((field) => [field.inputId, byId(field.inputId, HTMLInputElement)]));
  readonly #fieldsets = [...this.#panel.querySelectorAll('fieldset')];
  readonly #buttons = ['import-policy', 'export-policy', 'reset-policy'].map((id) => byId(id, HTMLButtonElement));
  readonly #source = byId('policy-source', HTMLElement);
  readonly #errorBox = byId('error-policy', HTMLElement);
  /** Shown while an imported file is read and checked; edits are tiny and never show it. */
  readonly #busy = busyIndicator({
    host: byId('policy-host', HTMLElement),
    region: byId('policy-fields', HTMLElement),
    status: byId('busy-policy', HTMLElement),
  });
  readonly #values = new Map<string, FieldValue>();
  /** The applied policy as JSON; null until the default arrived (reports are then judged with the default). */
  #appliedText: string | null = null;
  #defaultText: string | null = null;
  #imported: { readonly name: string; readonly text: string } | null = null;

  constructor(client: AnalyzerClient, onChange: () => void) {
    this.#client = client;
    this.#onChange = onChange;
    for (const field of POLICY_FIELDS) {
      const input = this.#input(field.inputId);
      const update = (): void => {
        this.#values.set(field.inputId, field.kind === 'boolean' ? input.checked : parseInput(field, input.value));
        void this.#request({ kind: 'edit' }, { kind: 'text', text: policyJson(this.#values) });
      };
      input.addEventListener(field.kind === 'boolean' ? 'change' : 'input', update);
    }
    wireFilePicker(byId('import-policy', HTMLButtonElement), byId('file-policy', HTMLInputElement), ([picked]) => {
      if (picked !== undefined) void this.#request({ kind: 'import', name: picked.file.name }, { kind: 'file', file: picked.file });
    });
    byId('export-policy', HTMLButtonElement).addEventListener('click', () => {
      void this.#request({ kind: 'export' }, { kind: 'text', text: policyJson(this.#values) });
    });
    byId('reset-policy', HTMLButtonElement).addEventListener('click', () => {
      void this.#request({ kind: 'reset' }, { kind: 'default' });
    });
    byId('close-policy', HTMLButtonElement).addEventListener('click', () => {
      this.close();
    });
    this.#panel.addEventListener('keydown', (event) => {
      // The panel does not block the page, so the browser leaves Escape to us.
      if (event.key === 'Escape') this.close();
    });
    void this.#request({ kind: 'init' }, { kind: 'default' });
  }

  /** Policy JSON for the report: the last valid policy, or null for the built-in default. */
  get policyText(): string | null {
    return this.#appliedText;
  }

  /** The policy in two words, for the button that opens the panel. */
  get name(): string {
    const text = this.#appliedText;
    if (text === null || text === this.#defaultText) return 'Default policy';
    return this.#imported?.text === text ? this.#imported.name : 'Edited policy';
  }

  open(): void {
    if (this.#panel.open) return;
    this.#panel.show();
    document.body.classList.add('has-panel');
    byId('close-policy', HTMLButtonElement).focus();
  }

  close(): void {
    this.#panel.close();
    document.body.classList.remove('has-panel');
    // The button is rebuilt with every report, so it is looked up again.
    document.getElementById('open-policy')?.focus();
  }

  #input(inputId: string): HTMLInputElement {
    const input = this.#inputs.get(inputId);
    if (input === undefined) throw new Error(`TestDrift: no policy input #${inputId}.`);
    return input;
  }

  async #request(action: Action, input: PolicyInput): Promise<void> {
    if (action.kind === 'import') this.#busy.start();
    else this.#busy.stop();
    const response = await this.#latest.take(this.#client.call((requestId) => ({ type: 'policy', requestId, input })));
    if (response === null) return;
    this.#busy.stop();
    if (response.type === 'error') {
      this.#showError(action, response.error);
      return;
    }
    if (response.type !== 'policy') return;
    this.#apply(action, response.policy);
    if (action.kind === 'export') downloadText(POLICY_FILE_NAME, response.fileText);
  }

  #apply(action: Action, policy: Policy): void {
    const text = JSON.stringify(policy);
    const previous = this.#appliedText;
    this.#appliedText = text;
    if (action.kind === 'init') this.#defaultText = text;
    if (action.kind === 'reset') this.#imported = null;
    if (action.kind === 'import') this.#imported = { name: action.name, text };
    // Edits keep what the user typed; a new policy replaces every value.
    if (action.kind === 'init' || action.kind === 'reset' || action.kind === 'import') this.#fill(policy);
    for (const fieldset of this.#fieldsets) fieldset.disabled = false;
    for (const button of this.#buttons) button.disabled = false;
    renderError(this.#errorBox, null);
    this.#markInvalid(null);
    this.#source.textContent = this.#describe(text);
    // The first report was already judged with the default, so only later changes judge it again.
    if (action.kind !== 'init' && text !== previous) this.#onChange();
  }

  #fill(policy: Policy): void {
    for (const [inputId, value] of valuesFromPolicy(policy)) {
      this.#values.set(inputId, value);
      const input = this.#input(inputId);
      if (typeof value === 'boolean') input.checked = value;
      else {
        const field = POLICY_FIELDS.find((candidate) => candidate.inputId === inputId);
        if (field !== undefined) input.value = inputText(field, value);
      }
    }
  }

  #describe(text: string): string {
    if (this.#imported?.text === text) return `Imported from ${this.#imported.name}.`;
    if (text === this.#defaultText) return 'Built-in default policy.';
    return 'Edited policy.';
  }

  #showError(action: Action, error: ErrorView): void {
    if (action.kind === 'import') {
      renderError(this.#errorBox, error, 'Could not import this policy.', 'The current policy is unchanged.');
      return;
    }
    renderError(this.#errorBox, error, 'Policy not applied.', 'The verdict still uses the last valid policy.');
    this.#markInvalid(error.path === null ? null : (fieldForPath(error.path)?.inputId ?? null));
  }

  /** Marks the input a policy error points at, so it is announced and outlined. */
  #markInvalid(inputId: string | null): void {
    for (const [id, input] of this.#inputs) {
      if (id === inputId) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }
}
