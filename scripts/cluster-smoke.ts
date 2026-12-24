// The railway in Docker, checked end to end (milestone 7, T4). It builds and starts
// docker-compose.cluster.yml, waits for a train to run and node-2 to hold an area with a signal at
// proceed, and kills node-2. Everything it held has to be back on the other nodes within
// BACK_WITHIN_MS. Then it starts node-2 again, waits for it to take back some of what it held, and
// for a train to run past a signal that one of its areas has cleared since the kill, and judges the
// run by the hunt's safety invariants. It removes the cluster at the end, pass or fail, so it won't
// start while there's one already.
//
//   npm run cluster:smoke
//
// The panel has to be served too, with a view of the railway sent to it.
//
// It reads the story the narrator tells (cluster/story.ts) and prints it as it goes. At real time,
// it takes about two minutes once the image is built.
import { Story } from '../cluster/story.ts';
import { compose, composeOutput, follow, JUDGE, up } from './cluster.ts';
import {
  allBack,
  passedSince,
  publishedElsewhere,
  readyToKill,
  type Port,
} from './smoke-checks.ts';

const NODE = 'node-2';
/** What T3 holds a failover to, plus what a busy CI runner may add. */
const BACK_WITHIN_MS = 30_000;
const START_DEADLINE_MS = 60_000;
/** The first train reaches the single line about 65 s in, and the next signal about 55 s later. */
const PASS_DEADLINE_MS = 180_000;
const RETURN_DEADLINE_MS = 60_000;
/** Nodes to kill as well, so nothing can come back: to see this fail. */
const ALSO_KILL = (process.env['SMOKE_ALSO_KILL'] ?? '').split(',').filter((n) => n !== '');

const story = new Story();
let check: (() => void) | undefined;

/** Resolves once `done` holds, checked after every line, or rejects after `ms`. */
function until(what: string, ms: number, done: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void): void => {
      check = undefined;
      clearTimeout(timer);
      settle();
    };
    const timer = setTimeout(() => {
      finish(() => {
        reject(new Error(`timed out after ${String(ms / 1_000)} s waiting for ${what}`));
      });
    }, ms);
    check = () => {
      const [problem] = story.problems;
      if (problem !== undefined) {
        finish(() => {
          reject(new Error(problem));
        });
      } else if (done()) finish(resolve);
    };
    check();
  });
}

function run(...args: string[]): void {
  if (compose(...args) !== 0) throw new Error(`docker compose ${args.join(' ')} failed`);
}

const say = (text: string): void => {
  console.log(`\nsmoke: ${text}\n`);
};

/** The ports every container has published. */
function published(): Port[] {
  const lines = composeOutput('ps', '--format', 'json').trim().split('\n');
  return lines.flatMap((line) => (JSON.parse(line) as { Publishers?: Port[] }).Publishers ?? []);
}

/** Opens the panel's stream, as its page does, and resolves once it's sent a view of a train. */
async function panelShowsATrain(): Promise<void> {
  const page = await fetch('http://127.0.0.1:7080/');
  const text = await page.text();
  if (!page.ok || !text.includes('id="root"')) {
    throw new Error(`the panel answered ${String(page.status)}: ${text.slice(0, 200)}`);
  }
  const timeout = AbortSignal.timeout(START_DEADLINE_MS);
  const events = await fetch('http://127.0.0.1:7080/events', { signal: timeout });
  if (!events.ok || events.body === null) {
    throw new Error(`the panel's events answered ${String(events.status)}`);
  }
  let sent = '';
  // Leaving the loop closes the stream.
  for await (const chunk of events.body.pipeThrough(new TextDecoderStream())) {
    sent += chunk;
    if (sent.includes('"type":"ready"') && sent.includes('"headcode":"1T01"')) return;
  }
  throw new Error("the panel's events ended without a view of a train");
}

async function main(): Promise<void> {
  if (up() !== 0) throw new Error('the cluster did not start');
  const elsewhere = publishedElsewhere(published());
  if (elsewhere.length > 0) throw new Error(`published beyond 127.0.0.1: ${elsewhere.join(', ')}`);
  const following = follow(story, () => check?.());
  try {
    await until('a train to run', START_DEADLINE_MS, () => {
      return [...story.trains.values()].some((t) => t.moving);
    });
    const backstage = await fetch('http://127.0.0.1:7081/');
    if (!backstage.ok) throw new Error(`Backstage answered ${String(backstage.status)}`);
    await panelShowsATrain();
    say('the panel is served, and shows the train');
    await until(`${NODE} to hold an area with a signal at proceed`, START_DEADLINE_MS, () =>
      readyToKill(story, NODE),
    );

    say(`killing ${[NODE, ...ALSO_KILL].join(', ')}`);
    run('kill', NODE, ...ALSO_KILL);
    await until(`${NODE} to be gone`, BACK_WITHIN_MS, () =>
      story.losses.some((l) => l.node === NODE),
    );
    const loss = story.losses.find((l) => l.node === NODE);
    if (loss === undefined) throw new Error(`${NODE} never went`);
    await until(`${loss.held.join(', ')} to be back on another node`, BACK_WITHIN_MS, () =>
      allBack(story, loss),
    );
    const slowest = Math.max(...[...loss.back.values()].map((b) => b.at - loss.at));
    say(`all ${NODE} held was back within ${String(Math.round(slowest))} ms of the kill`);

    // While the train runs on, the node comes back.
    run('start', NODE);
    await until(`${NODE} to take back something it held`, RETURN_DEADLINE_MS, () =>
      story.heldBy(NODE).some((e) => loss.held.includes(e)),
    );
    say(`${NODE} runs ${story.heldBy(NODE).join(', ')} again`);

    await until('a train to pass a signal cleared since the kill', PASS_DEADLINE_MS, () =>
      passedSince(story, loss),
    );
    say('a train has run past a signal cleared since the kill. Judging the run');
    run(...JUDGE);
    say('passed');
  } finally {
    check = undefined;
    following.stop();
    await following.done;
  }
}

if (composeOutput('ps', '-aq').trim() !== '') {
  console.error(
    'smoke: the cluster is there already, and this would remove it: npm run cluster:down',
  );
  process.exit(1);
}
let failed = false;
try {
  await main();
} catch (error) {
  failed = true;
  console.error(`\nsmoke: FAILED: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  compose('down', '-v');
}
process.exitCode = failed ? 1 : 0;
