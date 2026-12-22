// File input on the page: pick buttons, dropped files and folders, and the
// blob: download of the policy export. Files go to the Worker unread.
import { el } from './dom.js';
import type { InputFile } from './protocol.js';

/** A blob: URL lives this long after the download starts, then it is revoked. */
const REVOKE_DELAY_MS = 10_000;
/** More than any report has; stops a dropped home directory. */
const MAX_FILES = 50_000;

/** Opens the hidden file input from a button and passes the chosen files on. */
export function wireFilePicker(button: HTMLButtonElement, input: HTMLInputElement, onFiles: (files: InputFile[]) => void): void {
  button.addEventListener('click', () => {
    input.click();
  });
  onPicked(input, onFiles);
}

/** Passes on what a file input receives; a folder input gives every file its path. */
export function onPicked(input: HTMLInputElement, onFiles: (files: InputFile[]) => void): void {
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])].map((file) => ({ path: file.webkitRelativePath === '' ? file.name : file.webkitRelativePath, file }));
    if (files.length > 0) onFiles(files);
    // Lets the same file be picked again after it was edited.
    input.value = '';
  });
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function childrenOf(entry: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = entry.createReader();
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    // The browser hands a folder out in portions; an empty one is the last.
    const next = (): void => {
      reader.readEntries((entries) => {
        if (entries.length === 0) resolve(all);
        else {
          all.push(...entries);
          next();
        }
      }, reject);
    };
    next();
  });
}

async function filesBelow(roots: readonly FileSystemEntry[]): Promise<InputFile[]> {
  const files: InputFile[] = [];
  const pending = [...roots];
  for (let entry = pending.shift(); entry !== undefined && files.length < MAX_FILES; entry = pending.shift()) {
    const path = entry.fullPath.replace(/^\//, '');
    if (entry.isFile) files.push({ path, file: await fileOf(entry as FileSystemFileEntry) });
    else pending.push(...(await childrenOf(entry as FileSystemDirectoryEntry)));
  }
  return files;
}

/** Every file of a drop, folders included. Call it in the `drop` event: the browser empties the list afterwards. */
export function droppedFiles(transfer: DataTransfer): Promise<InputFile[]> {
  const entries = [...transfer.items].filter((item) => item.kind === 'file').map((item) => item.webkitGetAsEntry());
  const known = entries.filter((entry) => entry !== null);
  if (known.length > 0 && known.length === entries.length) return filesBelow(known);
  return Promise.resolve([...transfer.files].map((file) => ({ path: file.name, file })));
}

export type DropTarget = 'open' | 'baseline' | 'history';

/**
 * Accepts files dropped anywhere on the page. An element with `data-drop`
 * says what a drop on it means; everywhere else it opens a report.
 */
export function wirePageDrop(overlay: HTMLElement, onDrop: (target: DropTarget, files: Promise<InputFile[]>) => void): void {
  const zoneOf = (event: DragEvent): HTMLElement | null => (event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drop]') : null);
  let over: HTMLElement | null = null;
  const mark = (zone: HTMLElement | null): void => {
    if (zone === over) return;
    over?.classList.remove('dragover');
    zone?.classList.add('dragover');
    over = zone;
  };
  const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') === true;
  document.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    overlay.hidden = false;
    mark(zoneOf(event));
  });
  document.addEventListener('dragleave', (event) => {
    // Only leaving the window has no element that is entered next.
    if (event.relatedTarget !== null) return;
    overlay.hidden = true;
    mark(null);
  });
  document.addEventListener('drop', (event) => {
    if (!hasFiles(event) || event.dataTransfer === null) return;
    event.preventDefault();
    overlay.hidden = true;
    const target = zoneOf(event)?.dataset.drop;
    mark(null);
    onDrop(target === 'baseline' || target === 'history' ? target : 'open', droppedFiles(event.dataTransfer));
  });
}

/** Saves text as a file through a blob: URL; nothing leaves the browser. */
export function downloadText(fileName: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { attrs: { href: url, download: fileName } });
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, REVOKE_DELAY_MS);
}
