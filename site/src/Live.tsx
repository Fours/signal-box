// T1's bare page: starts the live run in its worker, and prints the railway's clock, the speed, the
// rate it achieved, the seed, and each train's headcode and speed. T4 draws the panel in its place.
import { useEffect, useRef, useState } from 'react';
import type { FromWorker, PanelView, ToWorker } from 'signal-box';

/** The speed a visit starts at unless `?speed=` says otherwise: an hour's timetable in 15 minutes. */
const DEFAULT_SPEED = 4;

interface Ready {
  readonly seed: number;
  readonly speeds: readonly number[];
  readonly dayStartsAt: number;
}

/** `?seed=` and `?speed=`, for tests and measuring, else a fresh seed and the default speed. */
function fromUrl(): { seed: number; speed: number } {
  const params = new URLSearchParams(window.location.search);
  const seed = Number(params.get('seed') ?? Number.NaN);
  const speed = Number(params.get('speed') ?? DEFAULT_SPEED);
  return {
    seed: Number.isSafeInteger(seed) ? seed : (crypto.getRandomValues(new Uint32Array(1))[0] ?? 1),
    speed,
  };
}

/** A time of day, `hh:mm:ss`, from ms after midnight. */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1_000) % 86_400;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(seconds / 3_600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

/** A speed as the control shows it. */
export function speedLabel(speed: number): string {
  if (speed === 0) return 'Pause';
  if (speed === 0.25) return '¼×';
  return `${String(speed)}×`;
}

export function Live() {
  const worker = useRef<Worker | null>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [view, setView] = useState<PanelView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const send = (message: ToWorker) => {
    worker.current?.postMessage(message);
  };

  useEffect(() => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (event: MessageEvent<FromWorker>) => {
      const message = event.data;
      if (message.type === 'ready') setReady(message);
      else if (message.type === 'view') setView(message.view);
      else if (message.type === 'failed') setFailed(message.message);
    };
    w.postMessage({ type: 'start', ...fromUrl() } satisfies ToWorker);
    return () => {
      w.terminate();
      worker.current = null;
    };
  }, []);

  const trains = [...(view?.trains ?? [])].sort((a, b) => a.headcode.localeCompare(b.headcode));
  return (
    <main className="live">
      <header>
        <h1>Signal Box</h1>
        <time aria-label="Railway time">{clock((ready?.dayStartsAt ?? 0) + (view?.at ?? 0))}</time>
        <div role="group" aria-label="Speed">
          {(ready?.speeds ?? []).map((speed) => (
            <button
              key={speed}
              type="button"
              aria-pressed={view?.speed === speed}
              onClick={() => {
                send({ type: 'speed', speed });
              }}
            >
              {speedLabel(speed)}
            </button>
          ))}
        </div>
        <span>
          Rate <output aria-label="Rate">{(view?.rate ?? 0).toFixed(1)}</output>×
        </span>
        <span>
          Seed <output aria-label="Seed">{ready?.seed ?? ''}</output>
        </span>
      </header>
      {failed !== null && (
        <p role="alert">
          The run stopped: {failed}{' '}
          <button
            type="button"
            onClick={() => {
              setFailed(null);
              send({ type: 'start', seed: fromUrl().seed, speed: DEFAULT_SPEED });
            }}
          >
            Start a new run
          </button>
        </p>
      )}
      <table aria-label="Trains">
        <thead>
          <tr>
            <th scope="col">Headcode</th>
            <th scope="col">Speed (km/h)</th>
          </tr>
        </thead>
        <tbody>
          {trains.map((t) => (
            <tr key={t.id}>
              <th scope="row">{t.headcode}</th>
              <td>{Math.round(t.speed * 3.6)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
