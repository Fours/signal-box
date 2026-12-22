// The worker's shell: the only file that touches the worker's globals (milestone 3, "Repo shape").
// It opens the railway the page names in its first `start`, the demo network or Little Railway,
// hands the live run how to post to the page, how to read real time and how to wait a turn, and
// paces it about every 16 ms of real time (decision 0016). A replay line or a recorded run loads
// the replay, and Rehearsal with it, the first time one is played, and stands the live run still
// until the page asks anything else of it (decision 0020).
import {
  createLiveRun,
  loadLayout,
  loadTimetable,
  type FromWorker,
  type LiveRun,
  type RailwayName,
  type ToWorker,
} from 'signal-box';
import type { ReplayRun } from 'signal-box/replay';
import littleLayoutJson from '../../layouts/little-railway.json' with { type: 'json' };
import networkLayoutJson from '../../layouts/network.json' with { type: 'json' };
import littleJson from '../../timetables/little-railway.json' with { type: 'json' };
import hourJson from '../../timetables/network-hour.json' with { type: 'json' };
import rushJson from '../../timetables/network-rush.json' with { type: 'json' };

/** Each railway's layout, the timetable it runs, and the one the hunt rehearses, for its lines. */
const RAILWAYS = {
  network: { layout: networkLayoutJson, live: hourJson, rehearsed: rushJson },
  'little-railway': { layout: littleLayoutJson, live: littleJson, rehearsed: littleJson },
} as const satisfies Record<RailwayName, unknown>;

/** How often the worker paces the run, in ms of real time: about once a frame. */
const PACE_MS = 16;

// One turn of the event loop, by a MessageChannel round trip. Browsers clamp nested
// `setTimeout(0)` to 4 ms, and a pace can take dozens of turns (Troupe's 0022).
const channel = new MessageChannel();
const waiting: (() => void)[] = [];
channel.port1.onmessage = () => {
  waiting.shift()?.();
};
const turn = (): Promise<void> =>
  new Promise((resolve) => {
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });

const post = (message: FromWorker): void => {
  self.postMessage(message);
};

/** The page's railway, once its first `start` has named it. A worker keeps to one. */
interface Opened {
  readonly run: LiveRun;
  readonly replay: () => Promise<ReplayRun>;
}
let opened: Opened | null = null;

// The replay, once one has been asked for, and whether the page is playing one.
let replayer: Promise<ReplayRun> | null = null;
let replaying = false;

function open(name: RailwayName): Opened {
  const railway = RAILWAYS[name];
  const layout = loadLayout(railway.layout);
  return {
    run: createLiveRun({
      plan: loadTimetable(railway.live, layout),
      post,
      now: () => performance.now(),
      turn,
    }),
    replay: () => {
      replayer ??= import('signal-box/replay').then(({ createReplayRun }) =>
        createReplayRun({
          plan: loadTimetable(railway.rehearsed, layout),
          post,
          fetchJson: (url) => fetch(url).then((r) => r.json() as Promise<unknown>),
          ...(__SIGNAL_BOX_COMMIT__ === null ? {} : { version: __SIGNAL_BOX_COMMIT__ }),
        }),
      );
      return replayer;
    },
  };
}

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (opened === null) {
    // The page's first message is its start: there's nothing to ask anything of before it.
    if (message.type !== 'start') return;
    opened = open(message.railway ?? 'network');
  }
  const { run, replay } = opened;
  if (message.type === 'replay' || message.type === 'recorded') {
    replaying = true;
    // The live run stands still while the page plays a replay.
    run.receive({ type: 'speed', speed: 0 });
    void replay().then(
      (r) => {
        r.receive(message);
      },
      (error: unknown) => {
        post({ type: 'replayFailed', message: String(error) });
      },
    );
    return;
  }
  if (replaying && message.type === 'viewAt') {
    void replay().then((r) => {
      r.receive(message);
    });
    return;
  }
  // Anything else the page asks of the railway (a start, a speed, going live, a command) means it
  // has left the replay: a replay still running is dropped, and the live run takes the message.
  if (replaying && message.type !== 'backstage') {
    replaying = false;
    void replayer?.then((r) => {
      r.end();
    });
  }
  run.receive(message);
};

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Paces the run for as long as the worker lives, about every `PACE_MS`. */
async function paceForever(): Promise<never> {
  for (;;) {
    const started = performance.now();
    await opened?.run.pace();
    await wait(Math.max(0, PACE_MS - (performance.now() - started)));
  }
}

void paceForever();
