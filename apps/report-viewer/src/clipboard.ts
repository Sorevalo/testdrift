// Copying text. Reports are often opened from plain-HTTP servers such as a
// Jenkins artifact page, where the Clipboard API does not exist, so there is a
// fallback through a selected text field.
import { h, icon, type IconName } from './dom.js';

const FEEDBACK_MS = 1600;

function copyThroughSelection(text: string): boolean {
  const field = h('textarea', { class: 'offscreen', attrs: { readonly: true, 'aria-hidden': 'true', tabindex: -1 } });
  field.value = text;
  // Inside an open dialog only its own elements can take the focus.
  const active = document.activeElement;
  (document.querySelector('dialog[open]') ?? document.body).append(field);
  field.select();
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- the only way to copy outside a secure context.
  const copied = document.execCommand('copy');
  field.remove();
  if (active instanceof HTMLElement) active.focus({ preventScroll: true });
  return copied;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Missing outside secure contexts (a TypeError) or refused by the browser.
    return copyThroughSelection(text);
  }
}

/** A button that copies what `text` returns and says so for a moment. */
export function copyButton(label: string, text: () => string | Promise<string>, options: { readonly class?: string; readonly icon?: IconName; readonly title?: string; readonly id?: string } = {}): HTMLButtonElement {
  const word = h('span', { class: 'button-label', text: label });
  const button = h(
    'button',
    { class: options.class ?? 'button', attrs: { type: 'button', title: options.title ?? null, id: options.id ?? null } },
    icon(options.icon ?? 'copy'),
    word,
  );
  let timer: number | undefined;
  button.addEventListener('click', () => {
    void Promise.resolve(text())
      .then(copyText)
      .then((copied) => {
        word.textContent = copied ? 'Copied' : 'Copy failed';
        button.classList.toggle('is-done', copied);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          word.textContent = label;
          button.classList.remove('is-done');
        }, FEEDBACK_MS);
      });
  });
  return button;
}
