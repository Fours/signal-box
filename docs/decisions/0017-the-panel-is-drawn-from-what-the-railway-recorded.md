# 0017. The panel is drawn from what the railway recorded, never by asking the control system, and live and past views are built by one function

- **Status:** Accepted
- **Date:** 2026-12-12
- **Milestone:** 3

## Context

The panel shows what each interlocking knows and decided, as well as the plant's truth: which sections it believes occupied, which routes it has set and locked, the aspect it commands each signal, and which node runs each area. The dev view gets this by asking every area, train and the dispatcher for its `status` ten times a second. On the site that would break the run's promise ([0016](0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)). Every ask is a message among the railway's, sent at a time that depends on the page's frame rate, so the seed and the script would no longer say what happened. And T7's timeline must draw any moment of the last hour, which no entity can be asked about after the fact.

## Decision

- **The view is built from the record.** After each pace that moved anything, the worker reads:
  - **The plant's state** (`plant.snapshot()`), for the truth: where each train is and its speed, what its cab displays, how each set of points lies, each lamp, each section's true occupancy, failed track circuits and cut radios.
  - **Each area's journal**, read on from the last event it read with the journal's public `read`, folded with the area's own pure `onEvent` from `areaModel`, and drawn with `statusOf`, as milestone 1 built them. This gives what the interlocking knows and decided.
  - **The dispatcher's journal**, folded with `onDispatcherEvent`, for whether it's on.
  - **The shard store**: `holders('')` for every live lease, and `remembered(lease)` for the areas, trains and dispatcher each `area/`, `train/` and `dispatcher/` shard holds. A holder counts only if it is a node's current, live start, `<name>#<uid>`. So an area whose node has died has no node from the kill until it fails over, though the dead node's lease hasn't run out yet.
- **One pure function, `buildView(layout, parts, context)`,** turns these parts into a `PanelView`. Anything an area hasn't journaled counts as unknown, every signal it commands nothing for as at danger, and every route as unset ([0010](0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)). The plant goes in as a `PlantPicture`, just what the view draws, so the live view and the history give it the same shape.
- **The history keeps what it takes to build those parts again, at any moment of the last hour** (T7), and past views go through the same `buildView`, so live and past can't drift:
  - **Trains**, sampled every second of the run's clock, on a grid the pace's slices end on.
  - **A checkpoint a minute**: the plant's discrete state (occupancy, how points lie, lamps, cut radios, failed track circuits) with how far into its record it reached, and each journal's folded state with its last `seq`. A view at `t` replays the record on from the checkpoint before `t`, and folds each journal on from there, with its own fold, up to the events journaled at `t`. Troupe never deletes events after a snapshot, so the journals are there to fold.
  - **Placings**: the holders and which nodes are alive, kept whenever a live view reads them changed, and at the moment a node is killed or started, since whatever ran on a dead node runs nowhere from then.
  - **The span**: an hour of the run's clock. What's older is dropped, but for the last checkpoint and placing before it, which later moments fold on from.
  - **A past view stands still**: `live: false`, at rate 0 and speed 0, since asking for one pauses the run ([0016](0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)).
- **A Rehearsal history is drawn by the same function** (milestone 4, T7). A replayed or recorded run reads the plant from its notes, the trains from its `sample` notes, each journal from the history's `journal` entry, timed by the appends that stored them, and the holders from each node's own shard events, and hands them to `buildView` too. So live views, past views and a replay's views are one program, and a test compares a replay's views with views built from the run's live objects ([0020](0020-a-run-is-drawn-from-its-history.md)). A view can also mark what a violation is about, which the panel draws as broken.
- **The panel draws what the control system knows, and the trains as the plant has them.** A section is lit by its area's belief, a failed track circuit flashes, and a train is drawn wherever the plant has it, whatever the interlocking shows. An area with no interlocking running is greyed, with what it last journaled.
- **The 3D close-up is drawn from the same views** (milestone 6), live, past or replayed: the trains, points and lamps from the plant's side of each, and, with its overlay on, what the interlocking believes, by the panel's own words and lights ([0029](0029-the-scene-draws-the-plant-from-the-views.md)). It asks the worker for nothing.
- **On the real cluster, the plant's process builds the same views** (milestone 7, T5), from its own record, and the journals and leases in Postgres, with a watched run in place of the live one ([0032](0032-the-panel-on-the-real-cluster.md)). Whether a node is up comes from membership there, not from the run having killed it, so an area keeps the name of a node that's gone, marked unreachable, until the cluster gives the node up or another takes the area's lease.
- **The panel keeps no state but what's hovered.** It takes a layout and a view and draws them, so a component test draws hand-written views.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Ask each entity for its `status`, as the dev view does | Puts the panel's questions in the run, at times set by the frame rate, so the script no longer says what happened. A dead node's areas would time out rather than show what they last knew. And nothing can be asked about the past |
| Attach Backstage to every node and read each actor's state | A source turns message events on, which costs (Troupe's 0020). It shows only the live state of live actors, and it's T8's, for one node at a time |
| Keep the view's interlocking part in the worker's own model, updated from commands | A second copy of the interlocking's logic, which would drift from the real one. The journal already holds every decision |
| Read holders as the store has them, dead or not | A dead node keeps its leases until they run out, so the panel would say a dead node runs an area. The store is the truth about leases, not about which interlocking is running |

## Evidence

Accepted in milestone 3, T9. T4 proved the live view, and T7 that a view from history equals the live view captured then. T9 draws both on the deployed site.

- **The fold (T4):** `test/worker/view.test.ts` runs network-hour live at 64× for 15 minutes of railway, with `node-1` killed and started again. At every pace, each area's part of the view, folded from its journal, equals `statusOf` of the area's live state, which the test reads with a Backstage source on the node that holds it, since Backstage only watches. Over 80% of area-paces are compared, all but those failing over.
- **The holders (T4):** the same file asks every area and train for its `status` while the railway runs, and the view names the same node for each. After the node holding an area is killed, the view names no node for its areas on the next pace, and once they have failed over it names their new node, as their statuses do.
- **Nothing is asked (T4):** a run of network-hour with a node killed and started, a radio cut and restored, and a track circuit failed and repaired, with a view built every pace, has the same plant record, entry for entry, as the same seed and script with no views at all (`views: false`).
- **Fail safe (T4):** `buildView` with no area journaled shows every section unknown, every signal at danger and every route unset.
- **The panel (T4):** `site/src/panel/Panel.test.tsx` draws hand-written views: each section state, points moving and locked, a dropped lamp, a train with its authority and with its radio cut, one standing with no authority, and a greyed area. `e2e/panel.spec.ts` checks, in Chromium, that every section, set of points and signal of the network is drawn, that trains move with their headcodes and ends of authority, and that the track lights.
- **A real cluster's views (milestone 7, T5):** `test/worker/watched-run.test.ts` runs one railway watched and live, and over 1,500 ticks their views are equal, but for the rate and the speed.
- **The history (T7):** `test/worker/history.test.ts` runs network-hour at 4× for six minutes, a second a pace, with the dispatcher turned off and on, `node-2` killed and started again, a track circuit failed and repaired and a radio cut and restored. At each of its 300 and more railway times, the view from history equals the last live view captured then, but for `live`, `rate` and `speed`. At each fault's line in the log, the view from history shows the fault: the node dead and nothing running on it, the track circuit failed or repaired, the radio cut or restored. With a span of two minutes, after almost seven, it keeps 121 samples and the checkpoints to fold them, and the oldest view left still equals the live one captured then. `e2e/timeline.spec.ts` clicks each mark in Chromium and sees the panel at its moment.
- **On the deployed site (T9):** `npm run test:e2e:live` drives the deployed site, [signalbox.kylewillett.com](https://signalbox.kylewillett.com/): the panel lights from the record, and the timeline's marks draw the panel as it was, as they do on the local build.
- **The cost (T4):** reading the record takes about 40 in-memory reads a pace. `npm run measure:rate` with it is in [0016](0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md).

## Consequences

- The run's script still says everything that happened: the panel watches without being part of the story.
- The panel shows a dead node's areas as they last were, greyed, which is the honest picture: the plant's lamps drop to danger on their own while the journal still says what was commanded, so the panel rings each dropped lamp.
- The view reads the journals the areas write, so a change to an area's events or its fold changes the panel too. That's the point: there is one fold.
- Which train each node runs comes from the store's `remembered` list, which `remember: true` keeps. A type that stopped remembering would show no node for its entities.
- The worker keeps every area's folded state alongside the journals, and the history keeps a minute's checkpoints of them. T7's cost is in the milestone 3 spec's open question 5.
- A Rehearsal history doesn't record lease renewals, so a replay takes its holders from the nodes' own events rather than the store's, and can lag the store by up to a lease after a partition ([0020](0020-a-run-is-drawn-from-its-history.md)).
- A fault's line in the log is told when the plant records it, not when the command landed, so a mark on the timeline is the moment the fault shows (T7).
