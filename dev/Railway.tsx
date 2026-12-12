// The layout drawn in SVG: sections coloured by the plant's truth and the area's locks, points
// with the leg they lie in, signals as their lamps, and trains labelled by headcode, with the end
// of the authority each computer holds where the view knows it.
import type { MouseEvent } from 'react';
import type {
  AreaId,
  AreaStatus,
  AuthorityEnd,
  JointId,
  Layout,
  PlantState,
  SignalId,
  TrainId,
} from 'signal-box';
import { endAt, headAt, pathFrom, signalAt, towards, viewBox } from '../site/src/panel/geometry.ts';

export interface RailwayProps {
  readonly layout: Layout;
  readonly plant: PlantState;
  readonly statuses: Readonly<Record<AreaId, AreaStatus>>;
  /** The entrance signal picked, waiting for an exit. */
  readonly entrance: SignalId | null;
  readonly onSignal: (signal: SignalId) => void;
  readonly onCancel: (signal: SignalId) => void;
  readonly onEnd: (joint: JointId) => void;
  /** Each train's end of authority, as its computer holds it, or null for none. Default none. */
  readonly ends?: Readonly<Record<TrainId, AuthorityEnd | null>>;
}

export function Railway(props: RailwayProps) {
  const { layout, plant, statuses, entrance } = props;
  const fromEntrance = layout.routeTable.filter((r) => r.entrance === entrance);
  const exits = new Set(fromEntrance.flatMap((r) => (r.exit === null ? [] : [r.exit])));
  const ends = fromEntrance.filter((r) => r.exit === null).map((r) => r.end);

  return (
    <svg className="railway" viewBox={viewBox(layout)} role="img" aria-label={layout.name}>
      {layout.sections.map((section) => (
        <polyline
          key={section.id}
          data-section={section.id}
          className={`section ${sectionClass(section.id, section.area, plant, statuses)}`}
          points={section.path.map((p) => p.join(',')).join(' ')}
        >
          <title>{section.id}</title>
        </polyline>
      ))}
      {layout.points.map((points) => {
        const joint = layout.joints.find((j) => j.id === points.joint);
        const lying = plant.points[points.id]?.lying ?? 'moving';
        const legs = lying === 'moving' ? [points.normal, points.reverse] : [points[lying]];
        if (joint === undefined) return null;
        return (
          <g key={points.id} data-points={points.id} className={`points ${lying}`}>
            {legs.map((leg) => {
              const section = layout.sections.find((s) => s.id === leg);
              const next = section === undefined ? undefined : pathFrom(section, joint.id)[1];
              if (next === undefined) return null;
              const [x2, y2] = towards(joint.at, next, 0.7);
              return <line key={leg} x1={joint.at[0]} y1={joint.at[1]} x2={x2} y2={y2} />;
            })}
            <text x={joint.at[0]} y={joint.at[1] - 0.3}>
              {points.id}
            </text>
          </g>
        );
      })}
      {ends.map((joint) => {
        const at = layout.joints.find((j) => j.id === joint)?.at;
        if (at === undefined) return null;
        return (
          <rect
            key={joint}
            data-end={joint}
            className="end"
            x={at[0] - 0.2}
            y={at[1] - 0.2}
            width={0.4}
            height={0.4}
            onClick={() => {
              props.onEnd(joint);
            }}
          >
            <title>{`End of the track at ${joint}`}</title>
          </rect>
        );
      })}
      {layout.signals.map((signal) => {
        const [x, y] = signalAt(layout, signal);
        const lamp = plant.signals[signal.id]?.lamp ?? 'danger';
        const role = signal.id === entrance ? 'entrance' : exits.has(signal.id) ? 'exit' : '';
        return (
          <g
            key={signal.id}
            data-signal={signal.id}
            className={`signal ${lamp} ${role}`}
            onClick={() => {
              props.onSignal(signal.id);
            }}
            onContextMenu={(e: MouseEvent) => {
              e.preventDefault();
              props.onCancel(signal.id);
            }}
          >
            <circle cx={x} cy={y} r={0.22} />
            <text x={x + 0.3} y={y + 0.12}>
              {signal.label}
            </text>
            <title>{`${signal.id}: ${lamp}`}</title>
          </g>
        );
      })}
      {Object.values(plant.trains).map((train) => {
        const head = headAt(layout, train.steps.at(-1), train.offset);
        const end = props.ends?.[train.id];
        const eoa = end === undefined || end === null ? null : endAt(layout, end);
        return (
          <g key={train.id} data-train={train.id} className="train">
            {eoa === null ? null : (
              <g className="eoa" data-eoa={train.id}>
                {head === null ? null : <line x1={head[0]} y1={head[1]} x2={eoa[0]} y2={eoa[1]} />}
                <rect x={eoa[0] - 0.12} y={eoa[1] - 0.35} width={0.24} height={0.7} />
                <title>{`${train.headcode}'s end of authority`}</title>
              </g>
            )}
            {head === null ? null : (
              <>
                <circle cx={head[0]} cy={head[1]} r={0.18} />
                <text x={head[0] - 0.4} y={head[1] - 0.35}>
                  {train.headcode}
                </text>
              </>
            )}
            <title>{`${train.headcode} (${train.id}): ${train.speed.toFixed(1)} m/s`}</title>
          </g>
        );
      })}
    </svg>
  );
}

/** Occupied on the plant first, then the strongest lock the area holds on it, then unknown. */
function sectionClass(
  section: string,
  area: AreaId,
  plant: PlantState,
  statuses: Readonly<Record<AreaId, AreaStatus>>,
): string {
  if (plant.sections[section]?.occupied === true) return 'occupied';
  const status = statuses[area];
  const belief = status?.sections[section];
  if (status === undefined || belief === undefined) return 'unknown';
  const phases = belief.lockedBy.map((route) => status.routes[route]?.phase);
  if (phases.includes('cleared')) return 'cleared';
  if (phases.includes('approachLocked')) return 'approach-locked';
  if (phases.length > 0) return 'locked';
  return belief.occupied === 'unknown' ? 'unknown' : 'free';
}
