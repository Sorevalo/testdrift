// Which test ran when, on which worker. Passed attempts are quiet, failed
// and retried ones stand out. The line above the chart names the attempt
// under the pointer or focus; every test is also in the Tests view.
import type { ReportModel, TimelineBarView } from '@sorevalo/testdrift-core';
import type { ViewerContext } from './context.js';
import { h, plural, s } from './dom.js';
import { card, empty } from './parts.js';
import { duration, percent } from './text.js';

const LANE = 26;
const BAR = 18;
const ZOOMS = [1, 2, 4, 8] as const;

export interface MergedBar {
  readonly lane: number;
  readonly offsetMs: number;
  readonly endMs: number;
  readonly failed: boolean;
  /** The attempt, or null for several short passed attempts drawn as one. */
  readonly bar: TimelineBarView | null;
  readonly count: number;
}

/**
 * Joins neighbouring passed attempts that would each be thinner than
 * `minMs`, so a run with tens of thousands of tests stays drawable. Failed
 * attempts are never joined.
 */
export function mergeBars(bars: readonly TimelineBarView[], minMs: number): MergedBar[] {
  const merged: MergedBar[] = [];
  const openByLane = new Map<number, number>();
  for (const bar of bars) {
    const [, , lane, offsetMs, durationMs, failed] = bar;
    const at = openByLane.get(lane);
    const previous = at === undefined ? undefined : merged[at];
    const small = durationMs < minMs && failed === 0;
    if (small && at !== undefined && previous !== undefined && !previous.failed && offsetMs - previous.endMs < minMs && previous.endMs - previous.offsetMs < minMs * 40 && (previous.bar === null || previous.endMs - previous.offsetMs < minMs)) {
      merged[at] = { lane, offsetMs: previous.offsetMs, endMs: Math.max(previous.endMs, offsetMs + durationMs), failed: false, bar: null, count: previous.count + 1 };
      continue;
    }
    openByLane.set(lane, merged.length);
    merged.push({ lane, offsetMs, endMs: offsetMs + durationMs, failed: failed === 1, bar, count: 1 });
  }
  return merged;
}

/** Round steps for the time axis: at most `most` ticks. */
export function axisTicks(spanMs: number, most: number): number[] {
  const steps = [100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000, 7_200_000, 21_600_000];
  const step = steps.find((candidate) => spanMs / candidate <= most) ?? spanMs;
  return Array.from({ length: Math.floor(spanMs / step) + 1 }, (_, index) => index * step);
}

function axisLabel(ms: number): string {
  if (ms === 0) return '0';
  if (ms < 1000) return `${String(ms)} ms`;
  if (ms < 60_000) return `${String(ms / 1000)} s`;
  const seconds = Math.round(ms / 1000);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

function describeBar(model: ReportModel, merged: MergedBar): string {
  if (merged.bar === null) return `${plural(merged.count, 'short passed attempt')}, ${duration(merged.endMs - merged.offsetMs)} together`;
  const [index, attempt, lane, offsetMs, durationMs, failed] = merged.bar;
  const test = model.tests[index];
  return [`${test?.title ?? ''} (${[test?.file, test?.project].filter((part) => part !== undefined && part !== '').join(', ')})`, `${attempt === 0 ? '' : `retry ${String(attempt)}, `}${failed === 1 ? 'failed' : 'passed'} in ${duration(durationMs)}`, `worker lane ${String(lane + 1)}, started at ${duration(offsetMs)}`].join(' · ');
}

export function renderTimeline({ model, go }: ViewerContext): HTMLElement {
  const { timeline } = model;
  if (timeline === null) return card('Timeline', {}, empty('No timeline for this report', 'The report does not record when its tests started.'));
  const { lanes, spanMs } = timeline;
  const height = lanes * LANE + 4;
  const readout = h('p', { class: 'readout', attrs: { id: 'timeline-readout', 'aria-live': 'polite' }, text: 'Point at a bar, or move to it with the Tab key, to see the test. Select it to open the test.' });
  const scroller = h('div', { class: 'timeline-scroll', attrs: { tabindex: 0, 'aria-label': 'Timeline, scrolls sideways when enlarged' } });
  const at = (ms: number): string => `${((ms / spanMs) * 100).toFixed(4)}%`;

  const draw = (zoom: number): SVGSVGElement => {
    // About 1200 px of chart: anything below a pixel is joined with its neighbours.
    const bars = mergeBars(timeline.bars, spanMs / (1200 * zoom));
    const chart = s('svg', { class: `timeline zoom-${String(zoom)}`, height: height + 24, role: 'group', 'aria-label': `${plural(lanes, 'worker')} over ${duration(spanMs)}` });
    for (const tick of axisTicks(spanMs, 8 * zoom)) {
      chart.append(s('line', { class: 'grid', x1: at(tick), x2: at(tick), y1: 0, y2: height }), s('text', { class: 'tick', x: at(tick), y: height + 16, dx: tick === 0 ? 2 : 4 }, axisLabel(tick)));
    }
    for (const merged of bars) {
      const { bar } = merged;
      const test = bar === null ? undefined : model.tests[bar[0]];
      const tone = merged.failed ? (test?.status === 'flaky' ? 'fill-flaky' : 'fill-failed') : bar !== null && bar[1] > 0 ? 'fill-retry' : 'fill-neutral';
      const width = Math.max(0.05, ((merged.endMs - merged.offsetMs) / spanMs) * 100);
      const rect = s('rect', { class: `bar ${tone}`, x: at(merged.offsetMs), y: merged.lane * LANE + (LANE - BAR) / 2, width: `${width.toFixed(4)}%`, height: BAR, rx: 3 });
      // Only failures are tab stops: a run can have thousands of passed bars.
      if (merged.failed) {
        rect.setAttribute('tabindex', '0');
        rect.setAttribute('role', 'button');
        rect.setAttribute('aria-label', describeBar(model, merged));
      }
      const show = (): void => {
        readout.textContent = describeBar(model, merged);
      };
      rect.addEventListener('pointerover', show);
      rect.addEventListener('focus', show);
      if (test !== undefined) {
        const open = (): void => {
          go({ tab: 'tests', query: '', group: 'status', test: test.id });
        };
        rect.addEventListener('click', open);
        rect.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          open();
        });
      }
      chart.append(rect);
    }
    return chart;
  };

  const zoomButtons = ZOOMS.map((zoom) =>
    h('button', { class: 'attempt', text: zoom === 1 ? 'Fit' : `${String(zoom)}×`, attrs: { type: 'button', 'aria-pressed': String(zoom === 1) }, on: { click: () => { select(zoom); } } }),
  );
  const select = (zoom: number): void => {
    zoomButtons.forEach((button, index) => {
      button.setAttribute('aria-pressed', String(ZOOMS[index] === zoom));
    });
    scroller.replaceChildren(draw(zoom));
  };
  select(1);
  const kinds = [
    ['fill-neutral', 'Passed'],
    ['fill-retry', 'Passed on a retry'],
    ['fill-failed', 'Failed'],
    ['fill-flaky', 'Failed, then passed'],
  ] as const;
  return card(
    'Timeline',
    {
      note: `${plural(lanes, 'worker')}, busy ${percent(timeline.utilization)} of ${duration(spanMs)}. Each row is a worker, each bar a test attempt.`,
      aside: h('div', { class: 'attempts', attrs: { role: 'group', 'aria-label': 'Zoom' } }, ...zoomButtons),
    },
    h('ul', { class: 'chart-legend' }, ...kinds.map(([tone, word]) => h('li', {}, s('svg', { class: 'swatch-svg', width: 12, height: 12, 'aria-hidden': 'true' }, s('rect', { class: tone, width: 12, height: 12, rx: 3 })), word))),
    readout,
    scroller,
  );
}
