// Words for the dev view and the panel: the plant's record, the area's refusals, and the log.
import type {
  AuthorityEnd,
  CabAuthority,
  Incident,
  Layout,
  LogEntry,
  PlantRecord,
  Refusal,
} from 'signal-box';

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
    case 'cabEmergency':
      return r.emergency
        ? `${r.train}'s cab brakes at its emergency rate`
        : `${r.train}'s emergency brake released`;
    case 'endsChanged':
      return `${r.train} changes ends, head on ${r.head}`;
    case 'changeEndsIgnored':
      return `${r.train} can't change ends while moving`;
    case 'radioCut':
      return `${r.train}'s radio ${r.cut ? 'cut' : 'restored'}`;
    case 'trackCircuit':
      return `${r.section}'s track circuit ${r.failed ? 'failed' : 'repaired'}`;
    case 'axleCount':
      if (r.cause === 'disturbed') return `${r.section}'s axle counter loses its count`;
      return r.cause === 'reset'
        ? `${r.section}'s axle counter reset${r.disturbed ? ', still disturbed' : ''}`
        : `${r.section}'s axle counter counts ${String(r.count)}${r.disturbed ? ', disturbed' : ''}`;
    case 'hiding':
      return `fault ${String(r.fault)} ${r.hiding ? 'hides something' : 'hides nothing now'}`;
    case 'fault': {
      const on = r.train === undefined ? '' : ` on ${r.train}`;
      const ignored = r.ignored === undefined ? '' : `, nothing to do (${r.ignored})`;
      return `fault ${r.fault.kind} ${r.phase === 'begin' ? 'begins' : 'ends'}${on}${ignored}`;
    }
    case 'incident':
      return `INCIDENT ${incidentText(r)}`;
  }
}

/** An incident the plant recorded, in words. */
export function incidentText(r: Incident): string {
  switch (r.kind) {
    case 'collision':
      return `collision: ${r.trains.join(' and ')} on ${r.sections.join(', ')}`;
    case 'pointsMovedUnderTrain':
      return `points ${r.points} moved under a train on ${r.section}`;
    case 'runThrough':
      return `train ${r.train} ran through ${r.points}`;
    case 'derailment':
      return `train ${r.train} derailed at ${r.points}`;
    case 'obstructionStruck':
      return `train ${r.train} struck an obstruction on ${r.section}`;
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

/** A line of the page's log: the worker's, or a note of the page's own, such as a click that did nothing. */
export type PageLogEntry =
  LogEntry | { readonly at: number; readonly kind: 'note'; readonly text: string };

/** How long, in words: 100 hours, 2 min, or 30 s. */
const duration = (ms: number): string => {
  if (ms % 3_600_000 === 0) return `${String(ms / 3_600_000)} hours`;
  return ms % 60_000 === 0 ? `${String(ms / 60_000)} min` : `${String(Math.round(ms / 1_000))} s`;
};

/** Whether a log line tells of something that went wrong or was refused, to mark it. */
export function logRefused(entry: PageLogEntry): boolean {
  switch (entry.kind) {
    case 'route':
      return entry.reply?.ok !== true;
    case 'dispatcherRefused':
    case 'incident':
    case 'ignored':
    case 'note':
      return true;
    default:
      return false;
  }
}

/** Who failed over, in words: an area's interlocking, by its name on `layout`, or the dispatcher. */
function failoverWho(entry: Extract<LogEntry, { kind: 'failover' }>, layout?: Layout): string {
  if (entry.entity === 'dispatcher') return 'The dispatcher';
  return `${layout?.areas.find((a) => a.id === entry.id)?.name ?? entry.id}'s interlocking`;
}

function nodeText(entry: Extract<LogEntry, { kind: 'node' }>): string {
  if (entry.alive) return `${entry.node} started`;
  const [last, ...others] = entry.left ?? [];
  // Of four members, the plant's and one node are half the cluster, or more once the others are
  // downed, and keep it either way: the plant's member is its first seed (Troupe's 0042).
  if (last === undefined || others.length > 0) return `${entry.node} killed`;
  return `${entry.node} killed: ${last} and the plant's member keep the cluster, since the plant's member is its first seed, and ${last} takes on everything`;
}

/** A line of the log, in words, with areas named as `layout` names them. */
export function logText(entry: PageLogEntry, layout?: Layout): string {
  switch (entry.kind) {
    case 'route': {
      const verb = entry.request === 'setRoute' ? 'Set' : 'Cancel';
      if (entry.reply === null) return `${verb} ${entry.route}: the area didn't answer in time`;
      if (entry.reply.ok) {
        return entry.request === 'setRoute' ? `Set ${entry.route}` : `Cancelled ${entry.route}`;
      }
      return `${verb} ${entry.route} refused: ${refusalText(entry.reply.refusal)}`;
    }
    case 'approachLocked':
      return `${entry.route} approach locked: a train may have seen its signal clear, so it releases in up to ${duration(entry.ms)}, or once the train has stopped or passed`;
    case 'dispatcher':
      return `Dispatcher ${entry.on ? 'on' : 'off'}`;
    case 'dispatcherRefused':
      return entry.refusal === null
        ? `The dispatcher asked for ${entry.route}, for ${entry.working}, and had no answer in time`
        : `The dispatcher was refused ${entry.route}, for ${entry.working}: ${refusalText(entry.refusal)}`;
    case 'dispatcherCancelled':
      return `The dispatcher cancelled ${entry.route}: no train is coming to it`;
    case 'node':
      return nodeText(entry);
    case 'failover': {
      const who = failoverWho(entry, layout);
      if (entry.to === null) return `${who} went down with ${entry.from ?? 'its node'}`;
      if (entry.from === null) return `${who} failed over to ${entry.to}`;
      return `${who} moved from ${entry.from} to ${entry.to}`;
    }
    case 'radio':
      return `${entry.headcode}'s radio ${entry.cut ? 'cut' : 'restored'}`;
    case 'trackCircuit':
      return `${entry.section}'s track circuit ${entry.failed ? 'failed' : 'repaired'}`;
    case 'incident':
      return `INCIDENT: ${incidentText(entry.incident)}. The railway stopped here: pick a speed to go on`;
    case 'freshRun':
      return `A fresh run, on seed ${String(entry.seed)}: the last, on seed ${String(entry.previous)}, ran ${duration(entry.after)} of railway time, as much as a tab should hold`;
    case 'ignored':
      return `Not done: ${entry.why}`;
    case 'note':
      return entry.text;
  }
}
