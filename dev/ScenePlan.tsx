// A plan of a layout's 3D boards, beside the schematic, for laying out its scene block (milestone 6,
// T3): each area's board seen from above, its sections as the scene lays them, the ends of the
// track, its points and signals, and every problem the scene's checks find. It lays the track
// leniently, as far as it can, so a board half laid out still draws, with what's wrong listed.
import { useMemo } from 'react';
import { layScene, type BoardTrack, type Layout, type SceneSpec } from 'signal-box';

export interface ScenePlanProps {
  readonly layout: Layout;
  /** A scene block the layout failed its checks with, so it was loaded without it, if any. */
  readonly draft?: SceneSpec | undefined;
}

export function ScenePlan({ layout, draft }: ScenePlanProps) {
  const { track, problems } = useMemo(
    () => layScene(draft === undefined ? layout : { ...layout, scene: draft }),
    [layout, draft],
  );
  if (track === null) {
    return (
      <section className="scene-plan" aria-label="Scene plan">
        <h2>Scene</h2>
        <p>This layout has no scene block, so it has no 3D close-up.</p>
      </section>
    );
  }
  return (
    <section className="scene-plan" aria-label="Scene plan">
      <h2>Scene, at {track.metresPerUnit} m a unit</h2>
      {problems.length === 0 ? (
        <p className="scene-ok">Every check passes.</p>
      ) : (
        <ul className="scene-problems" aria-label="Scene problems">
          {problems.map((p, i) => (
            <li key={i}>
              {p.object}: {p.message}
            </li>
          ))}
        </ul>
      )}
      {track.boards.map((board) => (
        <Board key={board.area} board={board} />
      ))}
    </section>
  );
}

function Board({ board }: { readonly board: BoardTrack }) {
  const [w, d] = board.board;
  const m = 3;
  return (
    <figure className="scene-board">
      <figcaption>
        {board.area}: {w} × {d}, seed {board.seed}
      </figcaption>
      <svg
        viewBox={`${String(-w / 2 - m)} ${String(-d / 2 - m)} ${String(w + 2 * m)} ${String(d + 2 * m)}`}
        role="img"
        aria-label={`${board.area}'s board`}
      >
        <rect className="edge" x={-w / 2} y={-d / 2} width={w} height={d} rx={3.6} />
        {board.sections.map((s) => {
          const mid = s.samples[Math.floor(s.samples.length / 2)] ?? [0, 0];
          return (
            <g key={s.id} data-scene-section={s.id}>
              <polyline points={s.samples.map(([x, y]) => `${String(x)},${String(y)}`).join(' ')} />
              <text x={mid[0]} y={mid[1] - 1.2}>
                {s.id}
              </text>
            </g>
          );
        })}
        {board.joints.map((j) =>
          j.end === null ? null : (
            <g
              key={j.id}
              className={j.end.kind}
              transform={`translate(${String(j.at[0])} ${String(j.at[1])}) rotate(${String(j.end.facing)})`}
            >
              <rect x={-1.6} y={-0.4} width={3.2} height={0.8} />
              <title>{`${j.id}: ${j.end.kind}${j.end.leadsTo === null ? '' : ` to ${j.end.leadsTo}`}`}</title>
            </g>
          ),
        )}
        {board.points.map((p) => (
          <circle key={p.id} className="points" cx={p.at[0]} cy={p.at[1]} r={0.9}>
            <title>{`${p.id}: reverse to the ${p.side}`}</title>
          </circle>
        ))}
        {board.signals.map((s) => (
          <circle key={s.id} className="signal" cx={s.at[0]} cy={s.at[1]} r={0.5}>
            <title>{s.id}</title>
          </circle>
        ))}
      </svg>
    </figure>
  );
}
