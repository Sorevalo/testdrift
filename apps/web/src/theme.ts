// Day / Night switch. Night is the default for everyone through
// `data-theme="dark"` in the markup; the switch only flips that attribute.
// Nothing is stored, so a reload returns to Night.

export type Theme = 'dark' | 'light';

export function currentTheme(root: HTMLElement): Theme {
  return root.dataset.theme === 'light' ? 'light' : 'dark';
}

export function initThemeSwitch(root: HTMLElement, button: HTMLButtonElement): void {
  const sync = (): void => {
    const night = currentTheme(root) === 'dark';
    button.setAttribute('aria-checked', String(night));
    button.title = night ? 'Night theme (switch to Day)' : 'Day theme (switch to Night)';
  };
  button.addEventListener('click', () => {
    root.dataset.theme = currentTheme(root) === 'dark' ? 'light' : 'dark';
    sync();
  });
  sync();
}
