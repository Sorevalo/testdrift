// Talks to the analyzer Worker: every request is answered once, by its id.
import { isWorkerResponse, type ErrorView, type WorkerRequest, type WorkerResponse } from './protocol.js';

/** What the client needs from a Worker; a test passes its own. */
export interface WorkerPort {
  postMessage(message: WorkerRequest): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  addEventListener(type: 'error', listener: (event: Event) => void): void;
}

const STOPPED: ErrorView = { kind: 'internal', message: 'The analyzer stopped unexpectedly. Reload the page and try again.', path: null, entry: null };

export class AnalyzerClient {
  readonly #worker: WorkerPort;
  readonly #waiting = new Map<number, (response: WorkerResponse) => void>();
  #lastId = 0;
  #stopped = false;

  constructor(worker: WorkerPort) {
    this.#worker = worker;
    worker.addEventListener('message', (event) => {
      const response = event.data;
      if (!isWorkerResponse(response)) return;
      const answer = this.#waiting.get(response.requestId);
      this.#waiting.delete(response.requestId);
      answer?.(response);
    });
    // The Worker failed outright: nothing that waits, or comes later, gets another answer.
    worker.addEventListener('error', () => {
      this.#stopped = true;
      for (const [requestId, answer] of this.#waiting) answer({ type: 'error', requestId, error: STOPPED });
      this.#waiting.clear();
    });
  }

  /** Sends a request. Problems arrive as an `error` response; the promise never rejects. */
  call(build: (requestId: number) => WorkerRequest): Promise<WorkerResponse> {
    this.#lastId += 1;
    const requestId = this.#lastId;
    if (this.#stopped) return Promise.resolve({ type: 'error', requestId, error: STOPPED });
    return new Promise((resolve) => {
      this.#waiting.set(requestId, resolve);
      this.#worker.postMessage(build(requestId));
    });
  }
}

/** Keeps the answer to the newest request only, so a slow answer never overwrites a newer one. */
export class Latest {
  #newest = 0;

  /** The result of `work`, or null when `take` was called again before it was ready. */
  async take<T>(work: Promise<T>): Promise<T | null> {
    this.#newest += 1;
    const own = this.#newest;
    const result = await work;
    return own === this.#newest ? result : null;
  }
}
