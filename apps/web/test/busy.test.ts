// The delay logic of the "Analyzing…" indicator, with hand-driven timers
// (no page, no real time).
import { describe, expect, it } from 'vitest';
import { BUSY_DELAY_MS, BUSY_TEXT, DelayedFlag, type Timers } from '../src/busy.js';

/** Timers that run only when the test advances the clock. */
class ManualTimers implements Timers {
  now = 0;
  #next = 1;
  readonly pending = new Map<number, { readonly at: number; readonly callback: () => void }>();

  set(callback: () => void, ms: number): number {
    const handle = this.#next;
    this.#next += 1;
    this.pending.set(handle, { at: this.now + ms, callback });
    return handle;
  }

  clear(handle: number): void {
    this.pending.delete(handle);
  }

  advance(ms: number): void {
    this.now += ms;
    for (const [handle, timer] of [...this.pending]) {
      if (timer.at > this.now) continue;
      this.pending.delete(handle);
      timer.callback();
    }
  }
}

function setup(delayMs = BUSY_DELAY_MS): { timers: ManualTimers; flag: DelayedFlag; changes: boolean[] } {
  const timers = new ManualTimers();
  const changes: boolean[] = [];
  const flag = new DelayedFlag(delayMs, timers, (visible) => {
    changes.push(visible);
  });
  return { timers, flag, changes };
}

describe('busy indicator delay', () => {
  it('waits about 150 ms and shows "Analyzing…"', () => {
    expect(BUSY_DELAY_MS).toBe(150);
    expect(BUSY_TEXT).toBe('Analyzing…');
  });

  it('never shows for work that ends before the delay', () => {
    const { timers, flag, changes } = setup();
    flag.start();
    timers.advance(BUSY_DELAY_MS - 1);
    flag.stop();
    timers.advance(1000);
    expect(changes).toEqual([]);
    expect(flag.visible).toBe(false);
    expect(timers.pending.size).toBe(0);
  });

  it('shows once the delay passes and hides when the answer arrives', () => {
    const { timers, flag, changes } = setup();
    flag.start();
    timers.advance(BUSY_DELAY_MS);
    expect(changes).toEqual([true]);
    expect(flag.visible).toBe(true);
    timers.advance(5000);
    expect(changes).toEqual([true]);
    flag.stop();
    expect(changes).toEqual([true, false]);
    expect(flag.visible).toBe(false);
  });

  it('keeps the first start time when newer requests follow', () => {
    const { timers, flag, changes } = setup();
    flag.start();
    timers.advance(100);
    flag.start();
    timers.advance(50);
    expect(changes).toEqual([true]);
    expect(timers.pending.size).toBe(0);
  });

  it('stays shown, without a second change, when a new request starts while shown', () => {
    const { timers, flag, changes } = setup();
    flag.start();
    timers.advance(BUSY_DELAY_MS);
    flag.start();
    timers.advance(BUSY_DELAY_MS);
    expect(changes).toEqual([true]);
    expect(timers.pending.size).toBe(0);
  });

  it('ignores a stop without a start and a repeated stop', () => {
    const { timers, flag, changes } = setup();
    flag.stop();
    flag.start();
    timers.advance(BUSY_DELAY_MS);
    flag.stop();
    flag.stop();
    expect(changes).toEqual([true, false]);
  });

  it('starts a fresh delay for the next piece of work', () => {
    const { timers, flag, changes } = setup();
    flag.start();
    timers.advance(BUSY_DELAY_MS);
    flag.stop();
    flag.start();
    timers.advance(BUSY_DELAY_MS - 1);
    expect(changes).toEqual([true, false]);
    timers.advance(1);
    expect(changes).toEqual([true, false, true]);
  });
});
