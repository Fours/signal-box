// The hunt's fault mixes (milestone 4, "Mixes and the hunt"): what each seed draws, since one mix
// rarely draws the combinations that find the deep bugs (Troupe's 0043). Every mix draws the
// railway's own faults beside Rehearsal's, except `railway`, which draws them alone. Milestone 5's
// lies are drawn only in `lies` and `heavy`, so the rest rehearse what milestone 4's did.
import type { FaultKind, FaultOptions, NetworkMode } from '@kylewillett/troupe/rehearsal';
import type { Layout } from '../layout/index.js';
import { lieFaults, railwayFaults } from './faults.js';

/** Every mix, in the order the hunt runs them. */
export const MIXES = ['all', 'nodes', 'network', 'railway', 'heavy', 'lies'] as const;

/** One of {@link MIXES}. */
export type Mix = (typeof MIXES)[number];

/** Whether `name` is a mix's. */
export function isMix(name: unknown): name is Mix {
  return (MIXES as readonly unknown[]).includes(name);
}

/** Rehearsal's default rate, in faults a minute, which `railway` and `heavy` double. */
const PER_MINUTE = 6;

// The scenario has no spares, so `nodes` can't draw a join.
const NODE_FAULTS: readonly FaultKind[] = ['kill', 'pause', 'leave'];
const DISK_FAULTS: readonly FaultKind[] = ['slow', 'hang', 'error', 'lostReplies', 'cut'];

/**
 * The faults `mix` draws on `layout`, with the network in `mode`:
 *
 * - `all`: nodes, clocks, network and disks at Rehearsal's default rate, and the railway's own
 * - `nodes`: kills, pauses and leaves, with disk faults, and the railway's own
 * - `network`: the network alone, and the railway's own
 * - `railway`: the railway's own alone, at twice the rate
 * - `heavy`: every kind at twice the rate, three at once, the lies among them
 * - `lies`: the lies and obstructions, with the railway's own, and kills, pauses and partitions of
 *   the nodes, since a lie under a restart is what the cross-checks find hardest, at twice the rate
 * @throws TypeError for a mix or mode that isn't one.
 */
export function faultsOf(layout: Layout, mode: NetworkMode, mix: Mix): FaultOptions {
  if (!(['contract', 'chaos'] as readonly unknown[]).includes(mode)) {
    throw new TypeError(`A network mode is contract or chaos, not ${mode as string}`);
  }
  const own = railwayFaults(layout);
  switch (mix) {
    case 'all':
      return { nodes: true, clocks: true, network: mode, disks: true, own };
    case 'nodes':
      return { only: [...NODE_FAULTS, ...DISK_FAULTS], network: mode, own };
    case 'network':
      return {
        only: [
          'partition',
          'reset',
          'delay',
          'reorder',
          ...(mode === 'chaos' ? (['lose', 'duplicate'] as const) : []),
        ],
        network: mode,
        own,
      };
    case 'railway':
      return { only: [], network: mode, own, perMinute: 2 * PER_MINUTE };
    case 'heavy':
      return {
        nodes: true,
        clocks: true,
        network: mode,
        disks: true,
        own: { ...own, ...lieFaults(layout) },
        perMinute: 2 * PER_MINUTE,
        concurrent: 3,
      };
    case 'lies':
      return {
        only: ['kill', 'pause', 'partition'],
        network: mode,
        own: { ...own, ...lieFaults(layout) },
        perMinute: 2 * PER_MINUTE,
      };
    default:
      throw new TypeError(`A mix is one of ${MIXES.join(', ')}, not ${String(mix)}`);
  }
}
