import { describe, expect, it } from 'vitest';
import { formatDuration, formatPercent, formatSignedDuration, formatSignedPercent } from '../src/index.js';

describe('number formatting', () => {
  it('formats durations in ms, s, and min', () => {
    expect(formatDuration(850)).toBe('850 ms');
    expect(formatDuration(2600)).toBe('2.6 s');
    expect(formatDuration(185_000)).toBe('3 min 5 s');
    expect(formatPercent(0.087)).toBe('8.7%');
  });

  it('signs duration changes the way the compare section does', () => {
    expect(formatSignedDuration(2300)).toBe('+2.3 s');
    expect(formatSignedDuration(0)).toBe('+0 ms');
    expect(formatSignedDuration(-850)).toBe('-850 ms');
  });

  it('signs percentage changes with one decimal', () => {
    expect(formatSignedPercent(804.53)).toBe('+804.5%');
    expect(formatSignedPercent(0)).toBe('+0.0%');
    expect(formatSignedPercent(-12)).toBe('-12.0%');
  });
});
