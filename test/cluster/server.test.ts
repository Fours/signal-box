// The panel's server (milestone 7, T5, decision 0032), over real HTTP: a page is sent the run, the
// log so far and the latest view, one that comes back only the lines it missed, and one that's behind
// skips views. Commands are taken only as JSON, whole and from a page this server served, and nothing
// outside the page's folder is.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FromWorker, LogEntry, PanelView, ToWorker } from 'signal-box';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  hostCheck,
  LOG_KEPT,
  MAX_BODY,
  servePanel,
  type PanelServer,
  type PanelServerOptions,
} from '../../cluster/server.ts';

const ready = { type: 'ready', seed: 7 } as unknown as PanelServerOptions['watched']['ready'];
const view = (at: number, more: object = {}) =>
  ({ type: 'view', view: { at, ...more } as unknown as PanelView }) as const;
const line = (at: number): LogEntry => ({ at, kind: 'dispatcher', on: true });
const log = (...ats: number[]) => ({ type: 'log', entries: ats.map(line) }) as const;

let dir: string;
let server: PanelServer;
let received: ToWorker[];
const warnings: unknown[] = [];
const serve = (over: Partial<PanelServerOptions> = {}) =>
  servePanel({
    port: 0,
    host: '127.0.0.1',
    pageDir: join(dir, 'page'),
    run: 'run-1',
    watched: { ready, receive: (message) => received.push(message) },
    warn: (_message, error) => warnings.push(error),
    ...over,
  });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'signal-box-page-'));
  mkdirSync(join(dir, 'page/assets'), { recursive: true });
  writeFileSync(join(dir, 'page/index.html'), '<p>the panel</p>');
  writeFileSync(join(dir, 'page/assets/index.js'), 'go()');
  writeFileSync(join(dir, 'secret.txt'), 'secret');
  received = [];
  server = await serve();
});
afterEach(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
  expect(warnings).toEqual([]);
});

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
}
interface Ask {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

function open(path: string, { method = 'GET', headers = {}, body }: Ask = {}) {
  return new Promise<IncomingMessage>((done, fail) => {
    const { port } = new URL(server.url);
    // The path as it's given: `fetch` would tidy it.
    const req = request({ host: '127.0.0.1', port, path, method, headers }, done);
    req.on('error', fail);
    req.end(body);
  });
}
async function ask(path: string, how?: Ask): Promise<Answer> {
  const res = await open(path, how);
  let text = '';
  for await (const chunk of res as AsyncIterable<Buffer>) text += chunk.toString();
  return { status: res.statusCode ?? 0, headers: res.headers, text };
}

/** A page's stream: each message it was sent, and the last id, as a browser keeps it. */
async function page(last?: string) {
  const res = await open(
    '/events',
    last === undefined ? {} : { headers: { 'Last-Event-ID': last } },
  );
  const messages: FromWorker[] = [];
  const state = { id: last, ended: false };
  let text = '';
  res.on('data', (chunk: Buffer) => {
    text += chunk.toString();
    const events = text.split('\n\n');
    text = events.pop() ?? '';
    for (const event of events) {
      for (const field of event.split('\n')) {
        if (field.startsWith('id: ')) state.id = field.slice(4);
        if (field.startsWith('data: ')) messages.push(JSON.parse(field.slice(6)) as FromWorker);
      }
    }
  });
  res.on('error', () => undefined);
  res.on('close', () => {
    state.ended = true;
  });
  const until = (done: () => boolean) => expect.poll(done, { timeout: 5_000 }).toBe(true);
  return { res, messages, state, until, close: () => res.destroy() };
}

const COMMAND = JSON.stringify({ type: 'command', command: { type: 'dispatcher', on: false } });
const JSON_TYPE = { 'Content-Type': 'application/json' };

describe('what a page is sent', () => {
  it('is the run, the log so far and the latest view, then each as it comes', async () => {
    server.post(log(1, 2));
    server.post(view(10));
    server.post(view(20));
    const p = await page();
    await p.until(() => p.messages.length === 3);
    expect(p.messages).toEqual([ready, log(1, 2), view(20)]);
    server.post(view(30));
    server.post(log(3));
    await p.until(() => p.messages.length === 5);
    expect(p.messages.slice(3)).toEqual([view(30), log(3)]);
    // One that's keeping up gets the view with the lines of its tick.
    server.post(log(4));
    server.post(view(40));
    await p.until(() => p.messages.length === 7);
    expect(p.messages.slice(5)).toEqual([log(4), view(40)]);
    p.close();
    await expect.poll(() => server.pages).toBe(0);
  });

  it('is only what it missed, when it comes back', async () => {
    const p = await page();
    server.post(log(1, 2));
    await p.until(() => p.messages.length === 2);
    p.close();
    await expect.poll(() => server.pages).toBe(0);
    server.post(log(3));
    server.post(log(4, 5));
    server.post(view(50));

    const back = await page(p.state.id);
    await back.until(() => back.messages.length === 2);
    expect(back.messages).toEqual([log(3, 4, 5), view(50)]);
    back.close();
    // And with nothing missed, only the view.
    await expect.poll(() => server.pages).toBe(0);
    const again = await page(back.state.id);
    await again.until(() => again.messages.length === 1);
    expect(again.messages).toEqual([view(50)]);
  });

  it('starts over for a page that had another run, or an id that is not one', async () => {
    server.post(log(1));
    for (const id of ['run-0:1', 'run-1:9', 'run-1:x', 'nonsense']) {
      const p = await page(id);
      await p.until(() => p.messages.length === 2);
      expect(p.messages, id).toEqual([ready, log(1)]);
      p.close();
    }
  });

  it('keeps as much of the log as a page does', async () => {
    const all = Array.from({ length: LOG_KEPT + 50 }, (_, i) => i);
    for (const at of all) server.post(log(at));
    const p = await page();
    await p.until(() => p.messages.length === 2);
    expect(p.messages[1]).toEqual(log(...all.slice(-LOG_KEPT)));
  });

  it('skips views for a page that is behind, and drops one that never reads', async () => {
    const p = await page();
    await p.until(() => p.messages.length === 1);
    p.res.pause();
    const big = 'x'.repeat(100_000);
    for (let i = 0; i < 400; i += 1) {
      server.post(view(i, { big }));
      await new Promise((done) => setImmediate(done));
    }
    expect(server.pages).toBe(1);
    p.res.resume();
    server.post(log(1));
    await p.until(() => p.messages.some((m) => m.type === 'log'));
    // What the sockets held, not all 400.
    expect(p.messages.filter((m) => m.type === 'view').length).toBeLessThan(300);

    p.res.pause();
    const entries = Array.from({ length: 200 }, () => ({
      at: 0,
      kind: 'ignored' as const,
      asked: big,
      why: '',
    }));
    server.post({ type: 'log', entries });
    expect(server.pages).toBe(0);
  });

  it('ends when the server closes', async () => {
    const p = await page();
    await server.close();
    await p.until(() => p.state.ended);
  });
});

describe('what it takes', () => {
  it('is a command, as JSON', async () => {
    const { status } = await ask('/command', { method: 'POST', headers: JSON_TYPE, body: COMMAND });
    expect(status).toBe(204);
    expect(received).toEqual([JSON.parse(COMMAND)]);
  });

  it.each([
    ['a form', 415, { 'Content-Type': 'text/plain' }, COMMAND],
    ['no type', 415, {}, COMMAND],
    ['bad JSON', 400, JSON_TYPE, '{'],
    ['another message', 400, JSON_TYPE, '{"type":"speed","speed":4}'],
    ['no command', 400, JSON_TYPE, '{"type":"command"}'],
    ['null for a command', 400, JSON_TYPE, '{"type":"command","command":null}'],
    ['too much', 413, JSON_TYPE, `"${'x'.repeat(MAX_BODY)}"`],
  ])('is not %s', async (_what, status, headers, body) => {
    expect((await ask('/command', { method: 'POST', headers, body })).status).toBe(status);
    expect(received).toEqual([]);
  });

  it('is nothing by another method', async () => {
    const got = await ask('/command');
    expect([got.status, got.headers.allow]).toEqual([405, 'POST']);
    const posted = await ask('/events', { method: 'POST' });
    expect([posted.status, posted.headers.allow]).toEqual([405, 'GET']);
  });
});

describe('the page', () => {
  it('is served from its folder, and nothing beside it', async () => {
    const index = await ask('/?scene-quality=low');
    expect(index.text).toBe('<p>the panel</p>');
    expect(index.headers['content-type']).toMatch(/^text\/html/);
    expect(index.headers['content-security-policy']).toContain("default-src 'self'");
    expect((await ask('/assets/index.js')).headers['content-type']).toMatch(/^text\/javascript/);
    for (const path of [
      '/../secret.txt',
      '/%2e%2e/secret.txt',
      '/%2e%2e%2fsecret.txt',
      '/%',
      '/a%00',
      '/assets',
      '/none.js',
    ]) {
      const answer = await ask(path);
      expect(answer.status, path).toBe(404);
      expect(answer.text).not.toContain('secret');
    }
  });

  it('says how to build it when it is not', async () => {
    rmSync(join(dir, 'page'), { recursive: true });
    const { status, text } = await ask('/');
    expect(status).toBe(503);
    expect(text).toContain('npm run cluster:page');
  });

  it('is for this machine alone: any other name for it is refused, with no CORS', async () => {
    const { port } = new URL(server.url);
    for (const path of ['/', '/events', '/command']) {
      const evil = await ask(path, { headers: { Host: `evil.example:${port}` } });
      expect(evil.status, path).toBe(403);
      expect(Object.keys(evil.headers).filter((h) => h.startsWith('access-control'))).toEqual([]);
    }
    expect((await ask('/', { headers: { Host: `localhost:${port}` } })).status).toBe(200);
  });

  it.each([
    ['127.0.0.1', '127.0.0.1:7080', true],
    ['127.0.0.1', 'localhost:7080', true],
    ['127.0.0.1', '[::1]:7080', true],
    ['127.0.0.1', '127.0.0.1:7081', false],
    ['127.0.0.1', '127.0.0.1', false],
    ['127.0.0.1', '10.0.0.2:7080', false],
    ['127.0.0.1', '127.0.0.1.nip.io:7080', false],
    ['127.0.0.1', 'me@127.0.0.1:7080', false],
    ['127.0.0.1', undefined, false],
    ['0.0.0.0', '127.0.0.1:7080', true],
    ['0.0.0.0', '10.0.0.2:7080', true],
    ['0.0.0.0', 'localhost:7080', true],
    ['0.0.0.0', 'evil.example:7080', false],
    ['10.0.0.2', '10.0.0.2:7080', true],
    ['10.0.0.2', 'localhost:7080', false],
  ])('on %s, a Host of %s is answered: %s', (host, header, answered) => {
    expect(hostCheck(host, 7080)(header)).toBe(answered);
  });

  it('rejects if the port is taken', async () => {
    const port = Number(new URL(server.url).port);
    await expect(serve({ port })).rejects.toThrow(/EADDRINUSE/);
  });
});
