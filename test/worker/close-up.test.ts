// The close-up's track crosses to the page in `ready` (milestone 6, "Repo shape"): each area's board
// sampled, and the sections the timetable calls at, which get platforms. A layout with no scene
// block sends none, and the page says there's no close-up for it.
import { describe, expect, it } from 'vitest';
import { closeUpOf } from '../../src/worker/index.js';
import { builtIn } from '../plant/helpers.js';
import { liveSetup, plan } from './helpers.js';

describe('the close-up in ready', () => {
  it("carries the network's three boards and the platforms network-hour calls at", () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 1 });
    const ready = s.posted[0];
    if (ready?.type !== 'ready') throw new Error('No ready');
    expect(ready.closeUp?.track.boards.map((b) => b.area)).toEqual([
      'junction',
      'single',
      'terminus',
    ]);
    expect(ready.closeUp?.platforms).toEqual(['L_T5', 'L_T11', 'T_T5', 'T_T7', 'T_T13']);
    // A plain value, as everything posted to the page is.
    expect(JSON.parse(JSON.stringify(ready.closeUp))).toEqual(ready.closeUp);
  });

  it('is null for a layout with no scene block', () => {
    const plain = builtIn('passing-loop');
    expect(plain.scene).toBeUndefined();
    expect(closeUpOf({ ...plan, layout: plain })).toBeNull();
  });
});
