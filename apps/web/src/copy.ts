// "Copy PR Markdown" buttons with short Copied / Copy failed feedback.

const COPY_FEEDBACK_MS = 1200;

export function wireCopyButton(button: HTMLButtonElement, text: () => string): void {
  const label = button.textContent;
  button.addEventListener('click', () => {
    // The Clipboard API is missing outside secure contexts, so failures include a thrown TypeError.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text()))
      .then(
        () => {
          button.textContent = 'Copied';
        },
        () => {
          button.textContent = 'Copy failed';
        },
      )
      .finally(() => {
        setTimeout(() => {
          button.textContent = label;
        }, COPY_FEEDBACK_MS);
      });
  });
}
