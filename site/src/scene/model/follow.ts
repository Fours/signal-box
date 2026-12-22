// Where the camera looks as it follows a train (milestone 6, T6): the board the train's head is on,
// and the middle of the cars it has there. So as the head runs out through a portal, the camera
// goes to the next area's board and watches the train come out of its portal, and a train that has
// left the railway is followed no more.
import type { AreaId, BoardPoint, TrainId } from 'signal-box';
import type { SceneValues } from './scene.ts';

/** A followed train's board, and where on it to look. */
export interface Followed {
  readonly area: AreaId;
  readonly at: BoardPoint;
}

/** Where to look to follow `id`, or null once it's off the boards for good. */
export function followed(values: SceneValues, id: TrainId): Followed | null {
  const train = values.trains.find((t) => t.id === id);
  if (train === undefined) return null;
  const area = train.head?.area ?? train.cars.at(-1)?.area;
  if (area === undefined) return null;
  const here = train.cars.filter((c) => c.area === area);
  if (here.length === 0) return train.head === null ? null : { area, at: train.head.at };
  const mean = (i: 0 | 1) => here.reduce((sum, c) => sum + c.at[i], 0) / here.length;
  return { area, at: [mean(0), mean(1)] };
}
