// What scripts/cluster-smoke.ts asks of the story so far, apart from Docker so they can be tested.
import type { Loss, Story } from '../cluster/story.ts';

/** A port as `docker compose ps --format json` gives it. One that isn't published has 0. */
export interface Port {
  readonly URL: string;
  readonly TargetPort: number;
  readonly PublishedPort: number;
}

/** The ports published on any address but this machine's own. */
export function publishedElsewhere(ports: readonly Port[]): string[] {
  return ports
    .filter((p) => p.PublishedPort !== 0 && p.URL !== '127.0.0.1')
    .map((p) => `${p.URL}:${String(p.PublishedPort)}`);
}

const areasOf = (entities: readonly string[]): string[] =>
  entities.filter((e) => e.startsWith('area/')).map((e) => e.slice(5));

/** Whether a node holds an area with a signal at proceed, so killing it has something to show. */
export function readyToKill(story: Story, node: string): boolean {
  const areas = areasOf(story.heldBy(node));
  return story.atProceed().some((area) => areas.includes(area));
}

/**
 * Whether everything a node held is back on another. An area counts once it has journaled that it
 * is. The computer of a train that has left the railway since is never missed.
 */
export function allBack(story: Story, loss: Loss): boolean {
  return loss.held.every(
    (e) => loss.back.has(e) || (e.startsWith('train/') && !story.trains.has(e.slice(6))),
  );
}

/** Whether a train has passed a signal that an area the node held has cleared since it came back. */
export function passedSince(story: Story, loss: Loss): boolean {
  return story.passed.some((p) => {
    const back = loss.back.get(`area/${p.area}`);
    return back !== undefined && p.clearedAt >= back.at;
  });
}
