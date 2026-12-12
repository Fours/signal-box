// The signalling panel: the whole network drawn from its layout's grid, lit by a view (decision
// 0007). Sections show what their area's interlocking believes, points lie where the plant has
// them, signals show their lamps, and trains are boxes with their headcode and a line to the end
// of authority their cab displays. It keeps no state but what's hovered, so a live view and one
// from the timeline draw the same way.
import { useState } from 'react';
import type { AreaId, Layout, PanelView, SignalView, TrainView } from 'signal-box';
import { endAt, headAt, pathFrom, signalAt, towards, type Point } from './geometry.ts';
import {
  pointsWords,
  sectionLight,
  sectionWords,
  signalWords,
  standing,
  trainWords,
} from './words.ts';

export interface PanelProps {
  readonly layout: Layout;
  readonly view: PanelView;
}

/** Room above the track for the areas' names, in grid units. */
const TOP = 3.3;
const MARGIN = 1.5;
/** A train's box, in grid units. */
const BOX = { width: 2.2, height: 0.8 } as const;

/** The drawing's bounds, with room for the areas' names above. */
function bounds(layout: Layout) {
  const points: Point[] = [
    ...layout.joints.map((j) => j.at),
    ...layout.sections.flatMap((s) => s.path),
  ];
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const minX = Math.min(...xs) - MARGIN;
  const minY = Math.min(...ys) - TOP;
  const width = Math.max(...xs) + MARGIN - minX;
  const height = Math.max(...ys) + MARGIN - minY;
  return { minX, minY, width, height, top: Math.min(...ys) };
}

/** Where to name each area: above the middle of its track. */
function areaLabels(layout: Layout, top: number) {
  return layout.areas.map((area) => {
    const xs = layout.sections
      .filter((s) => s.area === area.id)
      .flatMap((s) => s.path.map((p) => p[0]));
    const x = xs.length === 0 ? 0 : (Math.min(...xs) + Math.max(...xs)) / 2;
    return { area, at: [x, top - 2.5] as Point };
  });
}

const dropped = (signal: SignalView | undefined): boolean =>
  signal?.aspect === 'proceed' && signal.lamp === 'danger';

export function Panel({ layout, view }: PanelProps) {
  const [hovered, setHovered] = useState<string | null>(null);
  const box = bounds(layout);
  const sectionArea = new Map(layout.sections.map((s) => [s.id, s.area]));
  const hover = (words: string) => ({
    onMouseEnter: () => {
      setHovered(words);
    },
    onMouseLeave: () => {
      setHovered((now) => (now === words ? null : now));
    },
  });
  const dark = (area: AreaId | undefined) => view.areas[area ?? '']?.node === null;

  return (
    <figure className="panel">
      <svg
        viewBox={`${String(box.minX)} ${String(box.minY)} ${String(box.width)} ${String(box.height)}`}
        role="img"
        aria-label={`Signalling panel: ${layout.name}`}
      >
        {areaLabels(layout, box.top).map(({ area, at }) => {
          const node = view.areas[area.id]?.node ?? null;
          return (
            <g
              key={area.id}
              className={`area-label${node === null ? ' dark' : ''}`}
              data-area-label={area.id}
            >
              <text x={at[0]} y={at[1]} className="area-name">
                {area.name}
              </text>
              <text x={at[0]} y={at[1] + 0.65} className="area-node">
                {node ?? 'no interlocking running'}
              </text>
            </g>
          );
        })}

        {layout.sections.map((section) => {
          const s = view.sections[section.id];
          if (s === undefined) return null;
          const light = sectionLight(s);
          const words = sectionWords(layout, view, section.id);
          return (
            <polyline
              key={section.id}
              data-section={section.id}
              data-light={light}
              data-failed={s.failed ? '' : undefined}
              className={`section ${light}${s.failed ? ' failed' : ''}${dark(section.area) ? ' dark' : ''}`}
              points={section.path.map((p) => p.join(',')).join(' ')}
              {...hover(words)}
            >
              <title>{words}</title>
            </polyline>
          );
        })}

        {layout.points.map((points) => {
          const p = view.points[points.id];
          const joint = layout.joints.find((j) => j.id === points.joint);
          if (p === undefined || joint === undefined) return null;
          const locked = p.lockedBy.length > 0;
          const words = pointsWords(view, points.id);
          const leg = (which: 'normal' | 'reverse') => {
            const section = layout.sections.find((s) => s.id === points[which]);
            const next = section === undefined ? undefined : pathFrom(section, joint.id)[1];
            if (next === undefined) return null;
            const [x2, y2] = towards(joint.at, next, 0.9);
            const state = p.lying === 'moving' ? 'moving' : p.lying === which ? 'lit' : 'off';
            return (
              <line
                key={which}
                className={`leg ${state}`}
                data-leg={which}
                x1={joint.at[0]}
                y1={joint.at[1]}
                x2={x2}
                y2={y2}
              />
            );
          };
          return (
            <g
              key={points.id}
              data-points={points.id}
              data-lying={p.lying}
              data-locked={locked ? '' : undefined}
              className={`points${dark(sectionArea.get(points.section)) ? ' dark' : ''}`}
              {...hover(words)}
            >
              <title>{words}</title>
              {leg('normal')}
              {leg('reverse')}
              {locked ? (
                <rect
                  className="lock"
                  x={joint.at[0] - 0.18}
                  y={joint.at[1] - 0.18}
                  width={0.36}
                  height={0.36}
                />
              ) : null}
            </g>
          );
        })}

        {layout.signals.map((signal) => {
          const s = view.signals[signal.id];
          const [x, y] = signalAt(layout, signal, 0.5);
          const [lx, ly] = signalAt(layout, signal, 1.15);
          const words = signalWords(layout, view, signal.id);
          const isDropped = dropped(s);
          return (
            <g
              key={signal.id}
              data-signal={signal.id}
              data-lamp={s?.lamp ?? 'danger'}
              data-dropped={isDropped ? '' : undefined}
              className={`signal${dark(layout.signalAreas[signal.id]) ? ' dark' : ''}`}
              {...hover(words)}
            >
              <title>{words}</title>
              {isDropped ? <circle className="ring" cx={x} cy={y} r={0.42} /> : null}
              <circle className={`lamp ${s?.lamp ?? 'danger'}`} cx={x} cy={y} r={0.24} />
              <text className="signal-label" x={lx} y={ly + 0.18}>
                {signal.label}
              </text>
            </g>
          );
        })}

        {view.trains.map((train) => (
          <Train key={train.id} layout={layout} train={train} hover={hover} />
        ))}
      </svg>
      <figcaption className="hover" aria-live="polite">
        {hovered ?? 'Hover over anything on the panel to read what it shows.'}
      </figcaption>
    </figure>
  );
}

interface TrainProps {
  readonly layout: Layout;
  readonly train: TrainView;
  readonly hover: (words: string) => { onMouseEnter: () => void; onMouseLeave: () => void };
}

function Train({ layout, train, hover }: TrainProps) {
  const head = headAt(
    layout,
    { section: train.sections.at(-1) ?? '', direction: train.direction },
    train.offset,
  );
  if (head === null) return null;
  const end = train.authority === null ? null : endAt(layout, train.authority.end);
  const words = trainWords(layout, train);
  const [x, y] = head;
  return (
    <g
      data-train={train.id}
      data-headcode={train.headcode}
      data-radio-cut={train.radioCut ? '' : undefined}
      data-standing={standing(train) ? '' : undefined}
      className={`train${standing(train) ? ' standing' : ''}`}
      {...hover(words)}
    >
      <title>{words}</title>
      {end === null ? null : (
        <g className="authority" data-authority={train.id}>
          <line x1={x} y1={y} x2={end[0]} y2={end[1]} />
          <line className="end" x1={end[0]} y1={end[1] - 0.4} x2={end[0]} y2={end[1] + 0.4} />
        </g>
      )}
      <rect
        className="box"
        x={x - BOX.width / 2}
        y={y - BOX.height / 2}
        width={BOX.width}
        height={BOX.height}
        rx={0.12}
      />
      <text className="headcode" x={x} y={y + 0.2}>
        {train.headcode}
      </text>
      {train.radioCut ? (
        <g className="aerial" data-aerial-cut="">
          <line x1={x + BOX.width / 2 - 0.3} y1={y - 0.4} x2={x + BOX.width / 2 - 0.3} y2={y - 1} />
          <circle cx={x + BOX.width / 2 - 0.3} cy={y - 1.05} r={0.08} />
          <line
            className="strike"
            x1={x + BOX.width / 2 - 0.6}
            y1={y - 0.55}
            x2={x + BOX.width / 2}
            y2={y - 1}
          />
        </g>
      ) : null}
    </g>
  );
}
