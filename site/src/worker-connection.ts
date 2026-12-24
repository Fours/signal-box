// The live run in a worker of the page's own, which is always there.
import type { FromWorker } from 'signal-box';
import type { Connect } from './connection.ts';

export const workerConnection: Connect = (heard) => {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<FromWorker>) => {
    heard.message(event.data);
  };
  return {
    send(message) {
      worker.postMessage(message);
    },
    close() {
      worker.terminate();
    },
  };
};
