import { describe, expect, it } from 'vitest';
import { ANNOTATION_REASON_PATTERN } from '../src/index.js';

describe('ANNOTATION_REASON_PATTERN', () => {
  it.each(['JIRA-123', 'fixed in AB2-9', '#42', 'see https://example.org/issues/1', 'http://example.org'])('accepts %j', (text) => {
    expect(ANNOTATION_REASON_PATTERN.test(text)).toBe(true);
  });

  it.each(['jira-123', 'A-1', '#abc', 'ftp://example.org', 'flaky on CI', ''])('rejects %j', (text) => {
    expect(ANNOTATION_REASON_PATTERN.test(text)).toBe(false);
  });

  it('has no flags, so repeated test() calls are stateless', () => {
    expect(ANNOTATION_REASON_PATTERN.flags).toBe('');
    expect([1, 2, 3].map(() => ANNOTATION_REASON_PATTERN.test('#1'))).toEqual([true, true, true]);
  });

  it('compiles with the u flag, as eslint-plugin-playwright builds it', () => {
    const unicode = new RegExp(ANNOTATION_REASON_PATTERN.source, 'u');
    for (const text of ['JIRA-123', '#42', 'https://example.org', 'nothing here']) {
      expect(unicode.test(text)).toBe(ANNOTATION_REASON_PATTERN.test(text));
    }
  });
});
