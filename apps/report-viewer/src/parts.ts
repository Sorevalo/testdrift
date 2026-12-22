// Pieces that several views use.
import type { TestStatus } from '@sorevalo/testdrift-core';
import { h, icon, s, type Child } from './dom.js';
import { STATUS_WORD } from './text.js';

/** For a place that names the status in words anyway. */
export function statusMark(status: TestStatus): HTMLElement {
  return h('span', { class: `status status-${status}` }, icon(status));
}

/** The status of what follows; a screen reader reads "Failed: checkout › pays". */
export function statusIcon(status: TestStatus): HTMLElement {
  return h('span', { class: `status status-${status}`, attrs: { title: STATUS_WORD[status] } }, icon(status), h('span', { class: 'sr-only', text: `${STATUS_WORD[status]}: ` }));
}

export function chip(text: string, tone = 'plain', title?: string): HTMLElement {
  return h('span', { class: `chip chip-${tone}`, text, attrs: { title: title ?? null } });
}

export function card(title: string, options: { readonly class?: string; readonly aside?: Child; readonly note?: string }, ...children: Child[]): HTMLElement {
  return h(
    'section',
    { class: `card ${options.class ?? ''}`.trim() },
    h('div', { class: 'card-head' }, h('h2', { text: title }), options.aside ?? null),
    options.note === undefined ? null : h('p', { class: 'card-note', text: options.note }),
    ...children,
  );
}

/** A horizontal bar whose length is a share of its row. Decorative: the number beside it says the same. */
export function meter(share: number, tone = 'neutral'): SVGSVGElement {
  const width = `${String(Math.max(1, Math.round(Math.min(1, share) * 1000) / 10))}%`;
  return s('svg', { class: `meter tone-${tone}`, 'aria-hidden': 'true', focusable: 'false', height: 6 }, s('rect', { class: 'meter-track', width: '100%', height: 6, rx: 3 }), s('rect', { class: 'meter-fill', width, height: 6, rx: 3 }));
}

export function empty(title: string, text: string, ...children: Child[]): HTMLElement {
  return h('div', { class: 'empty' }, h('p', { class: 'empty-title', text: title }), h('p', { text }), ...children);
}

/** A button that looks like text and leads to another view. */
export function linkButton(text: string, go: () => void, className = 'link'): HTMLButtonElement {
  return h('button', { class: className, text, attrs: { type: 'button' }, on: { click: go } });
}

const CHUNK = 120;

/**
 * Appends many rows without blocking the page: a first batch at once, the
 * rest as the reader scrolls near the end.
 */
export function appendLazily<T>(list: HTMLElement, items: readonly T[], render: (item: T, index: number) => HTMLElement): void {
  let next = 0;
  const appendChunk = (): void => {
    const end = Math.min(items.length, next + CHUNK);
    const rows = items.slice(next, end).map((item, offset) => render(item, next + offset));
    next = end;
    list.append(...rows);
    const last = rows.at(-1);
    if (next >= items.length || last === undefined) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        appendChunk();
      },
      { rootMargin: '600px' },
    );
    observer.observe(last);
  };
  appendChunk();
}
