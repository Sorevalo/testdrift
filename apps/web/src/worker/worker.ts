// Worker entry: the only place packages/core runs in the web app.
import { isWorkerRequest, type WorkerResponse } from '../protocol.js';
import { handleRequest } from './handle.js';
import { SAMPLE_TEXTS } from './samples.js';

declare const self: DedicatedWorkerGlobalScope;

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  const request = event.data;
  if (!isWorkerRequest(request)) return;
  void handleRequest(request, { samples: SAMPLE_TEXTS }).then((response: WorkerResponse) => {
    self.postMessage(response);
  });
});
