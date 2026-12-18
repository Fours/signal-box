// Cross-checks on points (milestone 5, T5): points are believed only when their detection follows
// what they were told. The area keeps the position it last threw each set of points to, folded from
// what its routes call for, and whether their detection has followed that throw since. Points
// detected anywhere but where they were last thrown, or detected in the new position without being
// seen to drop out of detection first, count as undetected until they're thrown again and seen to
// move (decision 0010). Each check is a function of its own, so milestone 7's mutation testing can
// break one at a time.
import type { Detection } from '../field/index.js';
import type { PointsId, PointsPosition } from '../layout/index.js';
import type { AreaState, Correspondence, PointsBelief } from './protocol.js';

/**
 * A set of points before the area has heard of them. The plant starts every set lying normal, as
 * the layout's points rest, so the area starts as if it had thrown them there while it was away:
 * detected normal, it trusts them.
 */
export const UNKNOWN_POINTS: PointsBelief = {
  detected: 'unknown',
  thrown: 'normal',
  correspondence: 'away',
};

/**
 * Where the area believes a set of points lies: where they're detected, if that's where it last
 * threw them and their detection has followed the throw; `'none'` if it hasn't, as if undetected;
 * unknown until the field says. On a journal from before T5, which never says it checks, wherever
 * they're detected.
 */
export function detection(state: AreaState, id: PointsId): Detection | 'unknown' {
  const p = state.points[id];
  if (p === undefined) return 'unknown';
  if (!state.pointsChecked || p.detected === 'unknown' || p.detected === 'none') return p.detected;
  return inCorrespondence(p) ? p.detected : 'none';
}

/**
 * Whether the area holds a set of points out of correspondence, counted as undetected until they're
 * thrown again.
 */
export function outOfCorrespondence(state: AreaState, id: PointsId): boolean {
  return state.pointsChecked && state.points[id]?.correspondence === 'lost';
}

/** Whether a set of points' detection is where it was last thrown, and has followed the throw. */
export function inCorrespondence(p: PointsBelief): boolean {
  return p.correspondence === 'corresponds' && p.detected === p.thrown;
}

/**
 * What the area makes of a new reading of a set of points' detection:
 * - undetected after a throw is the drop-out it was waiting for;
 * - detected where they were thrown corresponds, once seen to drop out, or as the area comes back;
 *   detected there before the drop-out is points that didn't move, so out of correspondence;
 * - detected in the other position is what a throw starts from, before the drop-out, and is out
 *   of correspondence once the points have corresponded or dropped out.
 * Out of correspondence lasts until the next throw.
 */
export function followed(
  was: Correspondence,
  thrown: PointsPosition,
  d: Detection,
): Correspondence {
  if (was === 'lost') return 'lost';
  if (d === 'none') return was === 'corresponds' ? 'corresponds' : 'droppedOut';
  if (d === thrown) return seenToMove(was);
  return wrongPosition(was);
}

/** Detected where they were thrown: believed if seen to move, or if the area was away. */
export function seenToMove(was: Correspondence): Correspondence {
  return was === 'thrown' ? 'lost' : 'corresponds';
}

/**
 * Detected in the position they were thrown from. Before the drop-out it's where the throw starts.
 * After it, a reading delayed in the field's reports, so the area waits for the drop-out again. Once
 * they corresponded, detection changed with no throw: out of correspondence.
 */
export function wrongPosition(was: Correspondence): Correspondence {
  switch (was) {
    case 'corresponds':
      return 'lost';
    case 'droppedOut':
      return 'thrown';
    default:
      return was;
  }
}

/**
 * The area throws a set of points to a new position. Detected in the other position, it waits for
 * the drop-out; undetected, it has already dropped out; detected there already, they can't be seen
 * to move, so they're out of correspondence until thrown again; unknown, the area is away.
 */
export function thrownTo(p: PointsBelief, to: PointsPosition): PointsBelief {
  if (p.thrown === to) return p;
  const correspondence: Correspondence =
    p.detected === 'unknown'
      ? 'away'
      : p.detected === 'none'
        ? 'droppedOut'
        : p.detected === to
          ? 'lost'
          : 'thrown';
  return { ...p, thrown: to, correspondence };
}

/**
 * What the area keeps of a set of points as it forgets their detection, on a restart or when it
 * hasn't heard of them: the last throw, and anything it doubted. A drop-out it was waiting for may
 * have come while it was away, so it trusts them detected where they were thrown (decision 0009).
 */
export function forgotten(p: PointsBelief): PointsBelief {
  return {
    detected: 'unknown',
    thrown: p.thrown,
    correspondence: p.correspondence === 'thrown' ? 'away' : p.correspondence,
  };
}

/** The area's points once it has thrown each to where `throws` says. */
export function withThrows(
  state: AreaState,
  throws: Readonly<Record<PointsId, PointsPosition>>,
): AreaState {
  let points = state.points;
  for (const [id, to] of Object.entries(throws)) {
    const p = points[id];
    if (p === undefined || p.thrown === to) continue;
    points = { ...points, [id]: thrownTo(p, to) };
  }
  return points === state.points ? state : { ...state, points };
}
