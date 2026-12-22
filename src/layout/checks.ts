// The checks a layout's shape can't express. Each one reports every problem it finds, naming the
// object and what's wrong, so a layout with several problems shows them all at once.
import { areaOfSignal, sectionsBeyond } from './areas.js';
import type {
  Coordinate,
  Crossing,
  JointId,
  LayoutSpec,
  ListedRoute,
  Points,
  Section,
  SectionId,
  Signal,
  SingleLine,
} from './types.js';

/** One thing wrong with a layout: the object, such as `section T3`, and what's wrong with it. */
export interface LayoutProblem {
  readonly object: string;
  readonly message: string;
}

/** The layout's objects by id. Duplicates keep the first, and are reported by `checkIds`. */
interface Index {
  readonly spec: LayoutSpec;
  readonly areas: ReadonlySet<string>;
  readonly joints: ReadonlyMap<JointId, Coordinate>;
  readonly sections: ReadonlyMap<SectionId, Section>;
  readonly points: ReadonlySet<string>;
  readonly signals: ReadonlyMap<string, Signal>;
}

type Report = (object: string, message: string) => void;

/** Every problem with a layout whose shape is already valid. Empty when it passes. */
export function checkLayout(spec: LayoutSpec): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  const report: Report = (object, message) => {
    problems.push({ object, message });
  };
  const index = indexLayout(spec);
  checkIds(spec, report);
  for (const section of spec.sections) checkSection(index, section, report);
  checkJoints(index, report);
  for (const points of spec.points) checkPoints(index, points, report);
  checkCrossings(index, report);
  checkSignals(index, report);
  for (const route of spec.routes) checkRoute(index, route, report);
  checkSingleLines(index, report);
  checkConnected(index, report);
  return problems;
}

/** The name a problem gives a route listed by hand. */
export function routeName(route: Pick<ListedRoute, 'entrance' | 'exit'>): string {
  return `route ${route.entrance}-${route.exit}`;
}

function indexLayout(spec: LayoutSpec): Index {
  const byId = <T extends { readonly id: string }>(items: readonly T[]) => {
    const map = new Map<string, T>();
    for (const item of items) if (!map.has(item.id)) map.set(item.id, item);
    return map;
  };
  return {
    spec,
    areas: new Set(spec.areas.map((a) => a.id)),
    joints: new Map([...byId(spec.joints)].map(([id, joint]) => [id, joint.at])),
    sections: byId(spec.sections),
    points: new Set(spec.points.map((p) => p.id)),
    signals: byId(spec.signals),
  };
}

/** Every id is unique across the whole layout, whatever kind of object it names. */
function checkIds(spec: LayoutSpec, report: Report): void {
  const kinds: [string, readonly { readonly id: string }[]][] = [
    ['area', spec.areas],
    ['joint', spec.joints],
    ['section', spec.sections],
    ['points', spec.points],
    ['crossing', spec.crossings],
    ['signal', spec.signals],
    ['single line', spec.singleLines ?? []],
  ];
  const seen = new Map<string, string>();
  for (const [kind, items] of kinds) {
    for (const { id } of items) {
      const first = seen.get(id);
      if (first === undefined) seen.set(id, kind);
      else if (first === kind) report(`${kind} ${id}`, 'has the same id as another ' + kind);
      else report(`${kind} ${id}`, `has the same id as ${first} ${id}`);
    }
  }
}

function checkSection(index: Index, section: Section, report: Report): void {
  const name = `section ${section.id}`;
  if (!index.areas.has(section.area)) report(name, `is in area ${section.area}, which isn't there`);
  const [from, to] = section.ends;
  if (from === to) report(name, `starts and ends at the same joint, ${from}`);
  const ends: [JointId, Coordinate | undefined, Coordinate | undefined, string][] = [
    [from, index.joints.get(from), section.path[0], 'starts'],
    [to, index.joints.get(to), section.path.at(-1), 'ends'],
  ];
  for (const [joint, at, drawn, verb] of ends) {
    if (at === undefined) report(name, `ends at joint ${joint}, which isn't there`);
    else if (drawn !== undefined && (drawn[0] !== at[0] || drawn[1] !== at[1])) {
      report(
        name,
        `path ${verb} at [${drawn.join(', ')}], not at joint ${joint} [${at.join(', ')}]`,
      );
    }
  }
}

/** A plain joint joins at most two sections, and a points joint exactly its points' three. */
function checkJoints(index: Index, report: Report): void {
  const joined = new Map<JointId, SectionId[]>();
  for (const section of index.spec.sections) {
    for (const end of new Set(section.ends))
      joined.set(end, [...(joined.get(end) ?? []), section.id]);
  }
  checkBuffers(index, joined, report);
  const pointsAt = new Map<JointId, Points>();
  for (const points of index.spec.points) {
    const other = pointsAt.get(points.joint);
    if (other === undefined) pointsAt.set(points.joint, points);
    else report(`points ${points.id}`, `are at joint ${points.joint}, as points ${other.id} are`);
  }
  for (const [joint, sections] of joined) {
    const points = pointsAt.get(joint);
    const list = sections.join(', ');
    if (points === undefined && sections.length > 2) {
      report(
        `joint ${joint}`,
        `joins ${String(sections.length)} sections (${list}), but has no points`,
      );
    }
    if (points !== undefined) {
      const own = new Set([points.toe, points.normal, points.reverse]);
      const others = sections.filter((s) => !own.has(s));
      if (others.length > 0) {
        report(
          `joint ${joint}`,
          `joins ${others.join(', ')} besides points ${points.id}'s sections`,
        );
      }
    }
  }
}

/** Buffers stand only at the end of the track, on a joint with one section. */
function checkBuffers(
  index: Index,
  joined: ReadonlyMap<JointId, readonly SectionId[]>,
  report: Report,
): void {
  for (const joint of index.spec.joints) {
    const count = joined.get(joint.id)?.length ?? 0;
    if (joint.buffers === true && count !== 1) {
      report(
        `joint ${joint.id}`,
        `has buffers but joins ${String(count)} sections, not the one at the end of the track`,
      );
    }
  }
}

function checkPoints(index: Index, points: Points, report: Report): void {
  const name = `points ${points.id}`;
  if (!index.joints.has(points.joint)) {
    report(name, `are at joint ${points.joint}, which isn't there`);
  }
  const legs: [string, SectionId][] = [
    ['toe', points.toe],
    ['normal leg', points.normal],
    ['reverse leg', points.reverse],
  ];
  for (const [leg, id] of legs) {
    const section = index.sections.get(id);
    if (section === undefined) report(name, `have ${leg} ${id}, which isn't there`);
    else if (!section.ends.includes(points.joint)) {
      report(name, `have ${leg} ${id}, which doesn't meet joint ${points.joint}`);
    }
  }
  if (new Set(legs.map(([, id]) => id)).size < legs.length) {
    report(name, 'use the same section for more than one of toe, normal and reverse');
  }
  if (!legs.some(([, id]) => id === points.section)) {
    report(name, `are in section ${points.section}, which isn't their toe, normal or reverse leg`);
  }
  const areas = new Set(legs.flatMap(([, id]) => index.sections.get(id)?.area ?? []));
  if (areas.size > 1) {
    report(
      name,
      `join sections in areas ${[...areas].join(' and ')}, but a boundary must be on plain line`,
    );
  }
}

function checkCrossings(index: Index, report: Report): void {
  const crossingOf = new Map<SectionId, Crossing>();
  for (const crossing of index.spec.crossings) {
    const name = `crossing ${crossing.id}`;
    const [a, b] = crossing.sections;
    if (a === b) report(name, `crosses section ${a} with itself`);
    for (const id of new Set(crossing.sections)) {
      if (!index.sections.has(id)) report(name, `crosses section ${id}, which isn't there`);
      const other = crossingOf.get(id);
      if (other === undefined) crossingOf.set(id, crossing);
      else report(name, `crosses section ${id}, which crossing ${other.id} already crosses`);
      if (index.sections.get(id)?.axleCounter === true) {
        report(
          `section ${id}`,
          `has an axle counter, but crossing ${crossing.id} crosses it, and a crossing's sections share one track circuit`,
        );
      }
    }
  }
}

function checkSignals(index: Index, report: Report): void {
  const standing = new Map<string, Signal>();
  for (const signal of index.spec.signals) {
    const name = `signal ${signal.id}`;
    const section = index.sections.get(signal.section);
    if (section === undefined) {
      report(name, `stands in section ${signal.section}, which isn't there`);
      continue;
    }
    if (!section.ends.includes(signal.end)) {
      report(name, `stands at joint ${signal.end}, which isn't an end of section ${section.id}`);
      continue;
    }
    const place = `${signal.section} ${signal.end}`;
    const other = standing.get(place);
    if (other === undefined) standing.set(place, signal);
    else {
      report(
        name,
        `stands at the ${signal.end} end of section ${signal.section}, facing the same way as signal ${other.id}`,
      );
    }
  }
}

/**
 * A listed route's references resolve, and its sections stay inside its entrance signal's area.
 * Its exit signal, approach and overlap may be in a neighbour.
 */
function checkRoute(index: Index, route: ListedRoute, report: Report): void {
  const name = routeName(route);
  const exists = (what: string, id: SectionId) => {
    const section = index.sections.get(id);
    if (section === undefined) report(name, `${what} section ${id}, which isn't there`);
    return section;
  };
  for (const [what, signalId] of [
    ['enters at', route.entrance],
    ['exits at', route.exit],
  ] as const) {
    const signal = index.signals.get(signalId);
    if (signal === undefined) report(name, `${what} signal ${signalId}, which isn't there`);
    else exists(`${what} signal ${signalId} in`, signal.section);
  }
  for (const id of route.sections) exists('runs over', id);
  checkRouteArea(index, route, report);
  for (const id of route.overlap?.sections ?? []) exists('has in its overlap', id);
  for (const id of route.approach?.sections ?? []) exists('has in its approach', id);
  const positions = [...Object.keys(route.points), ...Object.keys(route.overlap?.points ?? {})];
  for (const id of positions) {
    if (!index.points.has(id)) report(name, `sets points ${id}, which aren't there`);
  }
}

/** A listed route's sections are all in its entrance signal's area. */
function checkRouteArea(index: Index, route: ListedRoute, report: Report): void {
  const entrance = index.signals.get(route.entrance);
  const area = entrance === undefined ? undefined : areaOfSignal(index.spec, entrance);
  if (area === undefined) return;
  for (const id of route.sections) {
    const section = index.sections.get(id);
    if (section !== undefined && section.area !== area) {
      report(
        routeName(route),
        `runs over section ${id} in area ${section.area}, outside its entrance signal ${route.entrance}'s area ${area}`,
      );
    }
  }
}

/**
 * Each single-line stretch is a run of track: its sections are there, each follows on from the
 * one before as a train could run, none comes twice, and no two stretches share a section.
 */
function checkSingleLines(index: Index, report: Report): void {
  const claimed = new Map<SectionId, string>();
  for (const line of index.spec.singleLines ?? []) {
    const name = `single line ${line.id}`;
    for (const id of line.sections) {
      const other = claimed.get(id);
      if (!index.sections.has(id)) report(name, `has section ${id}, which isn't there`);
      else if (other === line.id) report(name, `has section ${id} twice`);
      else if (other !== undefined) {
        report(name, `has section ${id}, which single line ${other} has too`);
      } else claimed.set(id, line.id);
    }
    checkRun(index, line, name, report);
  }
}

/** Each section of a stretch follows on from the one before, through the far end of it. */
function checkRun(index: Index, line: SingleLine, name: string, report: Report): void {
  let entered: JointId | undefined;
  for (const [i, id] of line.sections.slice(0, -1).entries()) {
    const next = line.sections[i + 1];
    const section = index.sections.get(id);
    if (next === undefined || section === undefined || !index.sections.has(next)) return;
    const joint = section.ends.find(
      (end) => end !== entered && sectionsBeyond(index.spec, id, end).includes(next),
    );
    if (joint === undefined) {
      report(name, `has section ${next} after section ${id}, which it doesn't follow on from`);
      return;
    }
    entered = joint;
  }
}

/**
 * Every section is reachable from every other one, so a layout is one railway. A crossing joins its
 * two sections here, though no train runs from one to the other: Little Railway's two loops share
 * nothing but their diamond, and one interlocking keeps their trains apart at it.
 */
function checkConnected(index: Index, report: Report): void {
  const byJoint = new Map<JointId, Section[]>();
  for (const section of index.spec.sections) {
    for (const end of section.ends) byJoint.set(end, [...(byJoint.get(end) ?? []), section]);
  }
  const [first] = index.spec.sections;
  if (first === undefined) return;
  const byId = new Map(index.spec.sections.map((s) => [s.id, s]));
  const across = new Map<SectionId, Section[]>();
  for (const { sections } of index.spec.crossings) {
    for (const [from, to] of [sections, [sections[1], sections[0]]] as const) {
      const other = byId.get(to);
      if (other !== undefined) across.set(from, [...(across.get(from) ?? []), other]);
    }
  }
  const reached = new Set<SectionId>([first.id]);
  const queue: Section[] = [first];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const neighbours = [
      ...next.ends.flatMap((end) => byJoint.get(end) ?? []),
      ...(across.get(next.id) ?? []),
    ];
    for (const neighbour of neighbours) {
      if (!reached.has(neighbour.id)) {
        reached.add(neighbour.id);
        queue.push(neighbour);
      }
    }
  }
  for (const section of index.spec.sections) {
    if (!reached.has(section.id)) {
      report(`section ${section.id}`, `can't be reached from section ${first.id}`);
    }
  }
}
