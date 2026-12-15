# 0016. The demo's railway runs on virtual time in the worker, paced from real time, so pausing pauses the railway, and a run is its seed and its script

- **Status:** Accepted
- **Date:** 2026-12-12
- **Milestone:** 3

## Context

The demo site runs the whole railway in the visitor's browser, in a Web Worker ([0008](0008-the-simulation-runs-in-a-web-worker.md)): the plant, three nodes of a Troupe cluster, the timetable and the dispatcher. Visitors need to pause it, slow it down to follow a failover, and speed it up to watch an hour go by. A railway on real time can't pause: its leases run out and its authorities lapse behind a frozen picture. And milestone 4's replay line has to name a run the panel can play, so the same inputs must tell the same story whatever the frame rate. The dev view ran the network on a `scaledScheduler` over the real clock, which can't pause and doesn't repeat.

Troupe faced the same choice for its demo and drove virtual time from animation frames, one due time at a time, settling at each (Troupe's 0022). Its Rehearsal page then moved the run into a worker (Troupe's 0044).

## Decision

- **The railway runs on a `ManualScheduler`, driven by `manualLoop`,** with a `seededRandom` per stream drawn from the run's seed. `createLiveRun` in `src/worker/` builds it. It names no worker globals: it's handed how to post to the page, how to read real time and how to wait a turn, so it runs under Vitest as in the browser. `site/src/worker.ts` hands it `self.postMessage`, `performance.now()` and a `MessageChannel` turn, and paces it about every 16 ms.
- **Each pace moves the railway by real time times the speed.** It takes the real time since the last pace, caps it at 250 ms so a backgrounded tab doesn't fast-forward, multiplies it by the speed, carries the fraction of a ms, and advances that far one due time at a time. Paused, the speed is 0 and nothing in the railway moves.
- **A pace has a budget of 12 ms of real time.** It moves virtual time in slices of 1 s, ending on the whole seconds of the run's clock, where the timeline samples the trains (T7), and once its budget is spent it stops where it got to and drops the rest. So a worker that falls behind runs the railway slower than asked, never in jumps, and still hears the page between paces. The view says the rate the run achieved, over the last second, and the page shows it.
- **Speeds:** pause, ¼×, 1×, 4×, 16× and 256×, with 4× by default, so an hour's timetable takes 15 minutes to watch. The worker takes any speed from 0 to 10,000, so the rate it can keep up with can be measured.
- **Commands land between due times.** What the page sends waits for the next pace, and is applied at its start, at the virtual time the run has reached. The worker keeps each with that time, `{ at, command }`, as the run's script. A run started with a script plays each command at its time. So a run is its seed and its script, however real time was cut into paces.
- **The timeline pauses the run** (T7). Asking for a view from history sets the speed to 0, and keeps the speed it had. Back to live resumes at that speed, from where the railway was, and a speed picked while looking back is the one it goes on at. Scrubbing never rewinds the railway: only playing a seed and script again could (milestone 4).
- **An incident stops the run where it happened** (T7). Once a slice ends with a new incident in the plant's record, the pace stops there and the speed goes to 0, so the visitor sees it within a second of railway time of when it happened, and the log says so. It moves again when the visitor picks a speed.
- **A long visit starts a fresh run** (T7). After 100 hours of railway time, the worker starts a run on a seed drawn from the last one's, at the same speed, and the log says so. The plant's record and the journals grow about 1.2 MB an hour, so this keeps a tab under about 130 MB. Drawing the seed from the last one keeps a run repeatable: a seed and a script still say everything that happened.
- **Every message across the boundary is a JSON value.** A command the worker can't carry out, such as cutting the radio of a train that has gone, is answered in the log, never by throwing.
- **A rehearsed run is its replay line** (milestone 4, T7). A live run is its seed and its script. A run Rehearsal found is its line: the seed, the mode, the plan of faults and the commit, which Rehearsal's `replay` plays again exactly. The panel plays both. Replaying a line stands the live run still in the same worker, at speed 0, and anything else the page asks of the railway leaves the replay, so the live run goes on from where it stood. A replay isn't paced from real time: Rehearsal runs it to its end as fast as it can, and the page plays its views at the chosen speed ([0020](0020-a-run-is-drawn-from-its-history.md)).
- **Backstage isn't in the script** (T8). Inspecting a system attaches a source that only watches (Troupe's 0021), so what the page asks Backstage, and when, changes nothing in the railway, and a run is still its seed and its script ([0008](0008-the-simulation-runs-in-a-web-worker.md)).

## Alternatives considered

| Option | Why not |
| --- | --- |
| A `scaledScheduler` over the real clock, as the dev view runs | Can't pause: leases run out and authorities lapse while the picture is frozen. And the story depends on the machine's timing, so no run can be played again |
| Commands applied the moment they arrive, mid-settle | Where a command lands among the railway's messages would depend on the frame rate, so the seed alone wouldn't say what happened |
| No budget on a pace, only the 250 ms cap (T1's first plan) | At 100,000×, one pace ran for seconds. The railway jumped hours at a time, the rate read 0 between jumps, and a Pause took effect only once the pace had ended |
| Pacing from the page's animation frames, as Troupe's demo does | The run is in the worker, which has no frames. Its own loop paces it, and the page only draws |

## Evidence

Accepted in milestone 3, T9. T1 proved the pacing and the script, and measured the rate. T8's frame budget, with the network at top speed and Backstage open, proved the rest, and T9 runs it on the deployed site.

- **Pacing (T1):** `test/worker/pacing.test.ts`, on a fake real clock. At 4×, 100 ms of real time moves the railway 400 ms. A gap of a minute moves it 250 ms × the speed. ¼× carries fractions of a ms. Paused for 20 paces, the virtual clock, the plant's record and its state don't change, and at 1× it moves on. A pace whose clock runs out stops short, and drops what it didn't reach.
- **The script (T1):** `test/worker/script.test.ts` runs network-hour live for ten minutes of railway at 64×, in 16 ms paces, with a radio cut and restored, a route set and cancelled by hand, `node-2` killed and started again, and the dispatcher turned off and on. Played again from its seed and script, with paces of 16 ms, 33 ms, a mix of 7, 25, 13, 19, 1 and 40 ms, and 250 ms, it gives the same plant record, entry for entry, and seed 8 gives another.
- **Scrubbing and incidents (T7):** `test/worker/history.test.ts` asks for a view a minute back at 4×: for 20 paces the virtual clock and the plant's record don't move, and the live views say speed 0. Back to live, the next pace moves a second on, at 4×. A train placed with no one signalling it and driven past J1 at danger stops the run within a second of the SPAD, with the incident in the log and the view, until a speed is picked.
- **A fresh run (T7):** with a limit of two minutes, `test/worker/history.test.ts` sees the run start again on `freshSeed(1)`, at 16× as before, from its own start, with the log's line saying which seed followed which, and after how long.
- **The protocol (T1):** `test/worker/protocol.test.ts` checks every message both ways with Troupe's `jsonProblem`, including the ones the worker ignores.
- **In Chromium (T1):** `e2e/live.spec.ts`, which T4 grew into `e2e/panel.spec.ts`, starts the built page, whose worker runs the run. The clock moves from 07:00, trains run at 16×, and paused, the clock stops and the rate falls to 0. `e2e/bundle.spec.ts` checks the page's main chunk holds no Troupe core, no Zod and nothing from `src/`, which all load in the worker.
- **The rate (T1):** `npm run measure:rate` asks the worker for 10,000× on network-hour, seed 1, and samples the rate the page shows every second over the hour.
  - **Setup:** Apple M5 Pro, Chromium 159.0.8154.6 under Playwright 1.65.1, `npm run measure:rate`
  - **Results:**

    | Railway time (s) | Real time (s) | Mean rate (×) | Lowest second (×) | Median second (×) | Highest second (×) |
    | --- | --- | --- | --- | --- | --- |
    | 4,151 | 6 | 689 | 607 | 691 | 825 |

  - **Raw data:** [data/0016-rate-2026-12-12.json](data/0016-rate-2026-12-12.json)
- **The rate with the panel's view (T4):** the same command once each pace also reads the record and builds the whole view ([0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md)), on the same machine and browser.

    | Railway time (s) | Real time (s) | Mean rate (×) | Lowest second (×) | Median second (×) | Highest second (×) |
    | --- | --- | --- | --- | --- | --- |
    | 3,972 | 6 | 659 | 605 | 679 | 696 |

  - **Raw data:** [data/0016-rate-2026-12-12-t4.json](data/0016-rate-2026-12-12-t4.json)

  Reading the record costs about 4% of the mean rate, and the lowest second is still more than twice the top speed, so the view reads the shard store every pace.

  The page's top speed is 256×, under half the lowest second, for a machine slower than this one, T2's repeating timetable, which runs more trains at once, and Backstage beside the panel in T8.
- **Backstage at the top speed (T8):** with Backstage attached to the node holding the junction, and its details and journal drawing, the worker kept up with 256× in every second of three 15 s runs, the lowest at 254.9×, and no animation frame took 50 ms or more ([0008](0008-the-simulation-runs-in-a-web-worker.md)). `site/src/panel/backstage-client.test.ts` checks that a run inspected throughout gives the same plant record as one that isn't, so Backstage leaves the script whole.
- **On the deployed site (T9):** the deployed site, [signalbox.kylewillett.com](https://signalbox.kylewillett.com/) runs the timetable this way in a visitor's browser, from static files. `npm run test:e2e:live` runs the whole e2e suite against it, pausing, speeds and the frame budget at 256× with Backstage open included, and CI runs the same suite against each build in Chromium.

## Consequences

- Pausing, slowing down and speeding up are exact, and the unit tests describe what the worker does, since both drive the same loop.
- A run can be played again from its seed and script. Milestone 4 names a rehearsed run by its replay line instead, since Rehearsal's faults have no place in a script, and draws it from its history ([0020](0020-a-run-is-drawn-from-its-history.md)). Today's script names commands by virtual time from the run's start; the log and the view count railway time from the timetable's time 0.
- At 256×, an hour of railway goes by in 14 s. T8 measured it with Backstage open, and the top speed holds.
- The live run can't use anything that resolves on real time, since a settle assumes everything finishes within a few turns of the event loop.
