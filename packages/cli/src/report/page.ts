// The generated report as one HTML file: the viewer's script and stylesheet
// inline, the data as compressed blocks, and a Content-Security-Policy that
// allows exactly that script and that stylesheet and no connection at all.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { deflateRaw } from 'node:zlib';
import type { ReportModel, TestDetails } from '@sorevalo/testdrift-core';
import { GENERATOR_META } from '../input.js';
import { VERSION } from '../version.js';

/** Tests per block of details; the viewer unpacks a block when one of its tests is opened. */
export const TESTS_PER_CHUNK = 100;

export type ReportTheme = 'dark' | 'light';

export interface PageInput {
  readonly model: ReportModel;
  /** Details of every test, in the order of the model. */
  readonly details: readonly TestDetails[];
  readonly theme: ReportTheme;
}

interface ViewerAssets {
  readonly script: string;
  readonly style: string;
}

/** The built viewer (apps/report-viewer), shipped in the package's `viewer` folder; the same path from `src` and from `dist`. */
async function readViewer(): Promise<ViewerAssets> {
  const read = (name: string): Promise<string> => readFile(new URL(`../../viewer/${name}`, import.meta.url), 'utf8');
  const [script, style] = await Promise.all([read('viewer.js'), read('viewer.css')]);
  // Text that would end the element early; the JavaScript meaning stays the same.
  return { script: script.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--'), style: style.replaceAll('</style', '<\\/style') };
}

function sha256(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

export function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function pack(value: unknown): Promise<string> {
  return new Promise((resolve, reject) => {
    deflateRaw(Buffer.from(JSON.stringify(value), 'utf8'), { level: 9 }, (error, bytes) => {
      if (error) reject(error);
      else resolve(bytes.toString('base64'));
    });
  });
}

export async function renderPage({ model, details, theme }: PageInput): Promise<string> {
  const { script, style } = await readViewer();
  const chunks: string[] = [];
  for (let at = 0; at < details.length; at += TESTS_PER_CHUNK) chunks.push(await pack(details.slice(at, at + TESTS_PER_CHUNK)));
  const payload = JSON.stringify({ generator: `TestDrift ${VERSION}`, model: await pack(model), details: chunks, testsPerChunk: TESTS_PER_CHUNK });
  // file: covers screenshots of a report opened from disk, where 'self' matches nothing in some browsers.
  const policy = [
    "default-src 'none'",
    `script-src ${sha256(script)}`,
    `style-src ${sha256(style)}`,
    "img-src 'self' data: file:",
    "media-src 'self' data: file:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return `<!doctype html>
<html lang="en" data-theme="${theme}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
${GENERATOR_META}${VERSION}">
<meta name="robots" content="noindex">
<title>${escapeHtml(`${model.verdict} · ${model.title}`)}</title>
<style>${style}</style>
</head>
<body>
<div id="app"><noscript>This report needs JavaScript. It runs from this file only and loads nothing.</noscript></div>
<script type="application/json" id="testdrift-data">${payload.replaceAll('<', '\\u003c')}</script>
<script>${script}</script>
</body>
</html>
`;
}
