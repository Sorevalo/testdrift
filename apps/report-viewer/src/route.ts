// The view as a URL fragment, so a reload, the back button, and a shared link
// lead to the same place: `#/tests?q=status%3Afailed&test=<identity>`. The
// fragment never leaves the browser, and nothing else is stored.

export const TABS = ['overview', 'tests', 'timeline', 'changes', 'history'] as const;
export type Tab = (typeof TABS)[number];

export const GROUPINGS = ['status', 'problem', 'file', 'project', 'tag', 'none'] as const;
export type Grouping = (typeof GROUPINGS)[number];

export const SORTINGS = ['default', 'slowest'] as const;
export type Sorting = (typeof SORTINGS)[number];

export interface Route {
  readonly tab: Tab;
  readonly query: string;
  readonly group: Grouping;
  readonly sort: Sorting;
  /** Identity of the open test. */
  readonly test: string | null;
}

export const HOME: Route = { tab: 'overview', query: '', group: 'status', sort: 'default', test: null };

function oneOf<T extends string>(values: readonly T[], value: string | null, fallback: T): T {
  return values.find((candidate) => candidate === value) ?? fallback;
}

function splitHash(hash: string): [path: string, search: string] {
  const [path = '', search = ''] = hash.replace(/^#\/?/, '').split('?', 2);
  return [path, search];
}

/** True for an address of a report view, and for none at all. */
export function isReportAddress(hash: string): boolean {
  const [path] = splitHash(hash);
  return path === '' || TABS.some((tab) => tab === path);
}

export function parseRoute(hash: string): Route {
  const [path, search] = splitHash(hash);
  const params = new URLSearchParams(search);
  return {
    tab: oneOf(TABS, path, HOME.tab),
    query: params.get('q') ?? '',
    group: oneOf(GROUPINGS, params.get('group'), HOME.group),
    sort: oneOf(SORTINGS, params.get('sort'), HOME.sort),
    test: params.get('test'),
  };
}

export function formatRoute(route: Route): string {
  const params = new URLSearchParams();
  if (route.query !== '') params.set('q', route.query);
  if (route.group !== HOME.group) params.set('group', route.group);
  if (route.sort !== HOME.sort) params.set('sort', route.sort);
  if (route.test !== null) params.set('test', route.test);
  const search = params.toString();
  return `#/${route.tab}${search === '' ? '' : `?${search}`}`;
}
