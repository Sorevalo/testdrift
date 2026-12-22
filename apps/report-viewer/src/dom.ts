// Small DOM helpers. Everything a report contains is untrusted, so the DOM is
// built with createElement and text nodes only: no HTML strings and no inline
// styles (AGENTS.md §8).

export type Child = Node | string | null | false;

export interface Props {
  readonly class?: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, string | number | boolean | null>>;
  readonly on?: Readonly<Partial<Record<'click' | 'input' | 'change' | 'keydown' | 'toggle' | 'pointerover' | 'pointerleave' | 'focusin' | 'close', (event: Event) => void>>>;
}

function applyProps(node: Element, props: Props): void {
  if (props.class !== undefined) node.setAttribute('class', props.class);
  for (const [name, value] of Object.entries(props.attrs ?? {})) {
    if (value === null || value === false) continue;
    node.setAttribute(name, value === true ? '' : String(value));
  }
  for (const [name, listener] of Object.entries(props.on ?? {})) node.addEventListener(name, listener);
  if (props.text !== undefined) node.textContent = props.text;
}

/** Creates an HTML element. `null` and `false` children are left out. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  applyProps(node, props);
  node.append(...children.filter((child) => child !== null && child !== false));
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Readonly<Record<string, string | number>> = {}, ...children: Child[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  node.append(...children.filter((child) => child !== null && child !== false));
  return node;
}

/** Stroke paths on a 16 × 16 grid. Status icons differ in shape, not only in colour. */
const ICONS = {
  passed: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M5.2 8.2l1.9 1.9 3.7-4'],
  failed: ['M5 1.75h6L14.25 5v6L11 14.25H5L1.75 11V5z', 'M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2'],
  flaky: ['M8 1.9l6.4 11.6H1.6z', 'M8 6.4v3M8 11.4v.1'],
  skipped: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M5 8h6'],
  search: ['M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z', 'M10.4 10.4l3.1 3.1'],
  copy: ['M5.5 5.5h8v8h-8z', 'M10.5 5.5v-3h-8v8h3'],
  check: ['M3 8.4l3.3 3.3L13 4.6'],
  chevron: ['M6 3.5L10.5 8 6 12.5'],
  back: ['M10 3.5L5.5 8 10 12.5'],
  close: ['M4 4l8 8M12 4l-8 8'],
  sun: ['M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1.1 1.1M11.9 11.9L13 13M3 13l1.1-1.1M11.9 4.1L13 3'],
  moon: ['M13.5 9.8A5.8 5.8 0 0 1 6.2 2.5a5.8 5.8 0 1 0 7.3 7.3z'],
  play: ['M4.5 3v10l8-5z'],
  file: ['M4 1.75h5L12.5 5v9.25H4z', 'M9 1.75V5h3.5'],
  folder: ['M1.75 3.25h4.4l1.6 2h6.5v7.5H1.75z'],
  open: ['M8 10V2.25M4.9 5.2L8 2.1l3.1 3.1', 'M2.5 10v3.75h11V10'],
  sliders: ['M2 4.75h5.2M11.3 4.75H14M2 11.25h2.7M8.8 11.25H14', 'M9.25 2.8a1.95 1.95 0 1 0 0 3.9 1.95 1.95 0 0 0 0-3.9zM6.75 9.3a1.95 1.95 0 1 0 0 3.9 1.95 1.95 0 0 0 0-3.9z'],
  link: ['M6.6 9.4l2.8-2.8M7 4.6l1.5-1.5a2.8 2.8 0 0 1 4 4L11 8.6M9 11.4l-1.5 1.5a2.8 2.8 0 0 1-4-4L5 7.4'],
  keyboard: ['M1.75 4h12.5v8H1.75z', 'M4 6.5h.1M6.5 6.5h.1M9 6.5h.1M11.5 6.5h.1M5 9.5h6'],
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, className = ''): SVGSVGElement {
  return s(
    'svg',
    { class: `icon icon-${name} ${className}`.trim(), viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
    ...ICONS[name].map((d) => s('path', { d })),
  );
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}
