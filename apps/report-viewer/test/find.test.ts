// Finding tests: the search box, the groups of the list, and the addresses.
import { describe, expect, it } from 'vitest';
import { FLAGS, filterTests, parseQuery, searchText, withField } from '../src/query.js';
import { GROUPINGS, HOME, SORTINGS, TABS, formatRoute, isReportAddress, parseRoute, type Route } from '../src/route.js';
import { groupTests, testById } from '../src/tests.js';
import { MODEL } from './model.js';

const texts = MODEL.tests.map(searchText);
const find = (query: string): number[] => filterTests(MODEL, parseQuery(query), texts);
const count = (query: string): number => find(query).length;

describe('the search box', () => {
  it('reads words, fields, quotes, tags, and exclusions', () => {
    expect(parseQuery('Voucher status:failed -@Slow "saved card" -project:"Mobile Safari" tag:@smoke')).toEqual([
      { field: 'text', value: 'voucher', exclude: false },
      { field: 'status', value: 'failed', exclude: false },
      { field: 'tag', value: 'slow', exclude: true },
      { field: 'text', value: 'saved card', exclude: false },
      { field: 'project', value: 'mobile safari', exclude: true },
      { field: 'tag', value: 'smoke', exclude: false },
    ]);
  });

  it('takes an unknown field, a lone sign, and half a quote as text', () => {
    expect(parseQuery('getByRole:button')).toEqual([{ field: 'text', value: 'getbyrole:button', exclude: false }]);
    expect(parseQuery('@ "open')).toEqual([{ field: 'text', value: '@', exclude: false }, { field: 'text', value: 'open', exclude: false }]);
    expect(parseQuery('  -  ""  ')).toEqual([{ field: 'text', value: '-', exclude: false }]);
    expect(parseQuery('')).toEqual([]);
  });

  it('finds titles, errors, files, projects, and tags; every term has to match', () => {
    expect(count('')).toBe(50);
    expect(count('status:failed')).toBe(14);
    expect(count('order-total')).toBe(2);
    expect(count('ORDER-TOTAL project:phone')).toBe(1);
    expect(count('@critical')).toBeGreaterThan(0);
    expect(count('@critical') + count('-@critical')).toBe(50);
    expect(count('file:cart status:flaky')).toBe(2);
    expect(count('no such words')).toBe(0);
  });

  it('knows every flag that the views use, and nothing else', () => {
    expect(count('is:new-failure')).toBe(14);
    expect(count('is:retried')).toBe(16);
    expect(count('is:no-reason')).toBe(2);
    for (const flag of FLAGS) expect(() => find(`is:${flag}`)).not.toThrow();
    expect(count('is:constructor')).toBe(0);
  });

  it('changes one field of a query and keeps the rest', () => {
    expect(withField('cart status:failed @x', 'status', 'flaky')).toBe('cart @x status:flaky');
    expect(withField('cart -status:failed', 'status', null)).toBe('cart');
    expect(withField('', 'project', 'Mobile Safari')).toBe('project:"Mobile Safari"');
    expect(withField('project:"Mobile Safari" cart', 'project', null)).toBe('cart');
  });
});

describe('groups of the list', () => {
  const everything = MODEL.tests.map((_, index) => index);

  it('show what needs attention first', () => {
    const groups = groupTests(MODEL, everything, 'status');
    expect(groups.map((group) => [group.label, group.tests.length])).toEqual([['Failed', 14], ['Flaky', 2], ['Skipped', 4], ['Passed', 30]]);
  });

  it('follow the problems of the overview, with everything else at the end', () => {
    const groups = groupTests(MODEL, everything, 'problem');
    expect(groups.slice(0, -1).map((group) => group.key)).toEqual(MODEL.problems.map((problem) => problem.id));
    expect(groups.at(-1)).toMatchObject({ label: 'No problem' });
  });

  it('hold every test at least once, whatever they group by', () => {
    for (const grouping of GROUPINGS) {
      const members = new Set(groupTests(MODEL, everything, grouping).flatMap((group) => group.tests));
      expect(members.size, grouping).toBe(50);
    }
    expect(groupTests(MODEL, [], 'none')).toEqual([]);
  });
});

describe('addresses', () => {
  it('lead back to exactly the same place', () => {
    const places: Route[] = [
      HOME,
      { tab: 'tests', query: 'status:failed "a & b" #x?y=%20', group: 'file', sort: 'slowest', test: 'abc|Mobile Chrome' },
      ...TABS.map((tab) => ({ ...HOME, tab })),
      ...GROUPINGS.map((group) => ({ ...HOME, tab: 'tests' as const, group })),
      ...SORTINGS.map((sort) => ({ ...HOME, tab: 'tests' as const, sort })),
    ];
    for (const place of places) expect(parseRoute(formatRoute(place))).toEqual(place);
  });

  it('that make no sense lead to the overview', () => {
    for (const hash of ['', '#', '#/nope', '#/__proto__?group=constructor&sort=x']) expect(parseRoute(hash)).toEqual({ ...HOME, query: '' });
    expect(['', '#/tests?q=x', '#overview'].map(isReportAddress)).toEqual([true, true, true]);
    expect(['#/spec-scan', '#/toString'].map(isReportAddress)).toEqual([false, false]);
  });

  it('may name a test that another report has', () => {
    expect(testById(MODEL, MODEL.tests[3]?.id ?? '')).toBe(MODEL.tests[3]);
    expect(testById(MODEL, 'gone')).toBeUndefined();
    expect(testById(MODEL, null)).toBeUndefined();
  });
});
