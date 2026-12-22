// Buttons that copy a command, with a short answer on the button itself.
import { copyText } from '../../report-viewer/src/clipboard.js';

const COPY_FEEDBACK_MS = 1200;

/** Wires every `<button data-copy="text">` below `root`. */
export function wireCopyButtons(root: HTMLElement): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>('button[data-copy]')) {
    const label = button.textContent;
    let reset = 0;
    button.addEventListener('click', () => {
      void copyText(button.dataset.copy ?? '').then((copied) => {
        button.textContent = copied ? 'Copied' : 'Copy failed';
        clearTimeout(reset);
        reset = window.setTimeout(() => {
          button.textContent = label;
        }, COPY_FEEDBACK_MS);
      });
    });
  }
}
