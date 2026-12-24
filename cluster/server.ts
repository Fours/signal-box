// The panel's server, in the plant's process (decision 0032): the built page, the watched run's
// messages as server-sent events, and the page's commands as JSON posts, on node:http with no
// dependency, as Troupe's Backstage server is (its 0023). It refuses any Host header that isn't a
// name for the address it serves, and sends no CORS headers, so no other site can reach it through a
// visitor's browser.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP, type AddressInfo } from 'node:net';
import { extname, resolve, sep } from 'node:path';
import type { FromWorker, LogEntry, ToWorker } from 'signal-box';

/** How many lines of the log a page that connects is sent: as many as the page keeps. */
export const LOG_KEPT = 200;
/** How much a page may leave unread before it's dropped, in bytes. It connects again when it can. */
export const MAX_BUFFERED = 1024 * 1024;
/** The largest command, in bytes. */
export const MAX_BODY = 16 * 1024;
/** How long a page waits before it connects again, in ms. */
export const RETRY_MS = 1_000;

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const COMMON_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};
const CSP = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'";

type Ready = Extract<FromWorker, { type: 'ready' }>;
type Posted = Extract<FromWorker, { type: 'view' | 'log' }>;

/** The run a page is shown. */
export interface Watched {
  readonly ready: Ready;
  receive(message: ToWorker): void;
}

export interface PanelServerOptions {
  readonly port: number;
  readonly host: string;
  /** The built page's folder. */
  readonly pageDir: string;
  /** The run's id: a page that comes back to another run starts over. */
  readonly run: string;
  readonly watched: Watched;
  /** Reports a request that failed. */
  readonly warn: (message: string, error: unknown) => void;
  /** Default `MAX_BUFFERED`. */
  readonly maxBuffered?: number;
}

export interface PanelServer {
  readonly url: string;
  /** How many pages are open. */
  readonly pages: number;
  /** Sends a message of the run's to every page. */
  post(message: Posted): void;
  /** Ends every page's stream, and stops listening. */
  close(): Promise<void>;
}

/**
 * What a page is sent, and what one that comes back has missed. Each event that adds to the log has
 * an id: the run, and how many lines there had been. A browser sends the last id it had when it
 * connects again, so the page keeps what it has, and is sent only the lines since. A view is the
 * whole of the moment it's of, so a page needs only the latest, and one that's behind skips them.
 */
class Feed {
  readonly #run: string;
  readonly #ready: Ready;
  readonly #maxBuffered: number;
  readonly #pages = new Set<ServerResponse>();
  #log: LogEntry[] = [];
  /** How many lines there have been, kept or not. */
  #lines = 0;
  #view: string | null = null;

  constructor(run: string, ready: Ready, maxBuffered: number) {
    this.#run = run;
    this.#ready = ready;
    this.#maxBuffered = maxBuffered;
  }

  get pages(): number {
    return this.#pages.size;
  }

  post(message: Posted): void {
    const text = `data: ${JSON.stringify(message)}\n\n`;
    if (message.type === 'view') {
      this.#view = text;
      for (const page of this.#pages) if (!page.writableNeedDrain) page.write(text);
      return;
    }
    this.#lines += message.entries.length;
    this.#log = [...this.#log, ...message.entries].slice(-LOG_KEPT);
    for (const page of [...this.#pages]) {
      page.write(this.#id() + text);
      if (page.writableLength > this.#maxBuffered) this.#drop(page);
    }
  }

  /** Opens a page's stream, on from `last`, the id of the last event it had, if it had any. */
  join(page: ServerResponse, last: string | undefined): void {
    page.writeHead(200, {
      ...COMMON_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
    });
    page.write(`retry: ${String(RETRY_MS)}\n\n`);
    const had = this.#lineAt(last);
    if (had === null) page.write(`${this.#id()}data: ${JSON.stringify(this.#ready)}\n\n`);
    const missed = this.#lines - (had ?? 0);
    const entries = missed === 0 ? [] : this.#log.slice(-missed);
    if (entries.length > 0) {
      page.write(`${this.#id()}data: ${JSON.stringify({ type: 'log', entries })}\n\n`);
    }
    if (this.#view !== null) page.write(this.#view);
    this.#pages.add(page);
    page.on('close', () => {
      this.#pages.delete(page);
    });
  }

  end(): void {
    for (const page of this.#pages) page.end();
    this.#pages.clear();
  }

  #drop(page: ServerResponse): void {
    this.#pages.delete(page);
    page.destroy();
  }

  #id(): string {
    return `id: ${this.#run}:${String(this.#lines)}\n`;
  }

  /** How many lines a page had, by its last id, or null if it had none of this run. */
  #lineAt(id: string | undefined): number | null {
    const at = id?.lastIndexOf(':') ?? -1;
    if (id === undefined || id.slice(0, at) !== this.#run) return null;
    const lines = Number(id.slice(at + 1));
    return Number.isSafeInteger(lines) && lines >= 0 && lines <= this.#lines ? lines : null;
  }
}

const bare = (host: string): string => host.replace(/^\[(.*)\]$/, '$1').toLowerCase();
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * Which `Host` headers a server on `host` and `port` answers. One on this machine answers this
 * machine's own names, and one on every address any IP address and `localhost`, but never another
 * name, which is what DNS rebinding needs. Any other, only its own address.
 */
export function hostCheck(host: string, port: number): (header: string | undefined) => boolean {
  const bound = bare(host);
  return (header) => {
    const [, name = '', given = '80'] =
      /^(\[[\da-f:]+\]|[\w.-]+)(?::(\d+))?$/i.exec(header ?? '') ?? [];
    if (name === '' || given !== String(port)) return false;
    const asked = bare(name);
    if (bound === '0.0.0.0' || bound === '::') return asked === 'localhost' || isIP(asked) !== 0;
    return LOOPBACK.has(bound) ? LOOPBACK.has(asked) : asked === bound;
  };
}

function send(res: ServerResponse, status: number, text = '', type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { ...COMMON_HEADERS, 'Content-Type': type });
  res.end(text);
}

/** A request's body, or null if it's longer than a command can be. */
async function bodyOf(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The command in a body, as the page's connection sends it, or null if it isn't one. */
function commandIn(body: string): ToWorker | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isObject(parsed) || parsed['type'] !== 'command') return null;
  const command = parsed['command'];
  return isObject(command) && typeof command['type'] === 'string'
    ? (parsed as unknown as ToWorker)
    : null;
}

async function takeCommand(req: IncomingMessage, res: ServerResponse, watched: Watched) {
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    send(res, 415, 'A command is sent as application/json.\n');
    req.resume();
    return;
  }
  const body = await bodyOf(req);
  if (body === null) {
    res.setHeader('Connection', 'close');
    send(res, 413, `A command is at most ${String(MAX_BODY)} bytes.\n`);
    return;
  }
  const command = commandIn(body);
  if (command === null) {
    send(res, 400, 'Not a command.\n');
    return;
  }
  watched.receive(command);
  res.writeHead(204, COMMON_HEADERS);
  res.end();
}

async function sendFile(res: ServerResponse, dir: string, path: string): Promise<void> {
  let file: string;
  try {
    file = resolve(dir, `.${decodeURIComponent(path === '/' ? '/index.html' : path)}`);
  } catch {
    send(res, 404, 'Not found.\n');
    return;
  }
  // Out of the page's folder, or a name no file has.
  if (!file.startsWith(dir + sep) || file.includes('\0')) {
    send(res, 404, 'Not found.\n');
    return;
  }
  try {
    const content = await readFile(file);
    res.writeHead(200, {
      ...COMMON_HEADERS,
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': CSP,
    });
    res.end(content);
  } catch {
    if (path === '/') send(res, 503, "The page isn't built: npm run cluster:page\n");
    else send(res, 404, 'Not found.\n');
  }
}

/**
 * Serves the panel.
 * @returns A promise of the server once it's listening, which rejects if it can't listen.
 */
export async function servePanel(options: PanelServerOptions): Promise<PanelServer> {
  const { host, watched, warn, run } = options;
  const pageDir = resolve(options.pageDir);
  const feed = new Feed(run, watched.ready, options.maxBuffered ?? MAX_BUFFERED);
  let allowed: (header: string | undefined) => boolean = () => false;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!allowed(req.headers.host)) {
      send(res, 403, 'The panel refuses this Host header.\n');
      req.resume();
      return;
    }
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const method = path === '/command' ? 'POST' : 'GET';
    if (req.method !== method) {
      res.setHeader('Allow', method);
      send(res, 405, `Only ${method} here.\n`);
      req.resume();
    } else if (path === '/events') {
      const last = req.headers['last-event-id'];
      feed.join(res, Array.isArray(last) ? last[0] : last);
    } else if (path === '/command') await takeCommand(req, res, watched);
    else await sendFile(res, pageDir, path);
  };
  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      warn('the panel failed a request', error);
      if (res.headersSent) res.destroy();
      else send(res, 500, 'The panel failed this request.\n');
    });
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port, host, () => {
      server.off('error', fail);
      done();
    });
  });
  const { port } = server.address() as AddressInfo;
  allowed = hostCheck(host, port);
  return {
    url: `http://127.0.0.1:${String(port)}/`,
    get pages() {
      return feed.pages;
    },
    post: (message) => {
      feed.post(message);
    },
    close: () =>
      new Promise((done) => {
        server.close(() => {
          done();
        });
        feed.end();
        server.closeAllConnections();
      }),
  };
}
