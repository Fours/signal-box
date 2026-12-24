// The cluster's log in plain words. The processes write JSON lines (log.ts and tell.ts), which the
// process tests read. This turns them into what a person watching the railway wants to know: which
// node runs what, the routes set and how far each train may run, what a killed node took with it,
// and when, where and how each part of it came back. Pure: lines and their times in, sentences out.
// narrate.ts feeds it `docker compose logs`, and scripts/cluster-smoke.ts checks its state. It
// imports nothing of the app, so it runs in a clone that has built nothing.

/** What's left of a node that has gone, by what it held. */
export interface Loss {
  readonly node: string;
  /** When it was last known to be there, in ms. */
  readonly at: number;
  /** What it held: `area/single`, `train/u1`, `dispatcher/main`. */
  readonly held: readonly string[];
  /** Where each has started again, and when. An area is back once it has journaled that it is. */
  readonly back: Map<string, { readonly node: string; readonly at: number }>;
}

/** A train that ran past a signal. */
export interface Passed {
  readonly headcode: string;
  readonly signal: string;
  readonly area: string;
  readonly at: number;
  /** When the signal last cleared. */
  readonly clearedAt: number;
}

interface Train {
  readonly headcode: string;
  area: string;
  moving: boolean;
  /** Its cab braked on its own, and nothing drives it yet. */
  held: boolean;
}

type Line = Record<string, unknown> & { readonly ev?: unknown };
type Fields = Readonly<Record<string, unknown>>;

/** `node-2:2563` to `node-2`. */
export function nodeName(address: string): string {
  const colon = address.lastIndexOf(':');
  return colon === -1 ? address : address.slice(0, colon);
}

const seconds = (ms: number): string => `${(ms / 1_000).toFixed(1)} s`;

/** `a`, `a and b`, or `a, b and c`. */
function list(items: readonly string[]): string {
  const last = items.at(-1) ?? '';
  return items.length < 2 ? last : `${items.slice(0, -1).join(', ')} and ${last}`;
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The entities the nodes run. The plant runs the rest, and never gives them up. */
const CONTROL = /^(?:area|train|dispatcher)\//;

/** `J_S1-J_S2` to words. What follows a `/` only tells routes between the same ends apart. */
function routeText(route: string): string {
  const [from = '', to = ''] = (route.split('/')[0] ?? '').split('-');
  const end = /_S\d+$/.test(to) ? `signal ${to}` : `the end of the track at ${to}`;
  return `signal ${from} to ${end}`;
}

/** The story so far. Feed it every line, in order, with the time it was written. */
export class Story {
  /** Which node runs each entity now, by what each said it started and stopped. */
  readonly holders = new Map<string, string>();
  /** Every node that has gone, in order. */
  readonly losses: Loss[] = [];
  /** Every signal a train has passed, in order. */
  readonly passed: Passed[] = [];
  /** Every train on the railway, by id. */
  readonly trains = new Map<string, Train>();
  /** When the timetable started, in ms, or undefined before. */
  timetableAt: number | undefined;
  /** Anything that should never happen, such as an incident on the railway. */
  readonly problems: string[] = [];

  #start: number | undefined;
  #placed = false;
  /** Who last ran each entity, kept when it stops, to say where it moved from. */
  readonly #lastHolder = new Map<string, string>();
  readonly #areas = new Map<string, string>();
  readonly #up = new Set<string>();
  readonly #unreachable = new Set<string>();
  readonly #down = new Set<string>();
  /** Each signal at proceed: its area, and when it cleared. */
  readonly #cleared = new Map<string, { readonly area: string; readonly at: number }>();
  /** Signals that dropped to danger for want of a command, and haven't cleared since. */
  readonly #dropped = new Set<string>();
  readonly #refused = new Map<string, string>();

  /**
   * One line a process wrote, and the sentences it adds to the story, each starting with the seconds
   * since the first line. Postgres's lines add nothing.
   * @param service The process, such as `node-1` or `plant`.
   * @param at When it was written, in ms on any clock, as long as it's the same one throughout.
   */
  read(service: string, text: string, at: number): string[] {
    if (service === 'postgres' || text.trim() === '') return [];
    let line: Line | undefined;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null) line = parsed as Line;
    } catch {
      // Not one of its own lines, so it's an error in words: why it can't run.
    }
    return this.#stamp(
      at,
      line ? this.#sentences(service, line, at) : [`${service} says: ${text}`],
    );
  }

  /** That a process's container exited, with its code: 137 for one killed with `kill -9`. */
  exited(service: string, code: number, at: number): string[] {
    if (service === 'plant') {
      this.problems.push('The plant has gone.');
      return this.#stamp(at, [
        'The plant’s process has gone, and the railway with it: the run is over.',
      ]);
    }
    if (!this.#up.has(service)) return [];
    if (code === 0) {
      this.#up.delete(service);
      return this.#stamp(at, [`${service} has stopped.`]);
    }
    const what = code === 137 ? 'is killed' : `exits with code ${String(code)}`;
    return this.#stamp(at, this.#lose(service, what, at));
  }

  /** What a node runs now. */
  heldBy(node: string): string[] {
    return [...this.holders].filter(([, on]) => on === node).map(([entity]) => entity);
  }

  /** The area of each signal at proceed. */
  atProceed(): string[] {
    return [...this.#cleared.values()].map(({ area }) => area);
  }

  #stamp(at: number, sentences: readonly string[]): string[] {
    this.#start ??= at;
    const stamp = `${((at - this.#start) / 1_000).toFixed(1)}s`.padStart(7);
    return sentences.map((sentence) => `${stamp}  ${sentence}`);
  }

  #area(id: unknown): string {
    return `the ${this.#areas.get(String(id)) ?? String(id)}`;
  }

  /** An entity in words: `the single line’s interlocking`. */
  #name(entity: string): string {
    const [kind, id = ''] = entity.split('/');
    if (kind === 'area') return `${this.#area(id)}’s interlocking`;
    if (kind === 'dispatcher') return 'the dispatcher';
    return `the computer driving ${this.trains.get(id)?.headcode ?? id}`;
  }

  /** What a node runs, in words, areas first, without the computers of trains that have gone. */
  #names(entities: readonly string[]): string[] {
    const rank = (e: string): number => ['area', 'dispatcher'].indexOf(e.split('/')[0] ?? '') >>> 0;
    return entities
      .filter((e) => !e.startsWith('train/') || this.trains.has(e.slice(6)))
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
      .map((e) => this.#name(e));
  }

  /** A node has gone, however that was learned: what it held is lost until it starts elsewhere. */
  #lose(node: string, what: string, at: number): string[] {
    const held = this.heldBy(node);
    for (const entity of held) this.holders.delete(entity);
    this.#up.delete(node);
    this.losses.push({ node, at, held, back: new Map() });
    const names = this.#names(held);
    const ran = names.length === 0 ? 'It ran nothing' : `It ran ${list(names)}`;
    return [`${node} ${what}. ${ran}.`];
  }

  #sentences(service: string, line: Line, at: number): string[] {
    switch (line.ev) {
      case 'run':
        return this.#run(line);
      case 'timetable': {
        this.timetableAt = at;
        const nodes = [...this.#up].filter((n) => n !== 'plant').sort();
        return [`${list(nodes)} are up, with the plant. The timetable starts.`];
      }
      case 'up':
        this.#up.add(service);
        this.#unreachable.delete(service);
        this.#down.delete(service);
        if (this.timetableAt === undefined) return [];
        return service === 'plant'
          ? ['The plant is in the cluster again, with the same railway.']
          : [`${service} is up again, as a new member. It takes back its share of the work.`];
      case 'reachability':
        return this.#reachability(line, at);
      case 'memberDown': {
        const node = nodeName(String(line['address']));
        if (this.#down.has(node)) return [];
        this.#down.add(node);
        return [`${node} has been silent too long, and is out of the cluster.`];
      }
      case 'leaving':
        return [
          service === 'plant'
            ? 'The plant is told to stop.'
            : `${service} is told to stop. It hands over what it runs first.`,
        ];
      case 'downed':
        return [`${service} finds it has been put out of the cluster, and will join again.`];
      case 'runOver':
        this.problems.push(String(line['why']));
        return [`The run is over: ${String(line['why'])}.`];
      case 'entityStarted':
        return this.#started(service, String(line['entity']), at);
      case 'entityStopped': {
        const entity = String(line['entity']);
        if (this.holders.get(entity) === service) this.holders.delete(entity);
        return [];
      }
      case 'journaled':
        return this.#journaled(service, String(line['stream']), line['event'] as Fields, at);
      case 'refused':
        return this.#refusal(line);
      case 'failed':
        return this.#problem(`${String(line['path'])} failed on ${service}.`);
      case 'log':
        return this.#logged(service, line);
      default:
        return this.#onTheLine(line, at);
    }
  }

  #run(line: Line): string[] {
    const areas = line['areas'] as readonly { readonly id: string; readonly name: string }[];
    for (const { id, name } of areas) this.#areas.set(id, name.toLowerCase());
    const names = list(areas.map(({ id }) => this.#area(id)));
    return [
      `The plant is running. It’s the railway itself, simulated, in ${String(areas.length)} areas: ${names}.`,
    ];
  }

  #problem(problem: string): string[] {
    this.problems.push(problem);
    return [problem];
  }

  #logged(service: string, line: Line): string[] {
    if (JSON.stringify(line).includes('JournalConflictError')) {
      return this.#problem(
        `${service} hit a JournalConflictError: two of one entity wrote at once.`,
      );
    }
    // Woken before the timetable starts, the dispatcher has nothing to run, and is woken again
    // (decision 0031).
    if (line['level'] !== 'error' || String(line['msg']).includes('could not start dispatcher')) {
      return [];
    }
    return [`${service} logs an error: ${String(line['msg'])}`];
  }

  #reachability(line: Line, at: number): string[] {
    const node = nodeName(String(line['address']));
    if (line['reachable'] !== false) {
      return this.#unreachable.delete(node) ? [`${node} is answering again.`] : [];
    }
    if (this.#unreachable.has(node) || this.#down.has(node)) return [];
    this.#unreachable.add(node);
    if (node === 'plant') return ['The plant has stopped answering the nodes.'];
    // Already told, if its container was seen to exit.
    if (!this.#up.has(node)) return [`The others notice that ${node} has stopped answering.`];
    return this.#lose(node, 'has stopped answering', at);
  }

  #started(node: string, entity: string, at: number): string[] {
    if (!CONTROL.test(entity)) return [];
    const from = this.#lastHolder.get(entity);
    this.holders.set(entity, node);
    this.#lastHolder.set(entity, node);
    const loss = this.#lossOf(entity, node);
    if (loss !== undefined) {
      // An area is back once it has replayed its journal and said so there.
      if (entity.startsWith('area/')) return [];
      return this.#back(loss, entity, node, at, '');
    }
    if (!this.#placed || from === undefined || from === node) return [];
    const [name] = this.#names([entity]);
    return name === undefined ? [] : [`${capital(name)} moves from ${from} to ${node}.`];
  }

  /** The loss an entity that starts on `node` comes back from, if it hasn't already. */
  #lossOf(entity: string, node: string): Loss | undefined {
    const loss = this.losses.findLast((l) => l.held.includes(entity));
    return loss?.back.has(entity) === false && this.holders.get(entity) === node ? loss : undefined;
  }

  #back(loss: Loss, entity: string, node: string, at: number, more: string): string[] {
    loss.back.set(entity, { node, at });
    const [name] = this.#names([entity]);
    if (name === undefined) return [];
    return [
      `${capital(name)} is back, on ${node}, ${seconds(at - loss.at)} after ${loss.node} went.${more}`,
    ];
  }

  #journaled(node: string, stream: string, event: Fields, at: number): string[] {
    if (stream.startsWith('dispatcher-')) return this.#dispatched(event);
    const id = [...this.#areas.keys()].find((a) => stream.endsWith(`-${a}`)) ?? stream;
    const area = capital(this.#area(id));
    const train = this.trains.get(String(event['train']))?.headcode ?? String(event['train']);
    switch (event['type']) {
      case 'started': {
        const loss = this.#lossOf(`area/${id}`, node);
        if (loss === undefined) return [];
        const more =
          ' It has its routes, from its journal, and clears no signal until the railway reports.';
        return this.#back(loss, `area/${id}`, node, at, more);
      }
      case 'routeSet':
        this.#refused.delete(String(event['route']));
        return [`${area} sets a route from ${routeText(String(event['route']))}.`];
      case 'trainAccepted':
        return [
          `${area} agrees to take ${train} on from ${this.#area(event['from'])}, before it gets there.`,
        ];
      case 'authorityGranted':
        return [`${area} lets ${train} run as far as ${this.#end(event['end'] as Fields)}.`];
      case 'authorityLapsed':
        return [`${train}’s permission to move has run out, and ${this.#area(id)} forgets it.`];
      case 'emergencyStopped':
        return [`${area} stops ${train} at once: its way ahead isn’t safe.`];
      case 'emergencyLifted':
        return [`${area} lets ${train} go on: its way ahead is safe again.`];
      default:
        return [];
    }
  }

  #end(end: Fields): string {
    if ('signal' in end) return `signal ${String(end['signal'])}`;
    if ('boundary' in end) {
      return `signal ${String(end['boundary'])}, where ${this.#area(end['next'])} begins`;
    }
    return `the edge of the railway, at ${String(end['joint'])}`;
  }

  #dispatched(event: Fields): string[] {
    const { type, stretch, working } = event;
    if (type === 'claimed' && typeof stretch === 'string') {
      return [
        `The dispatcher keeps single-track stretch ${stretch} for ${String(working)}, so nothing meets it there.`,
      ];
    }
    return [];
  }

  /** A route the dispatcher asked for and wasn't given, told once until it's set. */
  #refusal(line: Line): string[] {
    const { working, route, reply } = line;
    const refusal = (reply as { readonly refusal?: Fields } | null | undefined)?.refusal;
    const key = String(working);
    if (this.#refused.get(String(route)) === key) return [];
    this.#refused.set(String(route), key);
    const why =
      refusal === undefined
        ? 'no answer came in time'
        : typeof refusal['with'] === 'string'
          ? `it conflicts with the one from ${routeText(refusal['with'])}`
          : 'the way isn’t free';
    return [
      `The dispatcher asks for a route from ${routeText(String(route))} for ${String(working)}, and is refused: ${why}. It keeps asking.`,
    ];
  }

  /** What the plant says of its trains and its signals. */
  #onTheLine(line: Line, at: number): string[] {
    const headcode = String(line['headcode']);
    const area = String(line['area']);
    const train = this.trains.get(String(line['train']));
    switch (line.ev) {
      case 'trainPlaced':
        this.trains.set(String(line['train']), { headcode, area, moving: false, held: false });
        return [`Train ${headcode} is on the railway, at ${this.#area(area)}.`];
      case 'trainMoving': {
        if (train) train.moving = true;
        const moves = `${headcode} moves off.`;
        if (this.#placed) return [moves];
        this.#placed = true;
        return [...this.#whoRunsWhat(), moves];
      }
      case 'trainStanding':
        if (train) train.moving = false;
        return [`${headcode} comes to a stand at ${this.#area(area)}.`];
      case 'trainGone':
        this.trains.delete(String(line['train']));
        return [`${headcode} leaves the railway.`];
      case 'trainPassed':
        return this.#pass(train, headcode, String(line['signal']), area, at);
      case 'cabHeld':
        return this.#cab(train, String(line['train']), line['held'] === true);
      case 'lamp':
        return this.#lamp(String(line['signal']), area, line['lamp'] === 'proceed', at);
      case 'signalsDropped': {
        const signals = line['signals'] as readonly string[];
        for (const signal of signals) {
          this.#cleared.delete(signal);
          this.#dropped.add(signal);
        }
        const [one] = signals;
        const which =
          signals.length === 1
            ? `Signal ${String(one)} drops`
            : `Signals ${list([...signals])} drop`;
        return [
          `${which} to danger, with nothing from ${this.#area(area)}’s interlocking to hold ${signals.length === 1 ? 'it' : 'them'} clear.`,
        ];
      }
      case 'incident':
        return this.#problem(`INCIDENT on the railway: ${JSON.stringify(line)}`);
      default:
        return [];
    }
  }

  #whoRunsWhat(): string[] {
    const nodes = [...new Set(this.holders.values())].sort();
    return nodes.map((node) => `${node} runs ${list(this.#names(this.heldBy(node)))}.`);
  }

  #pass(
    train: Train | undefined,
    headcode: string,
    signal: string,
    area: string,
    at: number,
  ): string[] {
    const clearedAt = this.#cleared.get(signal)?.at;
    if (clearedAt !== undefined) this.passed.push({ headcode, signal, area, at, clearedAt });
    const into = train !== undefined && train.area !== area ? `, into ${this.#area(area)}` : '';
    if (train) train.area = area;
    const loss = this.losses.findLast((l) => l.back.has(`area/${area}`));
    const since =
      loss !== undefined && clearedAt !== undefined && clearedAt > loss.at
        ? `, cleared since ${loss.node} went`
        : '';
    return [`${headcode} passes signal ${signal}${into}${since}.`];
  }

  #cab(train: Train | undefined, id: string, held: boolean): string[] {
    // Every train starts held, until its computer first drives it.
    if (train === undefined || train.held === held) return [];
    train.held = held;
    const { headcode } = train;
    if (!held) {
      return [
        `${headcode} is driven again, by its computer on ${String(this.holders.get(`train/${id}`))}.`,
      ];
    }
    return train.moving
      ? [`${headcode} brakes on its own: it hears nothing from the computer driving it.`]
      : [`${headcode} hears nothing from the computer driving it, so its brakes stay on.`];
  }

  #lamp(signal: string, area: string, proceed: boolean, at: number): string[] {
    if (!proceed) {
      this.#cleared.delete(signal);
      return [];
    }
    this.#cleared.set(signal, { area, at });
    return this.#dropped.delete(signal)
      ? [`Signal ${signal} clears again: the way past it is known to be safe.`]
      : [];
  }
}
