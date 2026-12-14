# Milestone 3: The signalling panel and the demo site

Source: [roadmap](roadmap.md), Milestones → 3.

## Outcome

A visitor opens `signalbox.kylewillett.com`, with nothing behind it but static files, and:

- sees a signal box panel: the whole demo network drawn from its layout file, with each section lit by what its interlocking knows, each set of points shown where it lies and whether it's locked, each signal's lamp, and each train labelled with its headcode and its end of authority
- watches the dispatcher run a timetable that repeats for ever, on three nodes of a Troupe cluster in a Web Worker, with a clock showing the railway's time of day, and pauses it, slows it down or speeds it up
- turns the dispatcher off and works the railway by hand: clicks an entrance signal, then an exit signal, to set a route, clicks a set route's entrance to cancel it, and reads in the log what the interlocking refused and why
- breaks things: kills a node and starts it again, cuts a train's radio and restores it, fails a track circuit and repairs it. Signals drop to danger and trains stop, and once the fault clears every train starts again, with nothing for the visitor to tidy up
- scrubs back through the run on a timeline of what happened, and sees the panel as it was at any moment of the last hour, then goes back to live
- opens Backstage beside the panel, picks a node, and clicks an area or a train on the panel to select its entity in Backstage's actor tree, with its state and its journal

The plant still records what really happened, and the panel draws any incident, which should never happen, where it happened, and stops the clock there.

**Demo at the end:** the site, deployed. Locally, `npm run site` serves it with Vite, and `npm run test:e2e` drives it in Chromium.

## Scope

In scope:

- The live run: the network, its timetable and the dispatcher in a Web Worker, on virtual time paced from real time, with the page's commands and faults applied between due times and kept, with the seed, as the run's script
- What the page draws, derived from what the railway recorded: the plant, the areas' and the dispatcher's journals, and the shard store, never by asking the control system
- A timetable that repeats for ever
- A track circuit that fails to occupied, in the plant, for the panel's fault controls
- Trains stranded by a fault start again on their own once it clears: an area registers a train anywhere on a signal's approach, not only at its berth
- The panel in React and SVG, with an original look, a clock and a speed control
- Working the panel: setting and cancelling routes, the dispatcher on or off, and a log of refusals
- Fault controls for nodes, radios and track circuits
- The timeline: the last hour of the run, scrubbed through on the panel
- Backstage beside the panel, over the worker's boundary, with the selection linked both ways
- The demo site at `signalbox.kylewillett.com`, deployed the portfolio's way, with PostHog, a "how it works" page, and the README
- Decision records 0016 and 0017, and updates to 0005, 0007, 0008, 0010, 0011 and 0014

Out of scope (later milestones):

| Item | Milestone |
| --- | --- |
| Rehearsal, invariants as Rehearsal checks, faults drawn from a seed | 4 |
| A replay line, and playing a run from one on the panel | 4. This milestone keeps each run's seed and script, so the line has something to name |
| Points that fail to move or detect, lamps that fail, radio delay and loss short of a cut, late braking | 4 |
| Wrong-side failures: a track circuit that shows clear under a train | 5 |
| Shortening a train's authority when a section ahead of it is suddenly occupied | 5 (open question 6) |
| The 3D close-up | 6 |
| Separate processes, TCP and Postgres | 7 |
| A signaller's moves on sight, past a signal at danger | Not planned (open question 4) |

Design for these without building them. In particular:

- **A run is its seed and its script.** Every command and fault the page sends lands between due times, at a virtual time, and the worker keeps each with that time. So the same seed and script give the same run, however real time was cut into frames, and milestone 4's replay line names a run the panel can play.
- **The panel draws a view, and a view is a plain value** derived from what the railway recorded. Milestone 4 builds views from a Rehearsal run's history in the same shape, and the panel draws them unchanged. Milestone 6's 3D scene reads the same views for the area in view.
- **Faults go through the plant.** The track circuit failure is a plant input, recorded, like `cutRadio`, so milestone 4's `faults.own` drives the same input from a seed.

## Design

### Repo shape

New folders, with fences in `eslint/fences.js`:

```
src/
  worker/        the live run: pacing, commands, views, history, Backstage frames   (imports the rest of src/; nothing in src/ imports it)
  plant/         + track circuits that fail to occupied
  interlocking/  + registering on a signal's approach
  timetable/     + repeating
site/            the demo site, built by Vite
  index.html     the panel
  how-it-works/  the how-it-works page
  src/
    worker.ts    the worker's shell: the only file that touches the worker's globals
    panel/       the panel's React components, and the page's side of the protocol
dev/             the dev view, on the main thread, for debugging the sim (0008)
e2e/             Playwright tests against the built site
```

- **`src/worker/` names no worker globals.** `createLiveRun(options)` is handed how to post to the page, how to read real time, and how to wait a turn, so it runs under Vitest in Node as it runs in the browser. `site/src/worker.ts` wires `self.postMessage`, `performance.now()` and a `MessageChannel` turn into it (Troupe's 0022: browsers clamp nested `setTimeout(0)` to 4 ms).
- **The page imports types only from `signal-box`.** The worker sends it the layout, which is a plain value. So the page's bundle has no Troupe core, no Zod and no simulation, which load in the worker only, as on Troupe's Rehearsal page (Troupe's 0044). The fence allows `import type` from `signal-box` in `site/src/panel/`, and Backstage's UI from `@kylewillett/troupe/backstage/ui`. A test reads the built page's main chunk and checks it.
- The route picking, the refusal text and the drawing's geometry the dev view has today move to where both it and the panel can import them, `site/src/panel/`, with `dev/` importing from there. The dev view stays for debugging the sim on the main thread.
- Tests under `site/src/` aren't in the page's bundle, so the page's fence lets them load the app, as a component test needs to load a layout.
- `test/lint-fences.test.ts` grows a planted import for each new fence.
- `typecheck` adds `site/tsconfig.json`, with the DOM and `WebWorker` libs for the shell.

### The live run

`createLiveRun` in `src/worker/` builds the network as milestone 2's `createNetwork` does, with the timetable and Troupe's default membership and lease timings, on a `ManualScheduler` driven by `manualLoop` ([0016](decisions/0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)):

- **Virtual time, paced from real time.** Every pace (one turn of the worker's own loop, about every 16 ms of real time), the run takes the real time since the last pace, caps it at 250 ms so a backgrounded tab doesn't fast-forward, multiplies it by the speed, and advances the loop that far, one due time at a time, settling at each, as milestone 2's tests do. Paused, the speed is 0, and nothing in the railway moves: no lease runs out and no authority lapses behind a frozen picture.
- **If the worker falls behind,** the railway runs slower than asked, never jumpier. The view says the rate it achieved, and the clock shows it.
- **Each pace has a budget** of 12 ms of real time. It moves virtual time in slices of 1 s, and once the budget is spent it stops where it got to and drops the rest, so the worker still hears the page between paces.
- **Speeds:** pause, ¼×, 1×, 4×, 16× and 256×. T1 measured the fastest the worker keeps up with at 600× to 825× on an Apple M5 Pro, and 256× leaves room for slower machines, T2's repeating timetable and T8's Backstage ([0016](decisions/0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)). 4× by default, so an hour's timetable takes 15 minutes to watch (the roadmap's open question 3).
- **Commands land between due times.** What the page sends is queued, and applied at the start of the next pace, at the virtual time the run has reached. The worker keeps each with that time, `{ at, command }`, beside the seed: the run's script. A test runs a script headless with paces cut three different ways and gets the same plant record.
- **Chance is the seed's.** Every system gets a `seededRandom` per stream, as the example's do. The page picks a seed per visit, and shows it.
- **Time of day.** The clock counts from the timetable's time 0 at 07:00.

#### The protocol

Everything that crosses is a JSON value, checked with Troupe's `jsonProblem` in a test, as the field's messages are.

```ts
/** Page to worker. */
export type ToWorker =
  | { type: 'start'; seed: number; speed: number }
  | { type: 'speed'; speed: number } // 0 pauses
  | { type: 'command'; command: Command }
  | { type: 'viewAt'; at: number; ask: number } // a view from history, for the timeline; pauses the run
  | { type: 'live' } // back to live, at the speed before the timeline paused it
  | { type: 'backstage'; request: BackstageWorkerRequest };

/** What a visitor can do to the railway. Each lands at a virtual time and goes in the script. */
export type Command =
  | { type: 'setRoute' | 'cancelRoute'; route: RouteId }
  | { type: 'dispatcher'; on: boolean }
  | { type: 'killNode' | 'startNode'; node: string }
  | { type: 'cutRadio'; train: TrainId; cut: boolean }
  | { type: 'failTrackCircuit'; section: SectionId; failed: boolean };

/** Worker to page. */
export type FromWorker =
  | {
      type: 'ready';
      layout: Layout;
      seed: number;
      nodes: readonly string[];
      speeds: readonly number[];
      dayStartsAt: number; // the timetable's time 0 as a time of day, for the clock
      keeps: number; // how much of the run the timeline keeps, in ms
    }
  | { type: 'view'; view: PanelView } // after every pace that moved anything
  | { type: 'log'; entries: readonly LogEntry[] } // new since the last
  | { type: 'past'; ask: number; view: PanelView }
  | { type: 'backstage'; frame: BackstageWorkerFrame }
  | { type: 'failed'; message: string }; // the run threw: the page says so and offers a new seed
```

A command the worker can't carry out, such as cutting the radio of a train that has gone, is answered in the log, never by throwing.

### Views: drawn from what the railway recorded

The panel draws a `PanelView`, and the worker builds one from what the railway has recorded, never by asking an entity ([0017](decisions/0017-the-panel-is-drawn-from-what-the-railway-recorded.md)):

- **The plant**, for the truth: where each train is, its speed, and what its cab displays, its end of authority; how each set of points lies; each lamp; each section's true occupancy, failed track circuits and cut radios.
- **Each area's journal**, for what the interlocking knows and decided: its indications, routes and their phases, locks, and each train's authority. The worker reads new events with the journal's public `read` after each pace, folds them with the area's own pure `onEvent`, and draws them with `statusOf`, as milestone 1 built them. The dispatcher's journal the same way, for its workings and claims.
- **The shard store**, for which node holds each area and train: `holders` for each shard's lease, and `remembered` for each shard's entities, which `remember: true` keeps. A shard with no live holder draws its area as having no interlocking running, which is what a visitor needs to see when a node dies.
- **The dispatcher's refusals**, from what it logs, as milestone 2's example hears them (open question 3).

Asking would put the panel's questions in the run: every ask is a message among the railway's, at a time that depends on the page's frame rate, so the script would no longer say what happened. Reading the record changes nothing. It also means the panel shows what the interlocking last journaled for an area whose node is dead, and greys it, which is the honest picture.

```ts
/** What the panel draws at one moment. A plain value, so the history and milestone 4 build the same shape. */
export interface PanelView {
  /** Railway time, ms from the timetable's time 0, and the rate it's moving at. */
  readonly at: number;
  readonly rate: number;
  readonly live: boolean;
  readonly sections: Readonly<Record<SectionId, SectionView>>; // the area's indication and lock, and the truth beside them
  readonly points: Readonly<Record<PointsId, PointsView>>;
  readonly signals: Readonly<Record<SignalId, SignalView>>; // the lamp, and what the area commanded
  readonly trains: readonly TrainView[]; // headcode, where it is, speed, end of authority, radio cut
  readonly areas: Readonly<Record<AreaId, { readonly node: string | null }>>; // null: no interlocking running
  readonly nodes: readonly { readonly name: string; readonly alive: boolean }[];
  readonly dispatcher: { readonly on: boolean; readonly node: string | null };
  readonly incidents: readonly Incident[];
}
```

The panel draws what the control system knows, and the trains as the plant has them. A section lit red is one the interlocking believes occupied. A failed track circuit flashes, so the visitor can see the interlocking believe something the plant says isn't so, and that it errs to the safe side.

### A timetable that repeats

Milestone 2 left this for the site. A timetable may say `"repeatsEvery": 3600`, in seconds:

- **Each cycle is the timetable again,** started `repeatsEvery` after the one before, with each train's id suffixed by its cycle, `u1_2`, since a train that has left the railway never comes back (milestone 2, T8). Headcodes repeat, as they do on a real railway from one day to the next.
- **The checks:** every train's last working leaves the railway at an edge, so a cycle leaves nothing behind, and every working starts before `repeatsEvery`.
- **A late cycle doesn't stop the next one.** Its trains are placed at the edge once their section is clear, as milestone 2's are, and the dispatcher takes them in timetable order.
- The dispatcher keys each working by its cycle, `1T01@2`, in its journal and its claims.
- `timetables/network-hour.json` gets `repeatsEvery`, if it already leaves the railway empty, and the site runs it.

### Track circuits that fail

A visitor fails a track circuit, and the interlocking must see a section occupied that isn't:

- `failTrackCircuit(section, failed)` on `Plant`, a plant input like `cutRadio`. While it's failed, the field reports the section occupied, whatever is on it. The truth isn't touched, which is how it differs from `occupyByHand`, and the record has a `trackCircuit` entry for each failure and repair.
- **It fails to the safe side**, as any field object does ([0010](decisions/0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)): a route over it is set but held at danger, one that must move points in it is refused `pointsOccupied`, a cleared route over it drops its signal to danger and moves to `releasing`, and a train held behind it waits. Nothing in the interlocking changes for this.
- **A train already on its way** keeps the authority it holds, and runs over the failed section, which is in fact clear. Shortening authority for an occupation ahead of a train is milestone 5's (open question 6).
- On repair the section reports clear, routes left `releasing` release by milestone 1's rules or the dispatcher's tidying ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)), and the railway runs on.

### Trains stranded by a fault

Milestone 2 found that a train whose computer was away for longer than its authority, or whose radio was cut that long, can brake to a stand between berths. Its area lets the authority lapse and forgets it, and it can't register again, since a train registers only from a berth: its head in the section right behind a signal. Decision 0011 left it for a signaller to move by hand. On the site that's a train stuck for good after a visitor cuts its radio for two minutes, which breaks the outcome.

**An area registers a train anywhere on a signal's approach** ([0011](decisions/0011-movement-authority-is-a-lease.md)). The approach is the run of sections behind a signal, back to the signal before it, a crossing, the area's edge, or points the walk back would have to choose a leg at. It runs back through points from a leg to the toe. A train the area doesn't know, reporting with its head on an approach, facing the signal, is registered if:

1. its head's section is known occupied, and no other train's authority covers it, as at a berth;
2. every section between its head's section and the signal is known clear;
3. none of those sections is locked, except by a route the train is already in: one whose entrance signal is behind it, through which no train holds authority;
4. every set of points between its head and the signal is detected in the position the approach runs through them.

It's given authority to the signal, over those sections, and the area locks them for it, as a route's are, until its tail has passed the signal, so no route can be set over them, or move points in them, meanwhile. Any such route is refused `heldByTrain`. It journals `trainRegistered` with the approach's sections. Then it runs up to the signal and stands there, as a train registered at a berth does, and the dispatcher sets its route on.

These are the berth's own checks, extended over track the interlocking can see is clear, so it trusts nothing more than milestone 2 did: occupancy and the train's report agree. A signaller could add only a look out of the window, which this railway doesn't have. Real railways would send the train on at caution past signals at danger, which is open question 4.

### The panel

React and SVG, in `site/src/panel/`, drawn from the layout's grid coordinates, as the dev view is, the whole network at once ([0007](decisions/0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)). An original look, not any real railway's panel:

- **A dark panel with track in dim grey.** A section locked in a route is lit white, one the interlocking believes occupied is red, and one whose state it doesn't know is amber. A failed track circuit flashes red. A section the plant has a train on but the interlocking shows clear, which milestone 5 makes possible, is drawn with the train regardless, so the lie shows.
- **Points** are drawn lying where the plant has them, with the leg they're set for lit and a lock mark while a route holds them, and a flash while they move.
- **Signals** show their lamp, red or green, at the joint they stand at, with the label from the layout. A signal the area commanded to proceed whose lamp has dropped to danger, because the area went quiet, gets a ring, as on the dev view.
- **Trains** are a box on the track with the headcode in it, and a line ahead of it to the end of authority its cab displays. A train whose radio is cut has a struck-through aerial mark, and one standing still with no authority is outlined.
- **Areas** are named in the margin, with the node that holds each, and greyed when no interlocking is running for them.
- **Above the panel:** the clock, the speed control, the dispatcher on or off, the seed, and the nodes, each with kill and start buttons. **Below:** the timeline. **Beside:** the log, and Backstage when it's open.
- **Hovering** a section, signal, points or train says in words what the panel shows, so a visitor needn't know the colours. The how-it-works page has the key.

The panel takes a `PanelView` and the layout and draws them, with no state of its own beyond what's being picked or hovered. So live views and views from the timeline draw the same way, and a component test draws hand-written views.

### Working the panel

- **Setting a route:** click an entrance signal, then an exit signal. Each signal that has a route from the entrance lights as a candidate. Where two routes join the same pair, by different points, the panel offers both. Escape, or a click elsewhere, drops the entrance.
- **Cancelling:** click the entrance signal of a set route, and confirm in the popover, which names the route.
- **The keyboard:** signals are focusable in the panel's order, and Enter picks one, so routes can be set without a mouse.
- **The log** tells each request and its reply in words: set, refused and why (`conflict` with the route it conflicts with, `pointsOccupied` with the points, `heldByTrain` with the train and section, and the rest), cancelled, and approach locked with how long. Beside the signaller's, it tells the dispatcher's refusals, faults started and cleared, nodes killed and started, and each area's failover.
- **The dispatcher and the signaller.** With the dispatcher on, the signaller can still set routes. The dispatcher cancels a cleared route no train's authority reaches, as it does now ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)), and the log says it did, so a visitor who sets a route for no train sees why it went. With it off, routes stay as set, and trains wait at their first signal until the visitor routes them.

### Faults on the panel

| Control | What it does | What the visitor sees |
| --- | --- | --- |
| Kill a node, start a node | `killNode` and `startNode`, as milestone 2's | The node's areas grey, their signals drop to danger, trains brake within their authority, then the areas come back on the other nodes and the trains carry on |
| Cut a train's radio, restore it | `cutRadio`, from the train's popover | The train brakes to a stand before its deadline. Restored, it registers again, from its berth or its approach, and carries on |
| Fail a track circuit, repair it | `failTrackCircuit`, from the section's popover | The section flashes, routes over it are refused and trains wait behind it. Repaired, the railway runs on |

Killing two of the three nodes leaves the plant's member and one node: exactly half of four members, which Troupe settles by its tie rule, the side holding the first seed that's a member (Troupe's 0042). The plant's member is the first of the seeds `createNetwork` names, so the survivors keep the cluster and run every area on the one node left, and the log says so (T6). The last node can't be killed: alone, the plant's member would down itself.

### The timeline

The worker keeps the last hour of railway time, and draws a view of any moment in it on request:

- **What it keeps:** the plant's record, which already holds every discrete change; each train's position and speed, sampled every second of railway time; each area's and the dispatcher's state folded from its journal, as a checkpoint every minute of railway time; the shard store's holders whenever they change; and the log.
- **A view at time `t`** is the plant's discrete state replayed from the record to `t`, the trains as last sampled at or before `t`, each journal folded from its last checkpoint before `t`, and the holders then. Built by the same function as the live view, from the same parts, so the two can't drift: a test checks that the view from history at every sampled time equals the live view captured then.
- **Scrubbing pauses the run.** Dragging the timeline asks the worker for views and draws them, marked as the past. "Back to live" resumes at the speed before. Scrubbing never rewinds the railway, which only replaying from a seed and script could do (milestone 4).
- **The timeline marks** each fault and its clearing, each node killed and started, each route refused, and any incident, and a click on a mark scrubs to it.
- **Older than an hour** is dropped, keeping the checkpoints needed to fold from. T7 measures what an hour costs in memory.

### Backstage beside the panel

Backstage shows the cluster from inside: its actors, their mailboxes, state and journals ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)). Its frames are JSON, so they cross the worker's boundary as they come (Troupe's 0021 and 0045):

- **In the worker,** a `backstage(system)` source for the system the page is inspecting, and only that one, since a source turns message events on (Troupe's 0020), which costs. Its frames go to the page as `{ type: 'backstage', frame }`, and its requests come back and are answered by the source.
- **On the page,** a `BackstageClient` over the worker, and `mountBackstage` beside the panel. A picker chooses which system: `node-1` to `node-3`, and `plant`. A killed node's Backstage says the node is dead. A node started again is a new system, so it's a new client, and Backstage starts over from its `hello`.
- **The selection is linked both ways.** Clicking an area or a train on the panel picks the node that holds it and selects its entity's actor in Backstage's tree. Selecting an area's or a train's entity in Backstage highlights it on the panel. The path of an entity's actor is read from the `hello`'s actors, under `/system/sharding`.
- **`explain`** adds a sentence per panel saying what Signal Box puts there: areas journal what they know and decided, trains' computers keep nothing, the plant's member hosts the field, cabs and radios.
- **It's closed by default,** and opening it is a click. Backstage's UI is about 82 KB gzipped (Troupe's 0045), so the page loads it only when it's opened.

### The demo site

- **Two pages:** the panel at `/`, and `/how-it-works/`, a short page for a reader who has never seen a signal box: the plant and the control system kept apart, routes and locking, movement authority as a lease and why it parallels Troupe's own leases, what happens when a node dies, and the glossary. Its words come from the README and the decision records, and it links to both on GitHub.
- **Deploy** the portfolio's way: `npm run deploy` runs `scripts/deploy.sh`, which builds the site, syncs it to `s3://kylewillett.com/signal-box/` in `us-east-1`, and invalidates its own CloudFront distribution, which serves `signalbox.kylewillett.com` at its root. `CLOUDFRONT_DISTRIBUTION_ID` is in a gitignored `scripts/deploy.config.local`. Set up with `/add-s3-deploy`.
- **PostHog,** lazy-loaded so it doesn't hold up the first render, with the initial pageview, set up with `/add-posthog`. Beside pageviews, a few events with no personal data: a route set by hand, a fault started, Backstage opened, the timeline scrubbed.
- **Small screens.** The panel needs a wide screen and a pointer. Below that, the panel page shows a notice and a link to the how-it-works page, which reads on a phone (open question 7).
- **The README** gets the site's link and a screenshot at the top, and `npm run site`, `site:build`, `test:e2e` and `deploy` under Develop.

## Tasks

Do these in order. Each one ends with passing tests.

| Task | Status | Commit |
| --- | --- | --- |
| T1. The live run in a worker | Done | 6d8762f |
| T2. A timetable that repeats | Done | b1b7c7e |
| T3. Track circuits that fail, and trains stranded by a fault | Done | 7ab75d2 |
| T4. The panel | Done | 61fcce6 |
| T5. Working the panel | Done | 0bf7e06 |
| T6. Faults on the panel | Done | 5edb22e |
| T7. The timeline | Done | 80ca08d |
| T8. Backstage beside the panel | Done | 29122af |
| T9. The demo site | Done | 36c4543 |

### T1. The live run in a worker

Before the panel, prove the network runs in a browser's worker, which decision 0008 has waited on. Troupe's Rehearsal page already runs Troupe's core in a worker (Troupe's 0044), so this proves Signal Box's sim, and the build, rather than Troupe.

- `src/worker/`: `createLiveRun`, pacing, speed and pause, commands queued between due times, the script, the protocol, and a first `PanelView` with the plant's part only
- `site/`: Vite, the worker's shell, and a bare page that starts the run and prints the clock and each train's headcode and speed
- Playwright, with Chromium, and `npm run test:e2e`
- Measure the fastest rate the worker keeps up in Chromium, on network-hour, and set the speeds from it
- Decision record 0016, Proposed

**Done when** tests cover:

- [x] In Node, under Vitest, a run paced from a fake real clock moves the railway by real time × speed, caps a long gap at 250 ms, and doesn't move at all while paused.
- [x] One seed and script, run with paces of 16 ms, 33 ms, a mix, and 250 ms, gives the same plant record, entry for entry, and another seed doesn't.
- [x] Every message across the protocol is a JSON value.
- [x] In Chromium, the built page starts the run in a worker, the clock moves, trains run, and a pause stops the clock.
- [x] The page's main chunk contains no Troupe core, no Zod and no simulation.

### T2. A timetable that repeats

- `src/timetable/`: `repeatsEvery`, its checks, and `npm run schema`
- The sim places each cycle's trains, suffixed by their cycle, and the dispatcher keys workings by cycle
- `network-hour.json` repeats
- Measure the worker's memory over six hours of railway time, the plant's record and the journals, at the default speed (open question 5)
- Update 0005

**Done when** tests cover, on the demo network in one process:

- [x] Each new check rejects a timetable that breaks it, with a message naming the working.
- [x] Network-hour runs three cycles, every train of each calls where it should, and the plant records no incident.
- [x] A first cycle held late, by stopping the dispatcher for ten minutes, doesn't stop the second, and both end.

What T2 found and decided:

- **Cycle 1 keeps the file's ids,** `u1` and `1T01`, and only cycles from 2 on are suffixed, so milestone 2's tests, the example and the worker read as they did.
- **A train whose first working stands at a signal,** such as `2W00` in platform 2, appears there in each later cycle once the cycle has begun and its section is clear.
- **The dispatcher's state keeps only the cycles still running.** It journals `cycleEnded` once every working of the oldest open cycle has ended, and the fold lets that cycle's workings go. Its `trains` option became a function, since the trains of a repeating timetable are never all known.
- **`SL1` was listed too short** in `network.json`. Down trains leave it over the junction's track, `J_T5` to `J_T2`, which up trains use too. The late cycle deadlocked on it, so it now runs from `J_T2` to `L_T3` ([0005](decisions/0005-layouts-are-data.md)).
- **Runs that wait for the railway to empty,** milestone 2's outcome and its example, run network-hour once, with `onceThrough`.

### T3. Track circuits that fail, and trains stranded by a fault

- `src/plant/`: `failTrackCircuit`, the field's report while failed, and the record's `trackCircuit` entries
- `src/interlocking/`: registering on a signal's approach, its locks, and `trainRegistered` with the approach's sections
- Bump `AREA_SNAPSHOT_VERSION`
- Update 0010 and 0011

**Done when** tests cover:

- [x] A failed track circuit is reported occupied with nothing on it, the truth is unchanged, and each failure and repair is in the record.
- [x] A route over a failed section is held at danger, or refused `pointsOccupied` if it must move points there, a cleared route over one drops its signal, and after repair both set again.
- [x] A train stranded between berths, by cutting its radio for longer than `ttlMs`, registers on its approach once restored, runs to the signal, and carries on, with no incident.
- [x] A train isn't registered on an approach with a section ahead of it occupied or unknown, or locked by another route, and no route is set over the sections such a train holds while it holds them.
- [x] On network-hour on three nodes, two nodes killed for two minutes and started again, every train of the hour still ends its working.

What T3 found and decided:

- **A failed section doesn't refuse a route by itself.** The interlocking sets a route over an occupied section and holds its signal at danger, as milestone 1 does for any occupation. It refuses only a route that must move points in it, `pointsOccupied`. The spec had said `occupied`, a refusal that doesn't exist, and now says what the interlocking does.
- **`failTrackCircuit` is in the worker's commands now,** with a `trackCircuit` line in the log, so T6 only adds the panel's control.
- **Two nodes killed for two minutes strands nothing.** The plant's member and node-3 are half the cluster, and keep it by Troupe's tie rule, so every area fails over to node-3 within seconds. To strand a train for real, a second run uses leases of 90 s and kills the node holding a running train's computer for five minutes. It found two things, both fixed:
  - Train `u1` stood with its head in `J_T3`, the toe of `J_P1`, and approaches stopped at points, so it never registered again. Approaches now run back through points from a leg to the toe, and a train registers there only with the points detected in the position its way needs. Its lock on their section keeps any route from moving them.
  - The dispatcher ended `2W02` when its train's authority lapsed, since no area knew the train, and took that to mean it had left the railway. A working that leaves is now `leaving` once its last route is set or its authority runs off the railway, and ends only after that ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)).
- **Not every stranded train can register.** One standing on a crossing, short of trailing points with its head on a leg, or on a route to the end of the track, has no signal's approach to register on, and stays until a signaller can move it ([0011](decisions/0011-movement-authority-is-a-lease.md)). Berth registration is unchanged: no lock check, and no train lock.

### T4. The panel

- `src/worker/`: the whole `PanelView`, from the plant, the journals folded with `onEvent` and `statusOf`, and the shard store
- `site/src/panel/`: the panel's components and look, the clock, the speed control and the node list
- Move the dev view's route picking and refusal text to `site/src/panel/`, and import them from `dev/`
- Decision record 0017, Proposed. Move 0007 to Accepted.

**Done when** tests cover:

- [x] The view's interlocking part, folded from the journals, equals `statusOf` each area's live state, at every pace of a run.
- [x] The view says which node holds each area and train, as the area's own status says, and none for an area whose node is dead, until it fails over.
- [x] Building views asks no entity anything: a run with views built at every pace has the same plant record as one with none.
- [x] Component tests draw hand-written views: each section state, points moving and locked, a dropped lamp, a train with its authority and its radio cut, and a greyed area.
- [x] In Chromium, the panel draws the whole network running the timetable.

### T5. Working the panel

- Setting by entrance then exit, the candidates, a choice of two routes, cancelling, and the keyboard
- The log, with the signaller's replies, the dispatcher's refusals, and the dispatcher's cancels
- The dispatcher on or off

**Done when** tests cover:

- [x] In Chromium, with the dispatcher off, a route set by clicking two signals clears, a conflicting one is refused with the log naming the conflict, and cancelling the first lets the second set.
- [x] A route can be set and cancelled from the keyboard alone.
- [x] With the dispatcher on, a route the visitor sets for no train is cancelled by the dispatcher, and the log says so.
- [x] Hovering each kind of object says in words what the panel shows.

What T5 found and decided:

- **The dispatcher's lines come from its log, under names it exports** (open question 3). `DISPATCHER_LOG` names the two messages, a route refused and a route cancelled, and the live run wraps the logger it hands the network to hear them. The dispatcher says a refusal on every poll while it keeps asking, so the worker tells a line again only once it has gone unsaid for 5 s of railway time. Journaling them instead would have added events and state to the dispatcher only to say each once.
- **Approach locking is read from the area's journal.** A `routeCancelled` event with `approachLocked` is logged as approach locked for up to the area's approach release time, at the time the area journaled it, whoever asked for the cancel.
- **The dispatcher's switch shows what was asked until its journal agrees.** The view reads the dispatcher from its journal, and paused, or before the cluster is up, the dispatcher hasn't started, so a click wouldn't otherwise move the switch.
- **A route to the end of the track** has a target at the end, drawn only while it's a candidate, so the panel stays clean the rest of the time. Where two routes join the same pair, the popover names each by the points it sets differently.
- **The panel, worked, is a group, not an image,** since an image's children, its signal buttons among them, are hidden from assistive technology. Signals and points have hit areas wider than their lamp and their joint, which Chromium's clicks found: the middle of a signal, between its lamp and its label, was empty.
- **The words below the panel follow the view.** What's hovered or focused is kept by its key, so the words change as the railway does underneath, and focusing says what hovering does.
- **Milestone 2's example doesn't hear the dispatcher's refusals,** as open question 3 said it did. The worker is the first to.
- **The log showed the dispatcher cancelling every boundary route a train has just crossed** (open question 10). It no longer does.

### T6. Faults on the panel

- Kill and start per node, cut and restore from a train's popover, fail and repair from a section's
- The faults drawn: greyed areas, rings on dropped lamps, the flashing section, the cut aerial
- The log's failover lines, from the shard store's holders

**Done when** tests cover, in Chromium on the built site:

- [x] Killing a node greys its areas and drops their signals, and they come back on another node, with the log saying where.
- [x] A train whose radio is cut stops, and restored, starts again, at a berth and between berths.
- [x] A failed track circuit flashes and holds the trains behind it, and repaired, they go on.
- [x] After each, the run carries on, and the plant records no incident.

What T6 found and decided:

- **The last node running can't be killed.** With every node dead, the plant's member is a side of one, which never keeps the cluster (Troupe's 0042), so it downs itself, and the field, the cabs and the radios go with it. Started again, a node never brought the areas back within a minute. The plant is never killed, so the worker refuses that kill with the reason, and the panel disables the last node's Kill button and says why.
- **Two nodes killed always leave the cluster on the third.** The plant's member is the first seed, so its side keeps the cluster: by majority once the first dead node is downed, or by the tie rule if both go at once. The second kill's line says so, and the failover lines show everything moving to the one node left.
- **Failover lines come from the shard store's holders,** read with the view: an area's interlocking or the dispatcher going down with its node, failing over to another, or moving between live nodes, which is the cluster handing what a restarted node ran back to it. Until a node has been killed or started, the cluster is still placing what it runs as the nodes join (seed 1 moves the single line from node-1 to node-2 at 3 s), and the log doesn't tell it. Trains' computers aren't told: up to nine of them move with each kill, and each train's hover and the node list say where they run.
- **A fault's popover stays where it opened.** One that followed its train was a moving target, for a visitor's pointer and Chromium's alike.
- **Sections take faults by a click only.** Their hit lines are under the points and signals, so they'd come before the 25 signals in the tab order, all 47 of them. Trains come last, so they take the focus, and Enter opens their radio's popover. Section faults from the keyboard wait for a better way to move between parts of the drawing than Tab.
- **The page says whether the plant has recorded an incident,** above the panel, so the Chromium tests can check it. Drawing an incident where it happened, and stopping the clock there, is the timeline's (T7).
- **A radio line names the train by its headcode,** as the panel labels it, not its id with its cycle.

### T7. The timeline

- `src/worker/`: the history, its checkpoints, `viewAt`, and dropping what's older than an hour
- `site/src/panel/`: the timeline, its marks, scrubbing and back to live
- Measure an hour's history in memory (open question 5)

**Done when** tests cover:

- [x] The view from history at every sampled time of a run, faults and kills included, equals the live view captured then.
- [x] Scrubbing pauses the run, and back to live resumes it at its speed, with the railway where it was.
- [x] A view older than an hour isn't kept, and the next oldest is still right.
- [x] In Chromium, clicking a mark draws the panel at that moment.

What T7 found and decided:

- **A view from history stands still.** It's the live view captured at that moment, marked `live: false`, at rate 0 and speed 0, since looking back pauses the run. The test compares everything else.
- **The worker pauses for the timeline, not the page.** `viewAt` sets the speed to 0 and keeps the speed it had, and a new message, `live`, resumes at it. A speed picked while looking back goes back to live at that speed. So the Node tests cover pausing and resuming, and the page only sends what the visitor did.
- **A fault's line is told when the plant records it.** A track circuit fails, or a radio is cut, at the plant's next tick, up to 100 ms after the command lands. With the line told when the command landed, its mark was the moment just before the fault showed, and clicking it showed nothing wrong. Now the line comes from the plant's record, so the mark shows the fault. While the run is paused, the fault waits for the railway to move, and its line waits with it. A node kill or start is put in the history the moment it lands, since its areas run nowhere from then, and the holders are only read with the next view.
- **Samples sit on whole seconds of the run's clock,** and a pace's slices end on them. With views off, nothing is kept, and `viewAt` is answered in the log.
- **An incident stops the clock** within a second of railway time of when it happened, is drawn on the panel where it happened (its section, its points, its signal, or the train), and has a line in the log and a mark on the timeline. The view's incidents now carry railway time, as the log does. It moves again when the visitor picks a speed.
- **The panel in the past is read only**: no routes, no faults, no Kill or Start, with a dashed outline, and the clock showing the moment drawn.
- **The page keeps the marks apart from the log,** which keeps only its last 200 lines: an hour of the dispatcher's refusals would push older marks out.
- **A long visit starts a fresh run** after 100 hours of railway time, at the same speed, on a seed drawn from the last one's, and the log says so (open question 5).
- **Not done:** the log as it stood at the moment scrubbed to. The log keeps showing everything, and only the marks follow the span.

### T8. Backstage beside the panel

- The worker's Backstage bridge: one source at a time, its frames out and its requests in
- The page's client, `mountBackstage`, the system picker, `explain`, loading Backstage's UI only once opened
- The selection, both ways

**Done when** tests cover:

- [x] In Node, a client over the protocol gives the same frames and answers as the source itself.
- [x] In Chromium, Backstage opens beside the panel and shows each node's actor tree, a killed node says it's dead, and one started again starts over.
- [x] Clicking an area on the panel selects its entity in Backstage, on the node that holds it, and selecting a train's entity in Backstage highlights the train.
- [x] Before it's opened, Backstage's UI isn't loaded.
- [x] No animation frame takes 50 ms or more with the network at top speed and Backstage open, as Troupe's `e2e/frames.spec.ts` measures it. Move 0008 to Accepted with the numbers.

What T8 found and decided:

- **The protocol.** The page sends `connect`, `disconnect` and numbered `request`s, and the worker sends a connection's `frames`, `dead` and `answer`s ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)). `ready` gains `systems`, the nodes then `plant`, for the picker. Troupe's `Frame`, `BackstageRequest` and `BackstageResponse` types are re-exported from `signal-box`, and the page may `import type` from `@kylewillett/troupe/backstage` as well, never a value: the fence test plants both.
- **Frames go once a pace.** The bridge gathers each connection's frames and posts them at the end of the pace, so at 256× it's one message a pace, not one an event. A `hello` goes at once, so the page doesn't wait a pace for it.
- **A connection follows its system by name,** as festival night's node client does, rather than the page making a new client for each start. A killed node's source is closed and the page told once that it's dead, and Backstage keeps showing it as it last was, under a notice. When the node starts again, or a fresh run begins, the same connection gets a new `hello`, which Backstage already takes for a new system (Troupe's 0045). A new pick in the picker is a new client.
- **Backstage only watches, so it isn't in the script.** A test runs a seed and script with Backstage switching between every system and asking for every actor's state and journal, and gets the same plant record as without it ([0016](decisions/0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)).
- **The panel finds an entity's actor from the frames,** at `/system/sharding/<type>/<shard>/<id>`: the client keeps the paths from each `hello` and the `spawned` and `stopped` events since. Clicking an area's name in the margin, or a train, picks the node that holds it, from the view, and asks for its entity, which is selected once that node's `hello` has come. A train's click still opens its radio popover too. An area or train with nothing running says so in the log.
- **Under the panel, not beside it.** The network is wide and short, so beside Backstage the panel was too small to read. With Backstage open, the panel keeps the full width, and Backstage sits under it, beside the nodes and the log, scrolling in its own height.
- **The frame budget holds at 256×** with Backstage on the junction's node and its interlocking selected: no frame of 50 ms or more, and the worker kept 255× to 256× in every second of three runs ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)). Nothing needed raising with Troupe.
- **On CI, the budget allows 1 frame in 100, and no stall** (2026-12-13, after the milestone). GitHub's runner failed the test twice on commits that drew nothing new: 6 frames of 50 to 65 ms, then one of 59 ms, passing on a rerun, with the worker at a median of 127× to 242× across runs where the M5 keeps 256×. The load is Backstage's: with it closed, the page has no long frame even with its main thread slowed 10×. Open at 256×, it takes in about 1,100 of the node's events each pace, 0.6 ms to deserialize and 0.3 ms to apply on the M5, and redraws its tree, details and timeline each frame. Those are short tasks, never one long one, so the page fails at a cliff: frames stay short until the work no longer fits, and then most are long. Two cheaper crossings changed nothing: drawing only the latest view once a frame (views cost 0.05 ms each), and sending each pace's events as one JSON string (about 360 KB, which costs as much to parse). On the M5, with Chromium's CPU throttling slowing the main thread, three runs each gave no long frame at 4.5×, 3 to 6 in 15 s at 5×, and about 50 at 6×. So the test now allows at most 1 frame in 100 drawn to reach 50 ms, which on the M5 fails two of the three runs at 5× and all of them at 6×, as sensitive as the rule of none, and no frame of 100 ms or more. It also runs alone, in a `frames` project that waits for the rest: with Playwright's two workers on the runner's four cores, it had been timing frames beside a fault test's railway in a second browser. The reasoning is in `e2e/frames.spec.ts`. To run it on its own, `npx playwright test --project=frames --no-deps`.
- **Troupe 1.8.0 moved the cliff** (2026-12-14, after the milestone). Raised with Troupe, its 0058 added `coalesceFrames()`, which keeps each actor's last few messages and its deepest and counts the rest, and redraws the selected actor's panels at most four times a second. The worker's bridge coalesces each pace's frames with it, so at 256× a pace carries about 94 frames instead of about 1,100. On the M5, three runs each with the main thread throttled gave no long frame at 6×, 0 to 1 at 8×, 3 to 13 at 9× and 5 to 11 at 10×, against 3 to 6 at 5× before. The 1-in-100 rule stays, since a busy machine can still stretch the odd frame, and it now fails two of three runs at 9× and all at 10×. `site/src/panel/backstage-client.test.ts` now checks the page's client against the source's frames coalesced a pace at a time.
- **Not done:** selecting the dispatcher's entity in Backstage marks nothing on the panel, since the spec names only areas and trains.

### T9. The demo site

- `/how-it-works/`, the small-screen notice, and the README
- `npm run deploy` with `/add-s3-deploy`, and PostHog with `/add-posthog`
- A CI job that builds the site and runs `test:e2e` in Chromium
- Records 0011, 0014, 0016 and 0017 move to Accepted with their evidence, or stay Proposed with the milestone that will prove them

**Done when:**

- [x] `npm run deploy` publishes the site, and `signalbox.kylewillett.com` runs the timetable with every control working.
- [x] PostHog records the first pageview, and loads after the first render.
- [x] The how-it-works page reads on a phone, and the panel page there shows the notice.
- [x] The README's commands work as written.

What T9 found and decided:

- **PostHog never loads under automation,** as on Steadfast's site, rather than e2e building with a fake key and catching its requests. `navigator.webdriver` is set under Playwright, so neither the local suite nor `npm run test:e2e:live` against the deployed site counts a visit, and nothing in the tests leaves the site. `site/src/analytics.test.ts` checks the rest in Node: nothing without a key or under automation, posthog-js loaded only after the next frame, once the page is idle, with the pageview on, and the panel's events kept until it has loaded. `e2e/site.spec.ts` checks the built pages: PostHog isn't among either page's scripts or preloads, the chunk both share imports it dynamically, and the deployed build carries the key. `e2e/bundle.spec.ts` checks posthog-js is a chunk of its own. The four events are `route_set`, `fault_started`, `backstage_opened` and `timeline_scrubbed`, once a drag, and name only routes, nodes, trains and sections.
- **The notice is gated in script,** on `(max-width: 1024px), (hover: none) and (pointer: coarse)`, so on a phone the panel never renders and the worker never starts. `e2e/phone.spec.ts`, in a `phone` project at 375 × 812 with touch, checks that, and that the how-it-works page is no wider than the screen, with its text at 16 px or more.
- **The how-it-works page is plain HTML,** with no React and none of the panel (`e2e/bundle.spec.ts`), and its key uses the panel's own colours, from `site/src/tokens.css`. Folder URLs such as `/how-it-works/` are served by rate-limiter's CloudFront Function, shared with Troupe's and Steadfast's sites ([DEPLOY.md](../DEPLOY.md)).
- **PostHog waits a frame, then for the page to be idle.** On the first deploy it waited only for the idle callback, and on the deployed site its chunk was requested at 315 ms, 5 ms before the first contentful paint, in the same task as the first render's frame. It now waits for the next animation frame first, so the first render's frame is committed before the chunk is asked for. On the deployed how-it-works page, in Chromium with the page visible, the chunk was asked for at 258 ms, after DOMContentLoaded at 242 ms and a frame later, and the first paint is timed at 304 ms, which Chromium stamps when the compositor presents the frame. So PostHog never holds up the first render, though its request can start before the paint is presented. The pageview went to `us.i.posthog.com/e/` about 200 ms after the page loaded, from a browser not under automation.
- **CI's first e2e run found a race in `e2e/backstage.spec.ts`.** On seed 1, the cluster places every area on `node-1` as it starts, and spreads them once all three nodes have joined, the single line moving to `node-2` at 07:00:03. On GitHub's runner the test read the area's node before the move and clicked after it, so Backstage rightly opened on `node-2`. The test now waits until 07:00:10 before it reads the holder. The same run had the worker at 110× to 154× when asked for 256×, against 255× to 256× on an Apple M5 Pro. The railway ran slower than asked, not in jumps, and no frame took 50 ms, as [0016](decisions/0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md) intends.
- **The live site runs the same e2e suite.** With `E2E_BASE_URL`, as `npm run test:e2e:live` sets it, Playwright serves nothing and drives the deployed site, except `e2e/bundle.spec.ts`, which reads the local build's chunk list. After the deploy, all 20 of the rest passed against `signalbox.kylewillett.com` (2026-12-13), the frame budget at 256× with Backstage open among them, with the worker at 254.7× to 256×.

## Definition of done

- [x] T1 to T9 are complete.
- [x] `npm run lint`, `typecheck`, `test`, `coverage`, `build` and `test:e2e` all pass, locally and in CI.
- [x] Line coverage is at least 90% for `src/`.
- [x] `src/` builds with no Node or DOM types, imports no Node built-ins, and reads no time or chance except through what it's handed. The worker's globals are touched only in `site/src/worker.ts`.
- [x] `plant/` and the control system's folders never import each other, and the page imports only types from `signal-box`.
- [x] The site is live at `signalbox.kylewillett.com`.
- [x] Records 0016 and 0017 are written, and 0007 and 0008 are Accepted.

## Decision records

| Record | Proved by |
| --- | --- |
| 0016. The demo's railway runs on virtual time in the worker, paced from real time, so pausing pauses the railway, and a run is its seed and its script | T1, and T8's frame budget |
| 0017. The panel is drawn from what the railway recorded, the plant, the journals and the shard store, never by asking the control system, and live and past views are built by one function | T4 and T7 |

Updates: 0005 (timetables may repeat), 0007 (Accepted: the panel draws the whole network), 0008 (Accepted: the network runs in a worker within the frame budget), 0010 (a track circuit fails to occupied), 0011 (a train registers anywhere on a signal's approach, so a stranded train needs no signaller), 0014 (the signaller beside the dispatcher).

## Open questions

1. **Backstage on four systems.** The cluster is four systems in one worker, and Backstage inspects one at a time, as festival night's page does. That's fine for the demo. If a visitor would rather see the cluster as one, that's an ask of Troupe, not something to build here.
2. **The dispatcher's failover pause.** Milestone 2's open question 4: the dispatcher is an entity with a fixed id, so when its node dies, routes stop being set for as long as an area's failover, about 10 s on Troupe's defaults. T6 watches it on the panel. If it looks wrong, raise a cluster singleton with Troupe. **Watched in T6:** on seed 1, with node-2 killed at 5 min, the dispatcher was back on node-3 9 to 10 s later, within a second of the single line's interlocking on node-1. The log shows the gap, and it reads as part of the failover, not a fault of its own, so nothing is raised with Troupe.
3. **The dispatcher's refusals come from its log.** The worker hears them through the logger. A logger is an observer, so it doesn't break the script, but it's a weak contract. If T5 finds it awkward, make holding part of the dispatcher's state, folded from its journal, so the view reads it like everything else. **Settled in T5:** the logger, with the two messages named by `DISPATCHER_LOG`, so the contract is a name the dispatcher exports rather than a string the worker copies, and the worker tells each line once while it repeats ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). T7's timeline keeps the log, so it keeps these lines too.
4. **Moves on sight.** Real railways move a train past a signal at danger, or through a failed track circuit, with the driver going at caution, able to stop short of anything they see. Signal Box's trains have no driver, and the plant's lineside driver reads lamps, not trains. Registering on the approach covers what the site's faults strand. A move on sight would need the plant to model a driver who sees obstructions, and an authority the interlocking grants without knowing the line is clear. Not planned unless milestone 4 or 5 strands a train this can't reach.
5. **Memory over a long visit.** The plant's record, the in-memory journals and the shard store grow with the run, and the timeline adds an hour of samples. Milestone 2 measured about 280 to 360 events per area per train-hour. T2 and T7 measure the worker's heap over six hours of railway time. If it grows past what a tab should hold, about 200 MB, the site starts a fresh run with a new seed after some hours, and says so.

   **T2 measured it** with `npm run measure:memory`: the live run headless in Node 26 on an Apple M5 Pro, network-hour repeating, at 4×, seed 1, with the heap read after a full collection each hour of railway time. The heap grows steadily by about 1.2 MB an hour, from 14.5 MB at the start to 22.1 MB after six hours. Each hour adds about 1,430 entries to the plant's record, about 500, 650 and 370 events to the three areas' journals, and 116 to the dispatcher's. Every cycle adds the same. At that rate 200 MB is about 150 hours of railway time: about 37 hours of a visit at 4×, but only about 35 minutes at 256×. So a long visit at top speed needs the fresh run, or the journals trimmed behind their snapshots. T7 measures again with the timeline's samples, and decides.

   **T7 measured it again** with the timeline's history, the same way: the heap went from 14.7 MB at the start to 18.7 MB after the first hour and 25.0 MB after six, still about 1.2 MB an hour after the first. The history holds 3,601 samples, 61 checkpoints and 11 to 19 placings each hour, and no more after the first: it costs about 3 MB, once. What grows is the plant's record and the journals, as T2 found. So 200 MB is still about 145 hours of railway time: about 36 hours of a visit at 4×, but about 34 minutes at 256×. **Decided in T7:** a run goes on for 100 hours of railway time, then the worker starts a fresh one at the same speed, on a seed drawn from the last one's, so runs still repeat, and the log says so. The page starts over with the new run: its log, its marks and the timeline. That's about 130 MB at most, 25 hours of a visit at 4× and 23 minutes at 256×. Trimming the journals behind their snapshots would need Troupe to delete events, which it never does, so it isn't done here.
6. **An occupation ahead of a train's authority.** A section ahead of a train that suddenly shows occupied, with the train's authority over it, doesn't shorten that authority. On the site, that's a failed track circuit, which is safe, since the section is clear. With milestone 5's lying track circuits and real obstructions it matters, so milestone 5's spec decides whether the area shortens authority, and how, when it can't be sure the train can stop.
7. **Small screens.** The panel is too dense for a phone, and it needs a pointer to set routes. A notice with the how-it-works page is the floor. A read-only panel, zoomed to one area, is better, and could come in milestone 6 with the 3D close-up, which faces the same question.
8. **Timings on the site.** Troupe's default membership and leases, as the dev view uses, fail over in about 10 s, well inside the 60 s authority, so a single kill strands nothing. T6 checks that on the panel, and that the trains of a killed node visibly stop. **Checked in T6:** an area fails over in 9 to 11 s, and a single kill strands nothing. A killed node's trains don't stop, though: their computers fail over inside the 60 s authority, and each runs on to the end of the authority it had. What the visitor sees stop is the area's signals, which drop to danger with rings. Trains visibly stop when their radio is cut, which is the fault for that.
9. **A long radio cut can deadlock the single line.** Found in T4: on network-hour, seed 9, at 64×, with train `u1`'s radio cut from 150 s to 260 s of virtual time, longer than its 60 s authority, every train stands at a signal from about 905 s on and never moves again. `u1` (1T01) waits at `L_S3` with route `L_S1-L_S3` stuck in `releasing`; `u2` (2W00) waits at `L_S8`, holding the claim on single line `SL2`. Cuts shorter than the authority recover. T3's stranded trains start again on their own, so this looks like the dispatcher's claims, or the route's overlap release, not allowing for a train that lost its authority partway. T6 cuts radios from the panel, so it must be settled by then: reproduce it in a dispatcher test, and fix it where it lies. **Settled after T4:** it lay in the interlocking, not the dispatcher. `u1` stopped at `L_S3` while its radio was cut, and its authority lapsed with `L_S1-L_S3` holding only `L_T5`, its overlap gone. Registered again at `L_S3`, `u1` held no route, so standing there didn't release the route, as it does for a train that holds it, and `u2`'s route the other way was refused as conflicting, every time. A train whose authority ends at a route's exit now releases it the same way ([0011](decisions/0011-movement-authority-is-a-lease.md)), and the run keeps going with no incident.
10. **The dispatcher cancels boundary routes a train has just crossed.** Found in T5, by the log: on network-hour, seed 1, the dispatcher cancels `J_S2-L_S7` at 72 s, half a second after 1T01's tail clears it, then `L_S3-T_S7` and `L_S6-J_S10` the same way. Each is still `releasing` when the area behind lets the train go, so it has nothing in it and no authority through it, which is the rule for a route a train ran through while its area was down ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). The area approach locks it for up to 2 min. Nothing is unsafe, and the log's words are true, but the visitor reads a cancel and an approach lock after every crossing, and the track may be held longer than the area's own release would hold it. Find out whether the area would have released the route a cycle later, and if so, have the dispatcher leave a `releasing` route alone for a cycle or two after the area last knew a train, before T6 puts the faults on the panel that this rule is for. **Settled after T5:** the area would have released each route itself, at the same moment. With the cancel turned off, `J_S2-L_S7` went at 75.6 s by its overlap timer, when the approach locking would have ended, so the cancel cost no capacity, only the two false-looking lines. A `releasing` route that locks no section in its area is waiting only on its overlap's timer, which the area runs from its state and starts again on a restart, so the dispatcher now leaves it alone. The failure the rule is for, a train run through while its area was down, leaves sections locked, so it's still cancelled ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)).
