// The signalling panel: the whole network drawn from its layout's grid, lit by a view (decision
// 0007). Sections show what their area's interlocking believes, points lie where the plant has
// them, signals show their lamps, and trains are boxes with their headcode and a line to the end
// of authority their cab displays. It keeps no state but what's hovered or focused, so a live view
// and one from the timeline draw the same way. Given route picking, its signals are buttons, in the
// panel's order from left to right, for the mouse and the keyboard alike. Given faults, a click on a
// section fails or repairs its track circuit or makes a lie or an obstruction on it, one on points
// sticks or bypasses their detection, and one on a train, or Enter on it, cuts or restores its
// radio. A section its area suspects is drawn as suspect, and a lie that hides something, with
// the train it hides, in the warning style (milestone 5). Given Backstage, a click on an area's
// name, or on a train, selects its entity there, and what Backstage has selected is marked. Given
// the close-up, a click on an area's name brings that area into view in it, in any view, live or
// past, the area in view is marked, and a train's popover follows it (milestone 6). Any incident the plant recorded, which should never
// happen, is marked where it happened, and so is what a replayed run's violation is about.
import { useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import type {
  AreaId,
  Incident,
  JointId,
  Layout,
  PanelFault,
  PanelFaultKind,
  PanelView,
  PointsId,
  Section,
  SectionId,
  SignalId,
  SignalView,
  TrainId,
  TrainView,
  ViolationAbout,
} from 'signal-box';
import {
  along,
  authorityPath,
  headAt,
  overbridges,
  pathFrom,
  signalAt,
  towards,
  type Point,
} from './geometry.ts';
import {
  ChooseRoute,
  ConfirmCancel,
  PointsFaults,
  RadioFault,
  SectionFaults,
} from './Popovers.tsx';
import { routeHint, type RoutePicking } from './routes.ts';
import { incidentText } from './text.ts';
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
  /** Route picking, for working the panel. Without it, the panel only draws. */
  readonly picking?: RoutePicking;
  /** The faults a visitor can start and clear. Without them, sections and trains only draw. */
  readonly faults?: PanelFaults;
  /** Backstage, when it's open: what a click selects there, and what it has selected. */
  readonly inspect?: PanelInspect;
  /** The 3D close-up, when there is one: what it has in view, and what the panel asks of it. */
  readonly closeUp?: PanelCloseUp;
  /** What a replayed run's violation is about, drawn as broken (milestone 4, T7). Default none. */
  readonly violation?: ViolationAbout;
}

export interface PanelInspect {
  readonly onArea: (area: AreaId) => void;
  readonly onTrain: (train: TrainId) => void;
  /** The entity selected in Backstage, an area or a train, to mark on the panel, or null. */
  readonly selected: { readonly kind: string; readonly id: string } | null;
}

export interface PanelCloseUp {
  /** The area in view. */
  readonly area: AreaId | null;
  readonly onArea: (area: AreaId) => void;
  /** The train the camera follows, if it follows one. */
  readonly following: TrainId | null;
  readonly onFollow: (train: TrainId | null) => void;
  /** The train picked out, here or in the close-up. */
  readonly selected: TrainId | null;
  readonly onTrain: (train: TrainId) => void;
}

export interface PanelFaults {
  readonly onTrackCircuit: (section: SectionId, failed: boolean) => void;
  readonly onRadio: (train: TrainId, cut: boolean) => void;
  /** Begins or ends a lie, a lost count or an obstruction (milestone 5). */
  readonly onFault: (fault: PanelFault, on: boolean) => void;
}

/**
 * The section or train whose fault popover is open, and where it opened: it stays there, so it
 * doesn't run off with a moving train.
 */
type Faulting = (
  | { readonly kind: 'section'; readonly id: SectionId }
  | { readonly kind: 'points'; readonly id: PointsId }
  | { readonly kind: 'train'; readonly id: TrainId }
) & { readonly at: Point | null };

/** What hovering or focusing an element does: says its words below the drawing. */
type Hover = (
  key: string,
  words: string,
) => {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
};

/** Enter or Space on a focused button of the drawing does what a click does. */
const pressed = (act: () => void) => (e: KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  act();
};

/** Room above the track for the areas' names, in grid units. */
const TOP = 3.3;
const MARGIN = 1.5;
/** Half the gap in a line where another passes over it on a bridge, in grid units. */
const GAP = 0.45;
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

export function Panel(props: PanelProps) {
  const { layout, view, picking, faults, inspect, closeUp, violation } = props;
  // What's hovered or focused is kept by its key, and its words read from this render's, so they
  // follow the view as it changes underneath.
  const [hovered, setHovered] = useState<string | null>(null);
  const [faulting, setFaulting] = useState<Faulting | null>(null);
  const said = new Map<string, string>();
  const svg = useRef<SVGSVGElement>(null);
  const box = bounds(layout);
  const bridges = overbridges(layout);
  // The line of a section carried over another goes on top, so the gap is in the one below.
  const over = new Set(bridges.map((b) => b.over));
  const inOrder = [
    ...layout.sections.filter((s) => !over.has(s.id)),
    ...layout.sections.filter((s) => over.has(s.id)),
  ];
  const sectionArea = new Map(layout.sections.map((s) => [s.id, s.area]));
  const broken = {
    sections: new Set(violation?.sections ?? []),
    points: new Set(violation?.points ?? []),
    signals: new Set(violation?.signals ?? []),
    trains: new Set(violation?.trains ?? []),
    areas: new Set(violation?.areas ?? []),
  };
  /** The class and data attribute that mark what the violation is about. */
  const marked = (kind: keyof typeof broken, id: string) =>
    broken[kind].has(id)
      ? { className: ' violation', data: { 'data-violation': '' } }
      : { className: '', data: {} };
  const show = (key: string) => () => {
    setHovered(key);
  };
  const forget = (key: string) => () => {
    setHovered((now) => (now === key ? null : now));
  };
  const hover: Hover = (key, words) => {
    said.set(key, words);
    return {
      onMouseEnter: show(key),
      onMouseLeave: forget(key),
      onFocus: show(key),
      onBlur: forget(key),
    };
  };
  const dark = (area: AreaId | undefined) => view.areas[area ?? '']?.node === null;
  const selected = (kind: string, id: string) =>
    (inspect?.selected?.kind === kind && inspect.selected.id === id) ||
    (kind === 'train' && closeUp?.selected === id);
  const label = (id: SignalId | null) =>
    id === null ? '' : (layout.signals.find((s) => s.id === id)?.label ?? id);

  /** Gives the focus back to a signal, once a popover over it closes. */
  const focusSignal = (id: SignalId | null) => {
    if (id === null) return;
    svg.current?.querySelector<SVGGElement>(`[data-signal="${id}"]`)?.focus();
  };
  /** Drops what's being picked, and gives the focus back to the signal it started from. */
  const drop = () => {
    const back = picking?.cancelling?.signal ?? picking?.entrance ?? null;
    picking?.drop();
    focusSignal(back);
  };
  /** Opens a fault's popover, dropping any route being picked. */
  const openFault = (open: Faulting) => {
    picking?.drop();
    setFaulting(open);
  };
  /** Closes the fault's popover, and gives the focus back to a train it was opened from. */
  const dropFault = () => {
    const back = faulting;
    setFaulting(null);
    if (back?.kind === 'train') {
      svg.current?.querySelector<SVGGElement>(`[data-train="${back.id}"]`)?.focus();
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    drop();
    if (faulting !== null) dropFault();
  };
  // A click anywhere on the drawing but a signal or an end of the track drops the entrance, and
  // one anywhere but a section or a train drops a fault's popover.
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element;
    if (target.closest('[data-signal], [data-end]') === null) picking?.drop();
    if (target.closest('[data-section-hit], [data-points], [data-train]') === null) {
      setFaulting(null);
    }
  };

  /** Where to open a popover: at a point of the drawing, as a share of it. */
  const place = ([x, y]: Point) => ({
    left: `${String(((x - box.minX) / box.width) * 100)}%`,
    top: `${String(((y - box.minY) / box.height) * 100)}%`,
  });
  /** Where to open a popover at a signal. */
  const at = (id: SignalId | null) => {
    const signal = layout.signals.find((s) => s.id === id);
    return signal === undefined ? {} : place(signalAt(layout, signal, 0.5));
  };
  const heads = new Map(view.trains.map((t) => [t.id, trainHead(layout, t)]));
  // Left to right, then top to bottom: the order the keyboard goes through them.
  const signals = [...layout.signals].sort((a, b) => {
    const [ax, ay] = signalAt(layout, a, 0.5);
    const [bx, by] = signalAt(layout, b, 0.5);
    return ax - bx || ay - by;
  });

  return (
    <figure className="panel" onKeyDown={onKeyDown}>
      {picking === undefined ? null : (
        <p className="pick-hint">{routeHint(picking.entrance, true)}</p>
      )}
      {/* As tall as the page leaves room for, at most: the popovers over it are placed by shares of
          its width and height, so it's the drawing's box that's held, not the picture in it. */}
      <div className="drawing" style={{ '--aspect': box.width / box.height } as CSSProperties}>
        <svg
          ref={svg}
          viewBox={`${String(box.minX)} ${String(box.minY)} ${String(box.width)} ${String(box.height)}`}
          // A picture to read, or a group of what there is to press, the signals or the areas'
          // names: an image's children are hidden from assistive technology, its buttons included.
          role={picking === undefined && closeUp === undefined ? 'img' : 'group'}
          aria-label={`Signalling panel: ${layout.name}`}
          onClick={onClick}
        >
          {areaLabels(layout, box.top).map(({ area, at }) => {
            const node = view.areas[area.id]?.node ?? null;
            // On a real cluster, its node may have gone and not been given up for dead yet.
            const unreachable = view.nodes.some((n) => n.name === node && n.unreachable === true);
            const words = `${area.name}: ${node === null ? 'no interlocking running' : `its interlocking runs on ${node}${unreachable ? ', which is unreachable' : ''}`}.`;
            const inView = closeUp?.area === area.id;
            const pressable = inspect !== undefined || closeUp !== undefined;
            const select = () => {
              closeUp?.onArea(area.id);
              inspect?.onArea(area.id);
            };
            const does = [
              ...(closeUp === undefined ? [] : ['see it up close']),
              ...(inspect === undefined ? [] : ['select it in Backstage']),
            ].join(' and ');
            const button = !pressable
              ? {}
              : {
                  tabIndex: 0,
                  role: 'button',
                  'aria-label': `${words} Click to ${does}.`,
                  ...(closeUp === undefined ? {} : { 'aria-pressed': inView }),
                  onClick: select,
                  onKeyDown: pressed(select),
                };
            return (
              <g
                key={area.id}
                className={`area-label${node === null ? ' dark' : ''}${unreachable ? ' unreachable' : ''}${selected('area', area.id) ? ' selected' : ''}${inView ? ' in-view' : ''}${marked('areas', area.id).className}`}
                data-area-label={area.id}
                data-in-view={inView ? '' : undefined}
                {...marked('areas', area.id).data}
                data-selected={selected('area', area.id) ? '' : undefined}
                {...button}
              >
                {!pressable ? null : (
                  // The names' text takes no clicks, so the label has a box of its own to hit.
                  <rect
                    className="area-hit"
                    x={at[0] - 3}
                    y={at[1] - 0.75}
                    width={6}
                    height={1.6}
                    rx={0.15}
                  />
                )}
                {inView ? (
                  // On the panel's top margin, over the area the close-up shows.
                  <path
                    className="in-view-mark"
                    d={`M ${String(at[0] - 0.45)} ${String(box.minY + 0.05)} h 0.9 l -0.45 0.4 z`}
                  />
                ) : null}
                <text x={at[0]} y={at[1]} className="area-name">
                  {area.name}
                </text>
                <text x={at[0]} y={at[1] + 0.65} className="area-node">
                  {node === null
                    ? 'no interlocking running'
                    : `${node}${unreachable ? ', unreachable' : ''}`}
                </text>
              </g>
            );
          })}

          {inOrder.map((section) => {
            const s = view.sections[section.id];
            if (s === undefined) return null;
            const light = sectionLight(s);
            const words = sectionWords(layout, view, section.id);
            const line = (
              <polyline
                key={section.id}
                data-section={section.id}
                data-light={light}
                data-failed={s.failed ? '' : undefined}
                data-suspect={s.suspect}
                data-hidden={s.hidden === true ? '' : undefined}
                data-lies={s.faults?.join(' ')}
                className={`section ${light}${s.failed ? ' failed' : ''}${s.suspect === undefined ? '' : ' suspect'}${s.hidden === true ? ' hidden' : ''}${dark(section.area) ? ' dark' : ''}${marked('sections', section.id).className}`}
                {...marked('sections', section.id).data}
                points={section.path.map((p) => p.join(',')).join(' ')}
                {...hover(`section ${section.id}`, words)}
              >
                <title>{words}</title>
              </polyline>
            );
            const spans = bridges.filter((b) => b.over === section.id);
            if (spans.length === 0) return line;
            return (
              <g key={section.id}>
                {spans.map(({ under, at, way }) => (
                  <line
                    key={under}
                    className="under-bridge"
                    data-under-bridge={under}
                    x1={at[0] - way[0] * GAP}
                    y1={at[1] - way[1] * GAP}
                    x2={at[0] + way[0] * GAP}
                    y2={at[1] + way[1] * GAP}
                  />
                ))}
                {line}
              </g>
            );
          })}

          {layout.sections.map((section) => (
            <SectionMarks key={section.id} section={section} view={view} />
          ))}

          {faults === undefined
            ? null
            : layout.sections.map((section) => {
                const s = view.sections[section.id];
                if (s === undefined) return null;
                const words = `${sectionWords(layout, view, section.id)} Click for its faults: its track circuit failed or lying, or something on the line.`;
                return (
                  // Wider than the track, under the points and signals, so it's easy to hit.
                  <polyline
                    key={section.id}
                    data-section-hit={section.id}
                    className="section-hit"
                    points={section.path.map((p) => p.join(',')).join(' ')}
                    onClick={() => {
                      const path = section.path;
                      openFault({
                        kind: 'section',
                        id: section.id,
                        at: path[Math.floor((path.length - 1) / 2)] ?? null,
                      });
                    }}
                    {...hover(`section ${section.id}`, words)}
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
            const words = [
              pointsWords(view, points.id),
              ...(faults === undefined ? [] : ['Click to stick or bypass their detection.']),
            ].join(' ');
            const open =
              faults === undefined
                ? {}
                : {
                    onClick: () => {
                      openFault({ kind: 'points', id: points.id, at: joint.at });
                    },
                  };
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
                data-out-of-correspondence={p.outOfCorrespondence === true ? '' : undefined}
                data-detection={p.fault?.kind}
                data-hidden={p.hidden === true ? '' : undefined}
                className={`points${p.outOfCorrespondence === true ? ' adrift' : ''}${p.hidden === true ? ' hidden' : ''}${dark(sectionArea.get(points.section)) ? ' dark' : ''}${marked('points', points.id).className}`}
                {...marked('points', points.id).data}
                {...hover(`points ${points.id}`, words)}
                {...open}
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
                {p.fault === undefined ? null : (
                  <circle
                    className={`detection ${p.fault.kind}`}
                    cx={joint.at[0]}
                    cy={joint.at[1]}
                    r={0.3}
                  />
                )}
                {/* On top, so the points are easy to hover. */}
                <circle className="hit" cx={joint.at[0]} cy={joint.at[1]} r={0.45} />
              </g>
            );
          })}

          {picking?.ends.map((joint) => (
            <End
              key={joint}
              layout={layout}
              joint={joint}
              entrance={label(picking.entrance)}
              onEnd={picking.onEnd}
              hovering={hover(`end ${joint}`, endWords(joint, label(picking.entrance)))}
            />
          ))}

          {signals.map((signal) => {
            const s = view.signals[signal.id];
            const [x, y] = signalAt(layout, signal, 0.5);
            const [lx, ly] = signalAt(layout, signal, 1.15);
            const isDropped = dropped(s);
            const entrance = picking?.entrance === signal.id;
            const candidate = picking?.exits.has(signal.id) === true;
            const words = [
              signalWords(layout, view, signal.id),
              ...(entrance ? ['Picked as the entrance: pick an exit, or press Escape.'] : []),
              ...(candidate
                ? [`Click to set a route from ${label(picking.entrance)} to here.`]
                : []),
            ].join(' ');
            const pick =
              picking === undefined
                ? {}
                : {
                    tabIndex: 0,
                    role: 'button',
                    'aria-label': words,
                    onClick: () => {
                      setFaulting(null);
                      picking.onSignal(signal.id);
                    },
                    onKeyDown: pressed(() => {
                      setFaulting(null);
                      picking.onSignal(signal.id);
                    }),
                  };
            return (
              <g
                key={signal.id}
                data-signal={signal.id}
                data-lamp={s?.lamp ?? 'danger'}
                data-dropped={isDropped ? '' : undefined}
                data-entrance={entrance ? '' : undefined}
                data-candidate={candidate ? '' : undefined}
                className={`signal${dark(layout.signalAreas[signal.id]) ? ' dark' : ''}${entrance ? ' entrance' : ''}${candidate ? ' candidate' : ''}${marked('signals', signal.id).className}`}
                {...marked('signals', signal.id).data}
                {...hover(`signal ${signal.id}`, words)}
                {...pick}
              >
                {picking === undefined ? null : (
                  // Wider than the lamp, over its label too, so it's easy to hit.
                  <circle className="hit" cx={(x + lx) / 2} cy={(y + ly) / 2} r={0.62} />
                )}
                {entrance || candidate ? <circle className="pick" cx={x} cy={y} r={0.5} /> : null}
                <title>{words}</title>
                {isDropped ? <circle className="ring" cx={x} cy={y} r={0.42} /> : null}
                <circle className={`lamp ${s?.lamp ?? 'danger'}`} cx={x} cy={y} r={0.24} />
                <text className="signal-label" x={lx} y={ly + 0.18}>
                  {signal.label}
                </text>
              </g>
            );
          })}

          {view.trains.map((train) => {
            const words = [
              trainWords(layout, train),
              ...(faults === undefined
                ? []
                : [
                    `Click to ${train.radioCut ? 'restore' : 'cut'} its radio${closeUp === undefined ? '' : ', or follow it up close'}.`,
                  ]),
              ...(inspect === undefined ? [] : ['Click to select its computer in Backstage.']),
            ].join(' ');
            const open = () => {
              if (faults !== undefined) {
                openFault({ kind: 'train', id: train.id, at: heads.get(train.id) ?? null });
              }
              closeUp?.onTrain(train.id);
              inspect?.onTrain(train.id);
            };
            return (
              <Train
                key={train.id}
                head={heads.get(train.id) ?? null}
                layout={layout}
                train={train}
                words={words}
                hovering={hover(`train ${train.id}`, words)}
                selected={selected('train', train.id)}
                followed={closeUp?.following === train.id}
                broken={broken.trains.has(train.id)}
                unseen={train.sections.some((id) => view.sections[id]?.hidden === true)}
                {...(faults === undefined && inspect === undefined ? {} : { onOpen: open })}
              />
            );
          })}

          {view.incidents.map((incident, i) => {
            const point = incidentAt(layout, view, incident);
            if (point === null) return null;
            const words = `Incident: ${incidentText(incident)}. This should never happen.`;
            return (
              <g
                key={`${String(incident.at)} ${String(i)}`}
                className="incident"
                data-incident={incident.kind}
                {...hover(`incident ${String(i)}`, words)}
              >
                <title>{words}</title>
                <circle className="burst" cx={point[0]} cy={point[1]} r={0.75} />
                <text x={point[0]} y={point[1] + 0.3}>
                  !
                </text>
              </g>
            );
          })}
        </svg>
        {picking?.choices == null ? null : (
          <ChooseRoute
            layout={layout}
            routes={picking.choices}
            style={at(picking.entrance)}
            onChoose={(route) => {
              const back = picking.entrance;
              picking.choose(route);
              focusSignal(back);
            }}
            onDrop={drop}
          />
        )}
        {picking?.cancelling == null ? null : (
          <ConfirmCancel
            layout={layout}
            routes={picking.cancelling.routes}
            style={at(picking.cancelling.signal)}
            onConfirm={() => {
              const back = picking.cancelling?.signal ?? null;
              picking.confirmCancel();
              focusSignal(back);
            }}
            onDrop={drop}
          />
        )}
        {faults === undefined || faulting === null ? null : (
          <Fault
            view={view}
            faulting={faulting}
            faults={faults}
            closeUp={closeUp}
            place={place}
            onDrop={dropFault}
          />
        )}
      </div>
      <figcaption className="hover" aria-live="polite">
        {(hovered === null ? undefined : said.get(hovered)) ??
          'Hover over anything on the panel to read what it shows.'}
      </figcaption>
    </figure>
  );
}

interface EndProps {
  readonly layout: Layout;
  readonly joint: JointId;
  /** The entrance's label. */
  readonly entrance: string;
  readonly onEnd: (joint: JointId) => void;
  readonly hovering: ReturnType<Hover>;
}

/** What an end of the track says, as a candidate for a route from `entrance`. */
const endWords = (joint: JointId, entrance: string): string =>
  `The end of the track at ${joint}. Click to set a route from ${entrance} to here.`;

/** An end of the track a route from the entrance runs to: a candidate, like an exit signal. */
function End({ layout, joint, entrance, onEnd, hovering }: EndProps) {
  const at = layout.joints.find((j) => j.id === joint)?.at;
  if (at === undefined) return null;
  const words = endWords(joint, entrance);
  return (
    <rect
      data-end={joint}
      className="end candidate"
      x={at[0] - 0.3}
      y={at[1] - 0.3}
      width={0.6}
      height={0.6}
      tabIndex={0}
      role="button"
      aria-label={words}
      onClick={() => {
        onEnd(joint);
      }}
      onKeyDown={pressed(() => {
        onEnd(joint);
      })}
      {...hovering}
    >
      <title>{words}</title>
    </rect>
  );
}

interface FaultProps {
  readonly view: PanelView;
  readonly faulting: Faulting;
  readonly faults: PanelFaults;
  readonly closeUp: PanelCloseUp | undefined;
  readonly place: (at: Point) => CSSProperties;
  readonly onDrop: () => void;
}

/**
 * The popover for the section, points or train picked: a track circuit to fail or repair, a lie to
 * make or end, something on the line, a radio to cut.
 */
function Fault({ view, faulting, faults, closeUp, place, onDrop }: FaultProps) {
  const style = faulting.at === null ? {} : place(faulting.at);
  if (faulting.kind === 'section') {
    const section = view.sections[faulting.id];
    if (section === undefined) return null;
    return (
      <SectionFaults
        section={faulting.id}
        view={section}
        style={style}
        onFail={(fail) => {
          faults.onTrackCircuit(faulting.id, fail);
          onDrop();
        }}
        onFault={(kind, on) => {
          faults.onFault({ kind, section: faulting.id } as PanelFault, on);
          onDrop();
        }}
        onDrop={onDrop}
      />
    );
  }
  if (faulting.kind === 'points') {
    const points = view.points[faulting.id];
    if (points === undefined) return null;
    return (
      <PointsFaults
        points={faulting.id}
        view={points}
        style={style}
        onFault={(kind: PanelFaultKind, on) => {
          faults.onFault({ kind, points: faulting.id } as PanelFault, on);
          onDrop();
        }}
        onDrop={onDrop}
      />
    );
  }
  const train = view.trains.find((t) => t.id === faulting.id);
  // A train that has left the railway has nothing to cut.
  if (train === undefined) return null;
  return (
    <RadioFault
      headcode={train.headcode}
      cut={train.radioCut}
      style={style}
      onCut={(cut) => {
        faults.onRadio(train.id, cut);
        onDrop();
      }}
      {...(closeUp === undefined
        ? {}
        : {
            following: closeUp.following === train.id,
            onFollow: (follow: boolean) => {
              closeUp.onFollow(follow ? train.id : null);
              onDrop();
            },
          })}
      onDrop={onDrop}
    />
  );
}

/** Where an incident happened on the drawing, or null if it can't be placed. */
function incidentAt(layout: Layout, view: PanelView, incident: Incident): Point | null {
  const sectionAt = (id: SectionId) => {
    const section = layout.sections.find((s) => s.id === id);
    return section === undefined ? null : along(section.path, 0.5);
  };
  const pointsAt = (id: string) => {
    const joint = layout.points.find((p) => p.id === id)?.joint;
    return layout.joints.find((j) => j.id === joint)?.at ?? null;
  };
  switch (incident.kind) {
    case 'collision':
      return sectionAt(incident.sections[0]);
    case 'obstructionStruck':
      return sectionAt(incident.section);
    case 'pointsMovedUnderTrain':
    case 'runThrough':
    case 'derailment':
      return pointsAt(incident.points);
    case 'spad': {
      const signal = layout.signals.find((s) => s.id === incident.signal);
      return signal === undefined ? null : signalAt(layout, signal, 0.5);
    }
    case 'authorityOverrun': {
      const train = view.trains.find((t) => t.id === incident.train);
      return train === undefined ? null : trainHead(layout, train);
    }
  }
}

/** A short mark across the track at `at`, `ahead` giving the track's way there. */
function across(at: Point, ahead: Point, half: number): [Point, Point] {
  const dx = ahead[0] - at[0];
  const dy = ahead[1] - at[1];
  const length = Math.hypot(dx, dy) || 1;
  const [nx, ny] = [-dy / length, dx / length];
  return [
    [at[0] + nx * half, at[1] + ny * half],
    [at[0] - nx * half, at[1] - ny * half],
  ];
}

/**
 * What a section has beside its track (milestone 5): an axle counter's heads at its two ends,
 * marked when it has lost its count, and something on the line, where it lies.
 */
function SectionMarks({ section, view }: { readonly section: Section; readonly view: PanelView }) {
  const s = view.sections[section.id];
  if (s === undefined || (s.axleCounter === undefined && s.obstruction === undefined)) return null;
  const { path } = section;
  const first = path[0];
  const second = path[1];
  const last = path.at(-1);
  const beforeLast = path.at(-2);
  const heads =
    s.axleCounter === undefined ||
    first === undefined ||
    second === undefined ||
    last === undefined ||
    beforeLast === undefined
      ? []
      : [
          across(towards(first, second, 0.35), second, 0.3),
          across(towards(last, beforeLast, 0.35), beforeLast, 0.3),
        ];
  const lying = s.faults?.includes('axleCounterClear') === true;
  const obstruction =
    s.obstruction === undefined ? null : along(path, s.obstruction / section.length);
  return (
    <g data-marks={section.id}>
      {heads.map(([a, b], i) => (
        <line
          key={i}
          className={`counter${s.axleCounter?.disturbed === true ? ' disturbed' : ''}${lying ? ' lying' : ''}`}
          data-axle-counter={
            s.axleCounter?.disturbed === true ? 'disturbed' : String(s.axleCounter?.count ?? 0)
          }
          x1={a[0]}
          y1={a[1]}
          x2={b[0]}
          y2={b[1]}
        />
      ))}
      {obstruction === null ? null : (
        <g className="obstruction" data-obstruction={section.id}>
          <line
            x1={obstruction[0] - 0.25}
            y1={obstruction[1] - 0.25}
            x2={obstruction[0] + 0.25}
            y2={obstruction[1] + 0.25}
          />
          <line
            x1={obstruction[0] - 0.25}
            y1={obstruction[1] + 0.25}
            x2={obstruction[0] + 0.25}
            y2={obstruction[1] - 0.25}
          />
        </g>
      )}
    </g>
  );
}

/** Where a train's head is drawn, or null if it isn't on the layout's track. */
function trainHead(layout: Layout, train: TrainView): Point | null {
  return headAt(
    layout,
    { section: train.sections.at(-1) ?? '', direction: train.direction },
    train.offset,
  );
}

interface TrainProps {
  readonly layout: Layout;
  readonly train: TrainView;
  readonly head: Point | null;
  readonly words: string;
  readonly hovering: ReturnType<Hover>;
  /** Whether Backstage has its computer selected. */
  readonly selected: boolean;
  /** Whether the close-up's camera follows it. */
  readonly followed: boolean;
  /** Whether a replayed run's violation is about it. */
  readonly broken: boolean;
  /** Whether a lie hides it from its area: it's on a section a lie reads clear under it. */
  readonly unseen: boolean;
  /** Opens the train's radio popover, or selects it in Backstage. Without it, the train only draws. */
  readonly onOpen?: () => void;
}

function Train(props: TrainProps) {
  const { layout, train, head, words, hovering, selected, followed, broken, unseen, onOpen } =
    props;
  if (head === null) return null;
  const line =
    train.authority === null
      ? null
      : authorityPath(
          layout,
          { section: train.sections.at(-1) ?? '', direction: train.direction },
          train.offset,
          train.authority.end,
        );
  const end = line?.at(-1);
  const [x, y] = head;
  const open =
    onOpen === undefined
      ? {}
      : {
          tabIndex: 0,
          role: 'button',
          'aria-label': words,
          onClick: onOpen,
          onKeyDown: pressed(onOpen),
        };
  return (
    <g
      data-train={train.id}
      data-headcode={train.headcode}
      data-radio-cut={train.radioCut ? '' : undefined}
      data-standing={standing(train) ? '' : undefined}
      data-moving={train.speed > 0 ? '' : undefined}
      data-selected={selected ? '' : undefined}
      data-followed={followed ? '' : undefined}
      data-violation={broken ? '' : undefined}
      data-unseen={unseen ? '' : undefined}
      data-emergency={train.emergency === undefined ? undefined : ''}
      className={`train${standing(train) ? ' standing' : ''}${selected ? ' selected' : ''}${followed ? ' followed' : ''}${broken ? ' violation' : ''}${unseen ? ' unseen' : ''}${train.emergency === undefined ? '' : ' emergency'}`}
      {...hovering}
      {...open}
    >
      <title>{words}</title>
      {line === null || end === undefined ? null : (
        <g className="authority" data-authority={train.id}>
          <polyline points={line.map((p) => p.join(',')).join(' ')} />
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
      {train.emergency === undefined ? null : (
        <text className="stop" data-stop="" x={x - BOX.width / 2 - 0.35} y={y + 0.25}>
          !
        </text>
      )}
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
