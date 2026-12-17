// WAI-ARIA tabs: aria-selected, aria-controls, roving tabindex, and
// ArrowLeft / ArrowRight / Home / End with automatic activation.

/** Index of the tab a key moves to, or null for keys the tab list ignores. */
export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowRight':
      return (current + 1) % count;
    case 'ArrowLeft':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** Wires a tab list; `onSelect` runs with the newly shown panel. */
export function initTabs(tablist: HTMLElement, onSelect: (panel: HTMLElement) => void = () => undefined): void {
  const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const panelOf = (tab: HTMLButtonElement): HTMLElement => {
    const panel = document.getElementById(tab.getAttribute('aria-controls') ?? '');
    if (panel === null) throw new Error(`TestDrift: tab #${tab.id} controls no panel.`);
    return panel;
  };
  const select = (selected: HTMLButtonElement, focus: boolean): void => {
    for (const tab of tabs) {
      const on = tab === selected;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      panelOf(tab).hidden = !on;
    }
    onSelect(panelOf(selected));
    if (focus) selected.focus();
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      select(tab, false);
    });
    tab.addEventListener('keydown', (event) => {
      const next = nextTabIndex(event.key, index, tabs.length);
      const target = next === null ? undefined : tabs[next];
      if (target === undefined) return;
      event.preventDefault();
      select(target, true);
    });
  });
}
