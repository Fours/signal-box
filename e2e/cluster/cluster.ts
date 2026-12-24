// What the tests of the real cluster's page share: its address, a way to cut it off from the plant,
// and how well the plant kept its ticks.
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestRailway } from '../../test/multiprocess/harness.ts';

export const panelUrl = (railway: TestRailway): string =>
  `http://127.0.0.1:${String(railway.panelPort)}/`;

/** The panel by another way, which can be cut and mended, as a network can. */
export async function wayTo(railway: TestRailway) {
  const to = { host: '127.0.0.1', port: railway.panelPort };
  const server = createServer((req, res) => {
    // Under the panel's own name, since it answers no other.
    const headers = { ...req.headers, host: `127.0.0.1:${String(to.port)}` };
    const on = request({ ...to, path: req.url, method: req.method, headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
      answer.on('error', () => res.destroy());
    });
    on.on('error', () => res.destroy());
    res.on('close', () => on.destroy());
    req.pipe(on);
  });
  const listen = (port: number) =>
    new Promise<void>((done) => {
      server.listen(port, '127.0.0.1', done);
    });
  await listen(0);
  const { port } = server.address() as AddressInfo;
  const cut = () =>
    new Promise<void>((done) => {
      server.close(() => {
        done();
      });
      server.closeAllConnections();
    });
  return { url: `http://127.0.0.1:${String(port)}/`, cut, mend: () => listen(port) };
}

/** A minute of the plant's ticks, or what there was of one, as it told them. */
export interface Ticks {
  readonly count: number;
  readonly late: number;
  readonly worstMs: number;
}

/** The plant's ticks since the timetable started, or near enough: whole minutes as it told them. */
export function ticksOf(railway: TestRailway): Ticks {
  const told = railway.said('ticks').map((l) => l as unknown as Ticks);
  return {
    count: told.reduce((n, t) => n + t.count, 0),
    late: told.reduce((n, t) => n + t.late, 0),
    worstMs: Math.round(Math.max(0, ...told.map((t) => t.worstMs))),
  };
}
