// Tells the cluster's story from `docker compose logs`, in plain words (story.ts).
// `npm run cluster:logs` runs it on the cluster's log:
//
//   docker compose -f docker-compose.cluster.yml logs -f -t --no-color | node cluster/narrate.ts
//
// It needs the timestamps (-t), so the history it reads at the start keeps its real timing.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { InOrder, parseComposeLine, type TimedLine } from './compose.ts';
import { Story } from './story.ts';

/** How often it looks for lines that have waited long enough, in ms. */
const LOOK_MS = 100;

/**
 * Tells `story` each line of `input`, in the order written, and gives `say` its sentences. `heard`
 * is called after every line. Resolves once the input has ended and all of it is told.
 */
export async function narrate(
  input: Readable,
  story: Story,
  say: (sentence: string) => void,
  heard: () => void = () => undefined,
): Promise<void> {
  const order = new InOrder();
  const tell = (lines: readonly TimedLine[]): void => {
    for (const { service, text, at, exited } of lines) {
      const said =
        exited === undefined ? story.read(service, text, at) : story.exited(service, exited, at);
      said.forEach(say);
      heard();
    }
  };
  const timer = setInterval(() => {
    tell(order.take(performance.now()));
  }, LOOK_MS);
  try {
    for await (const raw of createInterface({ input, crlfDelay: Infinity })) {
      const line = parseComposeLine(raw);
      if (line !== undefined) order.push(line, performance.now());
    }
  } finally {
    clearInterval(timer);
  }
  tell(order.rest());
}

if (import.meta.main) {
  await narrate(process.stdin, new Story(), (sentence) => {
    process.stdout.write(`${sentence}\n`);
  });
}
