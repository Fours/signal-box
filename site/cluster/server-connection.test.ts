// The page's connection to a real cluster (decision 0032), on a stand-in for the browser's own.
import type { FromWorker } from 'signal-box';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Connection } from '../src/connection.ts';
import { serverConnection } from './server-connection.ts';

class Events {
  static last: Events;
  onopen = (): void => undefined;
  onerror = (): void => undefined;
  onmessage: (event: { data: string }) => void = () => undefined;
  closed = false;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    Events.last = this;
  }
  close() {
    this.closed = true;
  }
}

let heard: unknown[];
let connection: Connection;
const fetched = vi.fn<(url: string, init: RequestInit) => Promise<{ ok: boolean }>>();
beforeEach(() => {
  vi.stubGlobal('EventSource', Events);
  vi.stubGlobal('fetch', fetched.mockReset().mockResolvedValue({ ok: true }));
  heard = [];
  connection = serverConnection({
    message: (message: FromWorker) => heard.push(message),
    lost: (lost) => heard.push(lost ? 'lost' : 'found'),
    unsent: () => heard.push('unsent'),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('hears what the plant sends, and when it cannot be reached', () => {
  const events = Events.last;
  expect(events.url).toBe('/events');
  events.onopen();
  events.onmessage({ data: '{"type":"log","entries":[]}' });
  events.onerror();
  events.onopen();
  expect(heard).toEqual(['found', { type: 'log', entries: [] }, 'lost', 'found']);
  connection.close();
  expect(events.closed).toBe(true);
});

it('sends commands and nothing else, and says when one never got there', async () => {
  connection.send({ type: 'start', seed: 1, speed: 4 });
  connection.send({ type: 'speed', speed: 0 });
  expect(fetched).not.toHaveBeenCalled();
  const command = { type: 'command', command: { type: 'dispatcher', on: false } } as const;
  connection.send(command);
  expect(fetched).toHaveBeenCalledWith('/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  await Promise.resolve();
  expect(heard).toEqual([]);

  fetched.mockResolvedValueOnce({ ok: false });
  connection.send(command);
  fetched.mockRejectedValueOnce(new TypeError('refused'));
  connection.send(command);
  await vi.waitFor(() => {
    expect(heard).toEqual(['unsent', 'unsent']);
  });
});
