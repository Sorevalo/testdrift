// Files as the page hands them to the Worker, and the Worker's answers.
import { readFileSync, readdirSync } from 'node:fs';
import type { InputFile, WorkerRequest, WorkerResponse } from '../src/protocol.js';
import { RequestHandler } from '../src/worker/handle.js';
import { SAMPLES } from '../src/worker/samples.js';

const FIXTURES = new URL('../../../fixtures/', import.meta.url);

export function fixture(name: string): string {
  return readFileSync(new URL(name, FIXTURES), 'utf8');
}

export function fixtureBytes(name: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(readFileSync(new URL(name, FIXTURES)));
}

export function inputFile(path: string, content: string | Uint8Array<ArrayBuffer>): InputFile {
  return { path, file: new File([content], path.split('/').at(-1) ?? path) };
}

/** A file whose size is above a limit; reading it fails the test. */
export function unreadableFile(name: string, size: number): InputFile {
  const file = new File([], name);
  Object.defineProperty(file, 'size', { value: size });
  file.text = () => Promise.reject(new Error(`${name} must not be read`));
  return { path: name, file };
}

/** The showcase as a dropped `playwright-report` folder. */
export function showcaseFolder(folder = 'playwright-report'): InputFile[] {
  const images = readdirSync(new URL('showcase/data/', FIXTURES)).map((name) => inputFile(`${folder}/data/${name}`, fixtureBytes(`showcase/data/${name}`)));
  return [inputFile(`${folder}/index.html`, fixture('showcase/index.html')), ...images];
}

/** Requests without an id, answered like the Worker does. */
export function startWorker(): (request: DistributiveOmit<WorkerRequest, 'requestId'>) => Promise<WorkerResponse> {
  const handler = new RequestHandler(SAMPLES);
  let requestId = 0;
  return (request) => {
    requestId += 1;
    return handler.handle({ ...request, requestId });
  };
}
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

export function expectType<T extends WorkerResponse['type']>(response: WorkerResponse, type: T): Extract<WorkerResponse, { type: T }> {
  if (response.type !== type) throw new Error(`expected a ${type} response, got ${JSON.stringify(response).slice(0, 600)}`);
  return response as Extract<WorkerResponse, { type: T }>;
}
