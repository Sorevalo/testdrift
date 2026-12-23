// Switches between the report and Spec Scan. Both are addresses of the same
// page (`#/tests?…`, `#/spec-scan`), so links, reloads, and the back button
// work, and an open report stays open.

export type View = 'report' | 'spec-scan';

export function viewOf(hash: string): View {
  return /^#\/?spec-scan(?:\?|$)/.test(hash) ? 'spec-scan' : 'report';
}

/**
 * A report of one's own lives in this page only, and going back would not
 * bring it back. While one is open, the guides and the legal pages open in a
 * new tab.
 */
export function openPagesBesideReport(ownReport: boolean): void {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('.site-nav a:not([data-view]), .site-footer a[href^="/"]')) {
    link.target = ownReport ? '_blank' : '';
    link.title = ownReport ? 'Opens in a new tab, so that your report stays open' : '';
  }
}

export interface NavigationOptions {
  readonly links: readonly HTMLAnchorElement[];
  readonly panels: Readonly<Record<View, HTMLElement>>;
  /** Where the report was left. */
  readonly reportAddress: () => string;
}

export function initNavigation({ links, panels, reportAddress }: NavigationOptions): void {
  const show = (view: View): void => {
    for (const link of links) {
      if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    panels.report.hidden = view !== 'report';
    panels['spec-scan'].hidden = view !== 'spec-scan';
  };
  const sync = (): void => {
    show(viewOf(location.hash));
  };
  for (const link of links) {
    link.addEventListener('click', (event) => {
      // Back to the test that was open, not to the first screen.
      if (link.dataset.view !== 'report') return;
      event.preventDefault();
      if (viewOf(location.hash) === 'spec-scan') history.pushState(null, '', reportAddress());
      sync();
    });
  }
  window.addEventListener('hashchange', sync);
  window.addEventListener('popstate', sync);
  sync();
}
