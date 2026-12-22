// Entry of the generated report. The CLI writes the data into the page as
// compressed base64 blocks; this script unpacks them and shows the viewer.
// The page holds everything it needs and opens from disk.
import type { ReportModel, TestDetails } from '@sorevalo/testdrift-core';
import logo from '../../web/public/favicon.svg?raw';
import type { ReportHost } from './context.js';
import { h, icon } from './dom.js';
import { empty } from './parts.js';
import './styles/tokens.css';
import './styles/viewer.css';
import './styles/page.css';
import { ReportViewer } from './viewer.js';

/** Written by the CLI (packages/cli/src/report/page.ts). */
interface Payload {
  readonly generator: string;
  /** Compressed model. */
  readonly model: string;
  /** Compressed arrays of TestDetails, a chunk of tests each. */
  readonly details: readonly string[];
  readonly testsPerChunk: number;
}

async function unpack(base64: string): Promise<unknown> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return JSON.parse(await new Response(stream).text()) as unknown;
}

function readPayload(): Payload {
  const text = document.getElementById('testdrift-data')?.textContent ?? '';
  return JSON.parse(text) as Payload;
}

function createHost(payload: Payload): ReportHost {
  const chunks = new Map<number, Promise<readonly TestDetails[]>>();
  return {
    details: async (test) => {
      const at = Math.floor(test / payload.testsPerChunk);
      const chunk = chunks.get(at) ?? (unpack(payload.details[at] ?? '') as Promise<readonly TestDetails[]>);
      chunks.set(at, chunk);
      const details = (await chunk)[test % payload.testsPerChunk];
      if (details === undefined) throw new Error('The report holds no details for this test.');
      return details;
    },
    // The CLI copied the files next to this page and wrote their relative paths.
    attachmentUrl: ({ path, base64, contentType }) => Promise.resolve(path !== null && /^data\/[\w.-]+$/.test(path) ? path : base64 !== null && /^(?:image|video)\/[\w.+-]+$/.test(contentType) ? `data:${contentType};base64,${base64}` : null),
    missingFileHint: 'the file was not there when this report was created.',
    linkable: location.protocol.startsWith('http'),
  };
}

function themeSwitch(): HTMLButtonElement {
  const root = document.documentElement;
  const button = h('button', { class: 'icon-button theme-button', attrs: { type: 'button', role: 'switch', 'aria-label': 'Night theme' } });
  const sync = (): void => {
    const night = root.dataset.theme !== 'light';
    button.setAttribute('aria-checked', String(night));
    button.replaceChildren(icon(night ? 'moon' : 'sun'));
  };
  button.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    sync();
  });
  sync();
  return button;
}

/** The logo, from its single committed copy; also used as the tab icon. */
function mark(): Node {
  const icons = h('link', { attrs: { rel: 'icon', type: 'image/svg+xml', href: `data:image/svg+xml,${encodeURIComponent(logo)}` } });
  document.head.append(icons);
  const picture = document.importNode(new DOMParser().parseFromString(logo, 'image/svg+xml').documentElement, true);
  picture.setAttribute('aria-hidden', 'true');
  return picture;
}

async function start(): Promise<void> {
  const root = document.getElementById('app');
  if (root === null) throw new Error('The page has no #app element.');
  try {
    const payload = readPayload();
    const model = (await unpack(payload.model)) as ReportModel;
    document.title = `${model.verdict} · ${model.title}`;
    const viewer = new ReportViewer(model, createHost(payload), { routing: true });
    const keys = h('button', { class: 'icon-button', attrs: { type: 'button', 'aria-label': 'Keyboard shortcuts', title: 'Keyboard shortcuts (?)' }, on: { click: () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: '?' })); } } }, icon('keyboard'));
    root.replaceChildren(
      h('header', { class: 'page-head' }, h('div', { class: 'page-brand' }, mark(), h('span', { text: 'TestDrift' })), h('div', { class: 'page-actions' }, keys, themeSwitch())),
      h('main', {}, viewer.element),
      h('footer', { class: 'page-foot', text: `Created by ${payload.generator}. This file works offline and sends nothing anywhere.` }),
    );
  } catch (error) {
    root.replaceChildren(empty('This report cannot be shown', `${error instanceof Error ? error.message : String(error)} Create the report again, or open it in a current browser.`));
  }
}

void start();
