// Backstage beside the panel: Troupe's inspector, mounted through its /backstage/ui entry point
// (Troupe's 0045), on a client over the worker for the system picked. Its UI, with React inside it,
// is about 82 KB gzipped, so it's loaded only once Backstage is first opened. The page owns the
// selection, so the panel can select an entity here and see what's selected here.
import type { MountedBackstage } from '@kylewillett/troupe/backstage/ui';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SystemClient, WorkerBackstage } from './backstage-client.ts';

/** Backstage's UI module, loaded once, when it's first opened. */
type Ui = typeof import('@kylewillett/troupe/backstage/ui');
let loading: Promise<Ui> | null = null;
const loadUi = (): Promise<Ui> => (loading ??= import('@kylewillett/troupe/backstage/ui'));

/** What Signal Box puts in each of Backstage's panels, after Backstage's own words. */
export const EXPLAIN = {
  cluster:
    "Three nodes and the plant's member. The plant's member hosts the field, the cabs and the radios, and nothing of the control system. The areas, the trains' computers and the dispatcher are spread over the three nodes, and move to the others when one dies.",
  tree: "Under /system/sharding, each area entity is an interlocking, each train entity a train's computer, and dispatcher/main the dispatcher. On the plant's member, the field, cab and radio entities are the railway's side.",
  details:
    "An area journals what it knows and what it decided, so another node rebuilds it from its journal. A train's computer keeps nothing: after a failover it learns where it is from its cab.",
  timeline:
    "An area's journal: every indication it took in, and every route, lock and authority it decided. The panel is drawn from these same journals, never by asking.",
} as const;

export interface BackstagePaneProps {
  readonly hub: WorkerBackstage;
  /** The systems to pick from: the nodes, then the plant's member. */
  readonly systems: readonly string[];
  /** The client for the system picked: a new one for each pick. */
  readonly client: SystemClient;
  readonly onSystem: (system: string) => void;
  readonly selected: string | undefined;
  readonly onSelect: (path: string) => void;
}

/** The system picker, the dead node's notice, and Backstage itself, mounted once it's loaded. */
export function BackstagePane({
  hub,
  systems,
  client,
  onSystem,
  selected,
  onSelect,
}: BackstagePaneProps) {
  const element = useRef<HTMLDivElement>(null);
  const mounted = useRef<MountedBackstage | null>(null);
  const [ui, setUi] = useState<Ui | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const dead = useSyncExternalStore(hub.subscribe, () => client.dead());

  useEffect(() => {
    let gone = false;
    loadUi().then(
      (loaded) => {
        if (!gone) setUi(loaded);
      },
      (error: unknown) => {
        if (!gone) setFailed(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      gone = true;
    };
  }, []);

  // Mounted once the UI has loaded, then given each new option: a new client starts it over.
  useEffect(() => {
    if (ui === null) return;
    const options = { client, selected, onSelect, explain: EXPLAIN };
    if (mounted.current !== null) mounted.current.update(options);
    else if (element.current !== null) {
      mounted.current = ui.mountBackstage(element.current, options);
    }
  }, [ui, client, selected, onSelect]);

  // Only closing Backstage unmounts it.
  useEffect(
    () => () => {
      mounted.current?.unmount();
      mounted.current = null;
    },
    [],
  );

  return (
    <section className="backstage-pane" aria-label="Backstage">
      <header>
        <h2>Backstage</h2>
        <label>
          System{' '}
          <select
            value={client.system}
            onChange={(e) => {
              onSystem(e.target.value);
            }}
          >
            {systems.map((system) => (
              <option key={system} value={system}>
                {system}
              </option>
            ))}
          </select>
        </label>
      </header>
      {dead ? (
        <p className="dead" role="status">
          {client.system} is dead: Backstage shows it as it last was. It starts over when the node
          starts again.
        </p>
      ) : null}
      {failed !== null ? <p role="alert">Backstage didn't load: {failed}</p> : null}
      {ui === null && failed === null ? <p className="starting">Loading Backstage…</p> : null}
      <div ref={element} className="backstage-mount" />
    </section>
  );
}
