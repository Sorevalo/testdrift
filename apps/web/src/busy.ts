// "Analyzing…" indicator while the Worker works. The region is marked
// aria-busy at once; the visible indicator (spinner, status text, dimmed
// previous result) appears only when the work takes longer than BUSY_DELAY_MS,
// so small reports do not flash it. Nothing blocks the page.

/** How long work may take before the indicator shows. */
export const BUSY_DELAY_MS = 150;

export const BUSY_TEXT = 'Analyzing…';

/** The timer functions DelayedFlag uses; injectable so the logic is tested without a page. */
export interface Timers {
  set(callback: () => void, ms: number): number;
  clear(handle: number): void;
}

const WINDOW_TIMERS: Timers = {
  set: (callback, ms) => window.setTimeout(callback, ms),
  clear: (handle) => {
    window.clearTimeout(handle);
  },
};

/**
 * A flag that turns on only after work has lasted `delayMs`. Pure: it calls
 * `onChange(true)` when the delay passes while the work is still running, and
 * `onChange(false)` when the work that showed it ends.
 */
export class DelayedFlag {
  readonly #delayMs: number;
  readonly #timers: Timers;
  readonly #onChange: (visible: boolean) => void;
  #timer: number | null = null;
  #visible = false;

  constructor(delayMs: number, timers: Timers, onChange: (visible: boolean) => void) {
    this.#delayMs = delayMs;
    this.#timers = timers;
    this.#onChange = onChange;
  }

  /** Work started. A newer request while the flag waits or shows keeps the first start time. */
  start(): void {
    if (this.#visible || this.#timer !== null) return;
    this.#timer = this.#timers.set(() => {
      this.#timer = null;
      this.#visible = true;
      this.#onChange(true);
    }, this.#delayMs);
  }

  /** Work ended (an answer or an error arrived). */
  stop(): void {
    if (this.#timer !== null) {
      this.#timers.clear(this.#timer);
      this.#timer = null;
    }
    if (!this.#visible) return;
    this.#visible = false;
    this.#onChange(false);
  }

  get visible(): boolean {
    return this.#visible;
  }
}

export interface BusyElements {
  /** Holds the region and the indicator; gets the `is-busy` class while the indicator shows. */
  readonly host: HTMLElement;
  /** The result region: aria-busy while work runs. */
  readonly region: HTMLElement;
  /** The role="status" element; outside the region, so its text is announced while the region is busy. */
  readonly status: HTMLElement;
}

export interface Busy {
  start(): void;
  stop(): void;
}

/** Wires the indicator of one result region. */
export function busyIndicator({ host, region, status }: BusyElements, timers: Timers = WINDOW_TIMERS): Busy {
  const text = status.querySelector('.busy-text') ?? status;
  const flag = new DelayedFlag(BUSY_DELAY_MS, timers, (visible) => {
    host.classList.toggle('is-busy', visible);
    text.textContent = visible ? BUSY_TEXT : '';
  });
  return {
    start: () => {
      region.setAttribute('aria-busy', 'true');
      flag.start();
    },
    stop: () => {
      region.setAttribute('aria-busy', 'false');
      flag.stop();
    },
  };
}
