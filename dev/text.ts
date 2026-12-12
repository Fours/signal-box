// Words for the dev view: the plant's record and the area's refusals.
import type { AuthorityEnd, CabAuthority, PlantRecord, Refusal } from 'signal-box';

export function refusalText(refusal: Refusal): string {
  switch (refusal.reason) {
    case 'conflict':
      return `conflicts with ${refusal.with}`;
    case 'pointsLocked':
      return `points ${refusal.points} locked by ${refusal.by}`;
    case 'pointsOccupied':
      return `points ${refusal.points} occupied`;
    case 'pointsUnknown':
      return `points ${refusal.points} not detected`;
    case 'heldByTrain':
      return `${refusal.section} is held for train ${refusal.train} until it passes the signal`;
    case 'unknownRoute':
      return 'no such route';
    case 'alreadySet':
      return 'already set';
    case 'notSet':
      return 'not set';
    case 'recovering':
      return 'the area is recovering: no full report from the field yet';
    case 'fringeConflict':
      return `the neighbour won't lock its overlap: it conflicts with ${refusal.with}`;
    case 'neighbourUnavailable':
      return 'set, but the neighbour has not locked its overlap yet';
  }
}

export function recordText(r: PlantRecord): string {
  switch (r.type) {
    case 'occupancy':
      return `${r.section} ${r.occupied ? 'occupied' : 'clear'}`;
    case 'pointsMoving':
      return `${r.points} moving to ${r.to} (${(r.throwMs / 1_000).toFixed(1)} s)`;
    case 'pointsDetected':
      return `${r.points} detected ${r.position}`;
    case 'lamp':
      return `${r.signal} shows ${r.lamp}${r.cause === 'holdExpired' ? ', unrefreshed' : ''}`;
    case 'trainPlaced':
      return `train ${r.train} placed on ${r.sections.join(', ')}`;
    case 'trainEntered':
      return `train ${r.train} enters ${r.section}`;
    case 'trainLeft':
      return `train ${r.train} clears ${r.section}`;
    case 'trainGone':
      return `train ${r.train} leaves at ${r.joint}`;
    case 'cabDisplay':
      return `${r.train}'s cab shows ${authorityText(r.display)}`;
    case 'cabHeld':
      return r.held ? `${r.train}'s cab brakes: nothing drove it` : `${r.train}'s cab driven again`;
    case 'endsChanged':
      return `${r.train} changes ends, head on ${r.head}`;
    case 'changeEndsIgnored':
      return `${r.train} can't change ends while moving`;
    case 'radioCut':
      return `${r.train}'s radio ${r.cut ? 'cut' : 'restored'}`;
    case 'trackCircuit':
      return `${r.section}'s track circuit ${r.failed ? 'failed' : 'repaired'}`;
    case 'incident':
      return `INCIDENT ${incidentText(r)}`;
  }
}

function incidentText(r: Extract<PlantRecord, { type: 'incident' }>): string {
  switch (r.kind) {
    case 'collision':
      return `collision: ${r.trains.join(' and ')} on ${r.sections.join(', ')}`;
    case 'pointsMovedUnderTrain':
      return `points ${r.points} moved under a train on ${r.section}`;
    case 'runThrough':
      return `train ${r.train} ran through ${r.points}`;
    case 'derailment':
      return `train ${r.train} derailed at ${r.points}`;
    case 'spad':
      return `train ${r.train} passed ${r.signal} at danger`;
    case 'authorityOverrun':
      return `train ${r.train} overran ${authorityText(r.display)}`;
  }
}

function authorityText(display: CabAuthority): string {
  if (display === null) return 'no authority';
  return `authority to ${'signal' in display.end ? display.end.signal : display.end.joint}`;
}

/** Where an end of authority is: a signal, a boundary signal into the next area, or the edge. */
export function endText(end: AuthorityEnd): string {
  if ('signal' in end) return end.signal;
  if ('boundary' in end) return `${end.boundary}, into ${end.next}`;
  return `the edge at ${end.joint}`;
}
