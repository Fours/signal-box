// The overlay (milestone 6, T6, decision 0029): what the interlocking believes, laid on the track
// it believes it of. A strip between each section's rails takes the colour the panel lights the
// section in, and a section where a lie hides something has a line in `--lie` down each side of its
// bed, as the panel outlines it. Off, which is how the scene opens, none of it is drawn. It's built
// with the board, so its shader is ready when a visitor turns it on. The strips share a material
// for each colour, so turning a section's tint swaps one for another, and costs nothing.
import * as THREE from 'three';
import type { BoardTrack, SectionId } from 'signal-box';
import type { Belief, Tint } from '../model/index.ts';
import { grp, type Kit } from './kit.ts';
import { night } from './palette.ts';
import { framesOf, sweep } from './track.ts';

/** The strip: between the rails, over the sleepers and under the rails' tops. */
const STRIP = { half: 0.42, y: 0.335 } as const;
/** The lines down a lying section's bed, out past the sleepers. */
const EDGE = { from: 0.9, to: 1.3, y: 0.2 } as const;

export interface Overlay {
  /** Tints each section as believed, or takes the overlay off with null. */
  show(belief: Readonly<Record<SectionId, Belief>> | null): void;
  /** What it last drew, by section, or null while it's off: for the probe. */
  drawn(): Readonly<Record<SectionId, Belief>> | null;
}

export function buildOverlay(k: Kit, root: THREE.Group, track: BoardTrack): Overlay {
  const flat = (color: number) =>
    k.own(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
  const tints: Record<Tint, THREE.Material> = {
    clear: flat(night.tint.clear),
    locked: flat(night.tint.locked),
    occupied: flat(night.tint.occupied),
    unknown: flat(night.tint.unknown),
    suspect: flat(night.tint.suspect),
  };
  const lie = flat(night.tint.lie);
  const all = grp();
  all.visible = false;
  const strips = new Map<SectionId, { strip: THREE.Mesh; edges: THREE.Group }>();
  for (const s of track.sections) {
    const frames = framesOf(s.samples, s.heights);
    const ribbon = (from: number, to: number, y: number, m: THREE.Material) =>
      new THREE.Mesh(
        sweep(frames, [
          [to, y],
          [from, y],
        ]),
        m,
      );
    const strip = ribbon(-STRIP.half, STRIP.half, STRIP.y, tints.clear);
    const edges = grp(
      ribbon(EDGE.from, EDGE.to, EDGE.y, lie),
      ribbon(-EDGE.to, -EDGE.from, EDGE.y, lie),
    );
    edges.visible = false;
    all.add(strip, edges);
    strips.set(s.id, { strip, edges });
  }
  root.add(all);

  let drawn: Record<SectionId, Belief> | null = null;
  return {
    show(belief) {
      all.visible = belief !== null;
      if (belief === null) {
        drawn = null;
        return;
      }
      drawn = {};
      for (const [id, { strip, edges }] of strips) {
        // A section the scene isn't told of is unknown, as the interlocking would have it.
        const b = belief[id] ?? { tint: 'unknown', hides: false };
        strip.material = tints[b.tint];
        edges.visible = b.hides;
        drawn[id] = b;
      }
    },
    drawn: () => drawn,
  };
}
