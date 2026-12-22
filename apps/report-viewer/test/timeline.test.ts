// The timeline: joining bars that are too thin to see, and round axis steps.
import { describe, expect, it } from 'vitest';
import type { TimelineBarView } from '@sorevalo/testdrift-core';
import { axisTicks, mergeBars } from '../src/timeline.js';

const bar = (test: number, lane: number, offsetMs: number, durationMs: number, failed: 0 | 1 = 0): TimelineBarView => [test, 0, lane, offsetMs, durationMs, failed];

describe('bars', () => {
  it('stay as they are when each one can be seen', () => {
    const bars = [bar(0, 0, 0, 100), bar(1, 0, 100, 50), bar(2, 1, 0, 20)];
    expect(mergeBars(bars, 10).map((merged) => [merged.bar, merged.count])).toEqual(bars.map((entry) => [entry, 1]));
  });

  it('are joined with their neighbours in the lane when they are too thin', () => {
    const merged = mergeBars([bar(0, 0, 0, 4), bar(1, 1, 0, 4), bar(2, 0, 5, 4), bar(3, 0, 10, 4), bar(4, 0, 400, 4)], 10);
    expect(merged.map(({ lane, offsetMs, endMs, count }) => [lane, offsetMs, endMs, count])).toEqual([[0, 0, 14, 3], [1, 0, 4, 1], [0, 400, 404, 1]]);
  });

  it('never hide a failure', () => {
    const merged = mergeBars([bar(0, 0, 0, 1), bar(1, 0, 1, 1, 1), bar(2, 0, 2, 1), bar(3, 0, 3, 1)], 100);
    expect(merged.map(({ failed, count }) => [failed, count])).toEqual([[false, 1], [true, 1], [false, 2]]);
  });

  it('of a very large run become few, and still count every attempt', () => {
    const bars = Array.from({ length: 20_000 }, (_, index) => bar(index, index % 4, Math.floor(index / 4) * 10, 9, index % 1000 === 0 ? 1 : 0));
    const merged = mergeBars(bars, 40);
    expect(merged.length).toBeLessThan(1500);
    expect(merged.reduce((sum, entry) => sum + entry.count, 0)).toBe(20_000);
    expect(merged.filter((entry) => entry.failed)).toHaveLength(20);
  });
});

describe('the time axis', () => {
  it('has round steps, at most as many as asked for, plus the start', () => {
    expect(axisTicks(28_400, 10)).toEqual([0, 5000, 10_000, 15_000, 20_000, 25_000]);
    expect(axisTicks(90, 10)).toEqual([0]);
    for (const span of [1, 999, 61_000, 3_600_000, 100_000_000]) expect(axisTicks(span, 8).length, String(span)).toBeLessThanOrEqual(9);
  });
});
