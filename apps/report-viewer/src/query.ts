// The search box of the Tests view: free words plus a few fields, all of
// which must match. `-` in front of a term excludes it, quotes keep words
// together: `voucher status:failed project:firefox -@slow "saved card"`.
import type { ReportModel, TestView } from '@sorevalo/testdrift-core';

export const QUERY_FIELDS = ['status', 'project', 'file', 'tag', 'problem', 'is'] as const;
export type QueryField = (typeof QUERY_FIELDS)[number];

export interface Term {
  readonly field: QueryField | 'text';
  readonly value: string;
  readonly exclude: boolean;
}

/** What `is:` accepts. */
export const FLAGS = ['new-failure', 'still-failing', 'fixed', 'new-flaky', 'slower', 'faster', 'added', 'retried', 'slow', 'no-reason'] as const;
export type Flag = (typeof FLAGS)[number];

export function parseQuery(text: string): Term[] {
  const terms: Term[] = [];
  for (const match of text.matchAll(/(-?)(?:([a-z]+):)?(?:"([^"]*)"?|(\S+))/gi)) {
    const [, minus = '', name, quoted, word] = match;
    const field = QUERY_FIELDS.find((candidate) => candidate === name?.toLowerCase());
    const plain = quoted ?? word ?? '';
    // An unknown field, as in `getByRole:`, is ordinary text.
    const value = (field === undefined && name !== undefined ? `${name}:${plain}` : plain).toLowerCase();
    if (value === '') continue;
    if (field === undefined && value.startsWith('@') && value.length > 1) terms.push({ field: 'tag', value: value.slice(1), exclude: minus !== '' });
    else terms.push({ field: field ?? 'text', value: field === 'tag' ? value.replace(/^@/, '') : value, exclude: minus !== '' });
  }
  return terms;
}

function hasFlag(test: TestView, flag: string): boolean {
  if (flag === 'retried') return test.attempts > 1;
  if (flag === 'slow') return test.slowOutlier;
  if (flag === 'no-reason') return test.skippedWithoutReason;
  return test.change === flag;
}

/** The text a free word is looked up in. */
export function searchText(test: TestView): string {
  return [test.title, test.file, test.project, test.note ?? '', ...test.tags.map((tag) => `@${tag}`)].join('\n').toLowerCase();
}

function matchesTerm(test: TestView, term: Term, haystack: string, problemId: string | undefined): boolean {
  switch (term.field) {
    case 'text':
      return haystack.includes(term.value);
    case 'status':
      return test.status === term.value;
    case 'project':
      return test.project.toLowerCase().includes(term.value);
    case 'file':
      return test.file.toLowerCase().includes(term.value);
    case 'tag':
      return test.tags.some((tag) => tag.toLowerCase() === term.value);
    case 'problem':
      return problemId === term.value;
    case 'is':
      return hasFlag(test, term.value);
  }
}

/** Indexes of the tests that match every term, in the order of the model. */
export function filterTests(model: ReportModel, terms: readonly Term[], texts: readonly string[]): number[] {
  const found: number[] = [];
  model.tests.forEach((test, index) => {
    const problemId = test.problem === null ? undefined : model.problems[test.problem]?.id;
    if (terms.every((term) => matchesTerm(test, term, texts[index] ?? '', problemId) !== term.exclude)) found.push(index);
  });
  return found;
}

/** Replaces every term of one field in a query, or removes them for null. */
export function withField(text: string, field: QueryField, value: string | null): string {
  const rest = text.replace(new RegExp(`(^|\\s)-?${field}:(?:"[^"]*"?|\\S+)`, 'gi'), ' ').replace(/\s+/g, ' ').trim();
  if (value === null) return rest;
  const term = `${field}:${/\s/.test(value) ? `"${value}"` : value}`;
  return rest === '' ? term : `${rest} ${term}`;
}
