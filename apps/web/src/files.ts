// File input on the page: pick buttons, drop zones, and the blob: download
// used by the policy export. Files are handed to the Worker unread.
import { el } from './dom.js';

/** A blob: URL lives this long after the download starts, then it is revoked. */
const REVOKE_DELAY_MS = 10_000;

/** Opens the hidden file input from a button and passes the chosen file on. */
export function wireFilePicker(button: HTMLButtonElement, input: HTMLInputElement, onFile: (file: File) => void): void {
  button.addEventListener('click', () => {
    input.click();
  });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file !== undefined) onFile(file);
    // Lets the same file be picked again after it was edited.
    input.value = '';
  });
}

/** Accepts the first file dropped on a zone. */
export function wireDropZone(zone: HTMLElement, onFile: (file: File) => void): void {
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    zone.classList.add('dragover');
  });
  zone.addEventListener('dragleave', () => {
    zone.classList.remove('dragover');
  });
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('dragover');
    const file = event.dataTransfer?.files[0];
    if (file !== undefined) onFile(file);
  });
}

/** Saves text as a file through a blob: URL; nothing leaves the browser. */
export function downloadText(fileName: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { attrs: { href: url, download: fileName } });
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, REVOKE_DELAY_MS);
}
