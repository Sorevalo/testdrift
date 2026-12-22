// The inline error under what it belongs to (AGENTS.md §8: never an alert).
import { el } from './dom.js';
import type { ErrorView } from './protocol.js';

/**
 * Shows an error with its JSON path after a short lead ("Could not open this
 * report."), and an optional closing note; hides the box for null.
 */
export function renderError(box: HTMLElement, error: ErrorView | null, lead = 'Could not open this report.', note = ''): void {
  if (error === null) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  box.replaceChildren(el('strong', { text: `${lead} ` }), error.message);
  // A problem with the files themselves has no place inside a file.
  if (error.path !== null) box.append(' ', el('code', { text: error.entry === null ? error.path : `${error.entry} › ${error.path}` }));
  if (note !== '') box.append(` ${note}`);
  box.hidden = false;
}
