// The railway in Docker, by name (milestone 7, T4): what the `cluster:*` scripts run.
//
//   node scripts/cluster.ts up            build, start, and follow the narrated log
//   node scripts/cluster.ts logs          follow the narrated log
//   node scripts/cluster.ts kill node-2   kill -9
//   node scripts/cluster.ts start node-2  start it again
//   node scripts/cluster.ts judge         the safety invariants, on the run so far
//   node scripts/cluster.ts down          remove it all, the database included
//
// `docker compose` does the work. This is here for what it wouldn't: `docker compose kill` with no
// name kills the plant and Postgres too, which ends the run, so a node has to be named.
import { spawn, spawnSync } from 'node:child_process';
import { narrate } from '../cluster/narrate.ts';
import { Story } from '../cluster/story.ts';

const ROOT = new URL('..', import.meta.url);
const FILE = 'docker-compose.cluster.yml';
/** The services that run cluster/node.ts. */
export const NODES: readonly string[] = ['node-1', 'node-2', 'node-3'];

/** The commit this checkout is on, for the run's row, or `unknown` outside a repository. */
function commit(): string {
  const { status, stdout } = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return status === 0 ? stdout.trim() : 'unknown';
}

let env: NodeJS.ProcessEnv | undefined;
/** What Compose runs with. */
const composeEnv = (): NodeJS.ProcessEnv => (env ??= { COMMIT: commit(), ...process.env });

/** Runs `docker compose` on the cluster, on this terminal, and gives its exit code. */
export function compose(...args: string[]): number {
  const { status, error } = spawnSync('docker', ['compose', '-f', FILE, ...args], {
    cwd: ROOT,
    env: composeEnv(),
    stdio: 'inherit',
  });
  if (error !== undefined) throw new Error(`Can't run docker: ${error.message}`);
  return status ?? 1;
}

/** Runs `docker compose` on the cluster, and gives what it wrote to stdout. */
export function composeOutput(...args: string[]): string {
  const { status, stdout, stderr } = spawnSync('docker', ['compose', '-f', FILE, ...args], {
    cwd: ROOT,
    env: composeEnv(),
    encoding: 'utf8',
  });
  if (status !== 0) throw new Error(`docker compose ${args.join(' ')} failed: ${stderr}`);
  return stdout;
}

/** Follows the cluster's log and tells it. `stop` ends it. */
export function follow(
  story: Story,
  heard?: () => void,
): { readonly done: Promise<void>; stop(): void } {
  const child = spawn('docker', ['compose', '-f', FILE, 'logs', '-f', '-t', '--no-color'], {
    cwd: ROOT,
    env: composeEnv(),
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const say = (sentence: string): void => {
    console.log(sentence);
  };
  return { done: narrate(child.stdout, story, say, heard), stop: () => child.kill() };
}

/** Builds and starts it. If the plant won't start, what it said is on this terminal. */
export function up(): number {
  const status = compose('up', '-d', '--build', '--wait');
  if (status !== 0) compose('logs', '--no-log-prefix', '--tail', '5', 'plant');
  return status;
}

const USAGE =
  'Usage: node scripts/cluster.ts up | logs | kill <node> | start <node> | judge | down';

/** The `docker compose` arguments for a command on one node. Throws, saying why, for any other. */
export function nodeCommand(command: 'kill' | 'start', names: readonly string[]): string[] {
  const [name, ...more] = names;
  if (name === 'plant') {
    throw new Error(
      'The plant is the railway itself, so killing it ends the run: kill a node, or npm run cluster:down',
    );
  }
  if (name === undefined || more.length > 0 || !NODES.includes(name)) {
    throw new Error(`Name one node: npm run cluster:${command} -- ${NODES.join(' | ')}`);
  }
  return [command, name];
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case 'up': {
      const status = up();
      if (status !== 0) return status;
      console.log(
        '\nThe panel: http://127.0.0.1:7080\n' +
          'Backstage: the plant on http://127.0.0.1:7081, node-1 to node-3 on 7082 to 7084.\n' +
          'Ctrl-C stops following. The railway runs on until npm run cluster:down.\n',
      );
      await follow(new Story()).done;
      return 0;
    }
    case 'logs':
      await follow(new Story()).done;
      return 0;
    case 'kill':
    case 'start':
      return compose(...nodeCommand(command, rest));
    case 'judge':
      return compose(...JUDGE);
    case 'down':
      return compose('down', '-v');
    default:
      throw new Error(USAGE);
  }
}

/**
 * The judge, in a container of its own with the plant's settings and the volume its record is on, so
 * a run whose plant has died can still be judged.
 */
export const JUDGE: readonly string[] = ['run', '--rm', 'plant', 'node', 'cluster/judge.ts'];

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
