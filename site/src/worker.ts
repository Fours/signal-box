// The worker's shell: the only file that touches the worker's globals (milestone 3, "Repo shape").
// It loads network-hour, hands the live run how to post to the page, how to read real time and how
// to wait a turn, and paces it about every 16 ms of real time (decision 0016).
import { createLiveRun, loadLayout, loadTimetable, type ToWorker } from 'signal-box';
import layoutJson from '../../layouts/network.json' with { type: 'json' };
import timetableJson from '../../timetables/network-hour.json' with { type: 'json' };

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

const layout = loadLayout(layoutJson);
const run = createLiveRun({
  plan: loadTimetable(timetableJson, layout),
  post: (message) => {
    self.postMessage(message);
  },
  now: () => performance.now(),
  turn,
});

self.onmessage = (event: MessageEvent<ToWorker>) => {
  run.receive(event.data);
};

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Paces the run for as long as the worker lives, about every `PACE_MS`. */
async function paceForever(): Promise<never> {
  for (;;) {
    const started = performance.now();
    await run.pace();
    await wait(Math.max(0, PACE_MS - (performance.now() - started)));
  }
}

void paceForever();
