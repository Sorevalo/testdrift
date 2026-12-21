// Talks to the analyzer Worker. Each part of the page sends on its own
// channel, and only the answer to a channel's latest request is delivered, so
// a slow answer never overwrites a newer one.
import { isWorkerResponse, type WorkerRequest, type WorkerResponse } from './protocol.js';

export const CHANNELS = ['single', 'compare', 'policy', 'spec'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Sends one request; the callback receives the request id to put in it. */
export type Send = (build: (requestId: number) => WorkerRequest) => void;
export type ResponseHandler = (response: WorkerResponse) => void;

/** Request ids per channel. Pure, so it is tested without a Worker. */
export class RequestTracker {
  #lastId = 0;
  readonly #latest = new Map<Channel, number>();

  /** Starts a request on a channel; earlier requests on that channel become outdated. */
  start(channel: Channel): number {
    this.#lastId += 1;
    this.#latest.set(channel, this.#lastId);
    return this.#lastId;
  }

  /** The channel whose latest request has this id, which then ends; null for an outdated or unknown id. */
  finish(requestId: number): Channel | null {
    for (const [channel, id] of this.#latest) {
      if (id !== requestId) continue;
      this.#latest.delete(channel);
      return channel;
    }
    return null;
  }

  /** Whether the channel still waits for an answer. */
  isPending(channel: Channel): boolean {
    return this.#latest.has(channel);
  }
}

export class AnalyzerClient {
  readonly #worker: Worker;
  readonly #tracker = new RequestTracker();
  readonly #handlers = new Map<Channel, ResponseHandler>();

  constructor(worker: Worker) {
    this.#worker = worker;
    worker.addEventListener('message', (event: MessageEvent<unknown>) => {
      const response = event.data;
      if (!isWorkerResponse(response)) return;
      const channel = this.#tracker.finish(response.requestId);
      if (channel !== null) this.#handlers.get(channel)?.(response);
    });
    // The Worker failed outright: every part of the page gets an inline error.
    worker.addEventListener('error', () => {
      for (const channel of CHANNELS) {
        const requestId = this.#tracker.start(channel);
        this.#tracker.finish(requestId);
        this.#handlers.get(channel)?.({
          type: 'error',
          requestId,
          error: { kind: 'internal', message: 'The analyzer stopped unexpectedly. Reload the page and try again.', path: '$', entry: null },
        });
      }
    });
  }

  on(channel: Channel, handler: ResponseHandler): void {
    this.#handlers.set(channel, handler);
  }

  sender(channel: Channel): Send {
    return (build) => {
      this.#worker.postMessage(build(this.#tracker.start(channel)));
    };
  }

  isPending(channel: Channel): boolean {
    return this.#tracker.isPending(channel);
  }
}
