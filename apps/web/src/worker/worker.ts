// Worker entry: the only place where packages/core reads and judges reports.
import { isWorkerRequest } from '../protocol.js';
import { RequestHandler } from './handle.js';
import { SAMPLES } from './samples.js';

declare const self: DedicatedWorkerGlobalScope;

const handler = new RequestHandler(SAMPLES);

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  const request = event.data;
  if (!isWorkerRequest(request)) return;
  void handler.handle(request).then((response) => {
    self.postMessage(response);
  });
});
