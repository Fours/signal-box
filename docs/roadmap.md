# Signal Box: roadmap

Signal Box is a railway signalling system that runs on a Troupe cluster. Trains run on a simulated railway, and the cluster is what keeps them apart: it sets routes, locks points, clears signals and grants each train permission to move. Rehearsal then attacks it with node kills, partitions, drifting clocks, lost radio messages and failing track circuits, and checks against the simulated railway itself that no two trains ever meet. Any failure it finds replays exactly from one line, and the demo site plays that line back on the signalling panel so you can watch it happen.

It's a portfolio piece for product engineer roles, and Troupe's second real user after Steadfast. Each milestone should end in something a reviewer can run and see.

Each milestone gets a full spec in `docs/milestone-N.md` when it starts. This page is the plan those specs are written from, so it describes outcomes and scope, not detailed design.

**All seven milestones are done (2026-12-28).** [What was left out](#what-was-left-out) is below.

## Why it exists

Troupe's demos show a counter, a cart and a bank account. Their invariants are about data: one writer, no lost writes. Signal Box puts the same guarantees under something people understand at a glance, where a broken invariant is a collision on screen, not a wrong number.

The angles Signal Box leans into:

1. **Safety you can watch.** The invariants are physical: no two trains in one section, no points moving under a train. A violation is drawn on the panel, not printed in a log.
2. **Authority is a lease.** A train may move only up to the end of its movement authority, and only until the authority expires. If the cluster stops renewing it, the train brakes on its own. This is the same idea that keeps one live instance of each Troupe entity, with the same margin for drifting clocks, and the write-up should make that parallel plain.
3. **Fail-safe by construction.** When something is lost, signals go to red and trains stop. Rehearsal checks that safety holds under every fault, and that the railway gets moving again once the faults end.
4. **Runs in the page.** The whole system, cluster and railway, runs in the browser with no server, as Troupe's and Steadfast's demos do.

## The railway, briefly

These are the terms the code and UI use. The README gets a fuller glossary.

- **Section:** a length of track whose occupancy is detected, by a track circuit or axle counters. The interlocking only knows where trains are through these.
- **Points:** a switch between two tracks. Points may move only when the track over them is clear and no route holds them.
- **Signal:** shows danger (red) or proceed. A signal shows proceed only while a route from it is set and locked, and every section on that route is clear.
- **Route:** a path from an entrance signal to an exit signal. Setting it moves and locks its points, and locks its sections. Two routes that share a section or set points differently conflict, and only one can be set.
- **Overlap:** a short distance past the exit signal that must also be clear and locked, in case a train overruns it.
- **Approach locking:** once a signal has shown proceed, cancelling its route doesn't release the route until the train has stopped or a time has passed.
- **Sectional release:** the sections behind a train are freed as it clears them, so the next route can set sooner.
- **Movement authority:** permission for a train to travel up to a point, the end of authority, until a deadline.
- **SPAD:** a signal passed at danger. **Wrong-side failure:** a failure that makes things less safe, such as a track circuit that shows clear while a train is on it.

## Decisions to make first

These become decision records in milestone 1. Each is a recommendation until its spec settles it.

- **The plant and the control system are kept apart.** The plant is the railway itself: where each train really is, its speed, which way the points really lie, what each lamp shows. The control system (the interlocking, the trains' on-board computers, the dispatcher) knows only what the plant's sensors report and changes it only through the plant's controls. Safety invariants are checked against the plant, never against what the control system believes.
- **An interlocking area is the sharded entity**, not each section. Real railways split a network into areas, each controlled by one interlocking, which exchange messages at their boundaries. A route stays inside one area, so setting it is a single entity's decision, and the distributed part is the handoff between areas. One entity per section would make every route a multi-entity transaction, which Troupe doesn't offer and the railway doesn't need. Trains are entities too, one per train.
- **Every source of time and chance is injected from milestone 1.** The plant, the trains and the interlocking read time only from the scheduler they're handed and draw chance only from a seeded stream, so milestone 4 wires them into Rehearsal rather than rewriting them. This is the rule Troupe followed for its own milestone 5.
- **An app, not a library.** The interlocking is an internal package with a clean boundary, but nothing is published to npm unless a later milestone finds a reason.
- **Layouts are data.** A layout is a JSON file of sections, points, signals, routes and areas, checked by a schema, with a few built in (see milestone 1). Routes are derived from the track graph where possible, and listed by hand where not.
- **Layouts are sized for the signalling, not for a renderer.** To show what the interlocking does, a demo needs area boundaries, a junction with conflicting routes, a single line where routes can deadlock, a terminus, and enough trains to keep them busy: roughly 40 to 80 sections in two or three areas, with 6 to 12 trains. Variety comes from several layouts, each built for a scenario, more than from one large one.
- **The panel shows the system; the 3D view is a close-up.** The 2D panel draws the whole network, and SVG scales to it for free. The 3D view (milestone 6) renders one area at a time while the plant simulates them all, so its size is one area's, not the network's, and Little Railway's style can stay.
- **The simulation runs in a Web Worker.** The cluster, the plant and the dispatcher run off the page's main thread and send the plant's state to the view each frame, so neither the panel nor the 3D scene competes with them for time. Troupe's core uses no Node built-ins, so it should run in a worker unchanged; milestone 3's spec checks that first.

## Milestones

| # | Milestone | Shippable? |
| --- | --- | --- |
| 1 | The interlocking in one process: layouts, the plant, routes, locking and release | No |
| 2 | Trains, movement authority, the dispatcher, and areas across nodes | No |
| 3 | The signalling panel and the demo site | **Yes: first portfolio point** |
| 4 | Rehearsal: safety invariants on the plant, faults of the railway's own, and the hunt | **Yes: the main portfolio point** |
| 5 | Wrong-side failures and defence in depth | Yes |
| 6 | A 3D close-up of one area, in Little Railway's style | Yes |
| 7 | Hardening: a real cluster, mutation testing, and the write-up | Yes |

Stopping after milestone 4 still leaves a complete project. Milestones 5 to 7 are a bonus.

### 1. The interlocking in one process

**Outcome:** in one process, on virtual time, a test loads a layout, sets a route from one signal to another, and watches the points move and lock and the signal clear. A scripted train runs through it, the sections behind it release, and a conflicting route that was refused now sets. Everything is driven through the plant's sensors and controls.

Scope:

- The layout format and its schema, and the built-in layouts: a double junction, a single line with a passing loop (where routes can deadlock), and a small terminus station. Milestone 2 joins them into one network of two or three areas, for the demo.
- The plant: sections with occupancy, points with a motor that takes time to move and reports when it's detected in position, signals with lamps, and a train model with length, acceleration, braking and position along the track. The plant steps on the injected scheduler.
- The interlocking as a persistent Troupe actor per area: route setting and cancelling, route locking, overlaps, approach locking with a timed release, sectional release, and conflict checks. The interlocking's state comes from its journal, so a restarted area knows which routes it had set.
- Fail-safe defaults: an area that has just recovered, or can't see a sensor, treats the section as occupied and its signals as at danger.
- Tests on Troupe's testkit, including a table of conflicting route pairs for each built-in layout.
- A rough SVG view for development only, not the panel.

### 2. Trains, movement authority and the dispatcher

**Outcome:** several trains run a timetable across a layout split into areas, and the areas run on three nodes of a sharded Troupe cluster in one process. Each train's on-board computer holds a movement authority with a deadline, renews it while it runs, and brakes to a stop at the end of authority if renewal stops. A train crosses from one area to the next without stopping.

Scope:

- Train entities: an on-board computer that turns its authority and the plant's braking model into a speed, and brakes when the authority nears its end or its deadline. Authority deadlines get a margin for clock drift, as Troupe's leases do.
- Movement authority granted by the area, up to the end of the routes it has set for that train, and shortened or withdrawn when a route is cancelled under approach locking.
- Handoff at area boundaries: the next area accepts a train before the current one extends its authority across the boundary.
- The dispatcher: a timetable, automatic route setting ahead of each train, and holding a train when its route conflicts with another's. Deadlock on the single line is avoided by the dispatcher, and the invariants in milestone 4 check it.
- The trains' radio: messages between a train and its area go through a channel the plant owns, so milestone 4 can drop and delay them.
- Sharding the areas and trains across three nodes, and killing one in a test to watch its areas recover and its trains stop safely, then carry on.
- The demo network: the built-in layouts joined into one railway of 40 to 80 sections in two or three areas, with a timetable for 6 to 12 trains.

### 3. The signalling panel and the demo site

**Outcome:** a visitor opens a page and sees a signal box panel: a schematic of the layout with lit sections, points and signals, and trains labelled with their headcodes. They set routes by clicking an entrance signal and then an exit signal, watch the dispatcher run the timetable, and break things: kill a node, cut a train's radio, fail a track circuit. Trains stop, and start again when the fault clears. Troupe's Backstage runs beside the panel. No backend is needed.

Scope:

- The simulation in a Web Worker: the cluster, the plant and the dispatcher run there, the page sends it commands and faults, and it sends back the plant's state and the interlocking's events. Backstage's inspector protocol crosses the same boundary.
- The panel in React and SVG, drawn from the layout file, showing the whole demo network, with an original look: lit sections for set routes, red for occupied, flashing for faults, and a clock with a speed control.
- Click to set and cancel routes, and a log of what the interlocking refused and why.
- Fault controls for nodes, radio and sensors, and an event timeline that scrubs back through the run.
- Backstage beside the panel, showing the actor tree and each area's event timeline.
- A demo site at `signalbox.kylewillett.com`, deployed the portfolio's way (S3, CloudFront, `npm run deploy`), with PostHog.
- The README, with the glossary, and a short "how it works" page.

### 4. Rehearsal

**Outcome:** `npm run hunt` runs thousands of seeded simulations of the railway and its cluster under node, network, clock, disk and railway faults, and checks every run against safety invariants on the plant. Any failure shrinks to a one-line replay, and pasting that line into the demo site plays the run on the panel, with a scrubber, up to the moment it went wrong. A `/hunt/` page on the site lists what the hunt found, and plays each failing run.

Scope:

- A scenario: the cluster's nodes, the areas and trains as sharded entity types, the plant on simulated time in a world beside the nodes that faults don't touch, and a rush timetable as the workload.
- Safety invariants, checked on the plant's record:
  - `noCollision`: never two trains in one section;
  - `noPointsUnderTrain`: points never move while a train is over them;
  - `noRunThrough`: no train runs onto points set against it or moving;
  - `noOverrun`: no train passes the end of the authority its cab shows, or a signal at danger if it's driven by sight, unless its own late braking explains it;
  - `noUnsafeAuthority`: no cab shows authority over a section another train is on, or across points that are moving or lie against it.
- One invariant on the interlocking's journals, `noConflictingRoutes`: two conflicting routes are never set at once. It says where the claim broke when one of the plant's invariants fails.
- Liveness invariants: once the faults end, every train reaches its next stop within a bound, and no routes stay locked with no train to use them.
- Faults of the railway's own, through Rehearsal's `faults.own`: radio cuts, loss and delay to a train, a points motor that fails to move or to detect, a track circuit that fails to occupied, and a train that brakes late, by no more than the overlap allows.
- Planted bugs, one or more per invariant, each found from random seeds by the invariant that names it.
- The hunt: a million seeds or more, and a write-up of each bug found, with its replay line and what fixed it, as Troupe's milestone 5 did. Each bug's failing run is recorded before its fix, so the site can still play it.
- Replay in the browser: a replay line, pasted or in a link, opens the run on the panel.

Changed by the hunt: it stopped at 281,000 seeds, its last round 100,000 runs, since a million would have taken about four days a round on one machine ([0021](decisions/0021-the-hunt.md)).

Changed by the spec, since milestones 2 and 3 made every timetabled train a cab train: `noAuthorityPastDanger` became `noUnsafeAuthority`, because a cab can rightly show authority past a signal at danger when its train can't stop short; `noSpad` became `noOverrun`; and signal lamps that fail were dropped, because a cab train never reads a lamp. They come back if milestone 5 adds trains driven by sight to the hunt.

### 5. Wrong-side failures and defence in depth

**Outcome:** faults that lie are added: a track circuit that shows clear while a train is on it, a points detector that reports a position the points aren't in. Signal Box adds the cross-checks real railways use to catch them, and the invariants show which lies it now catches and which it documents as beyond it.

Scope:

- Wrong-side faults in the plant and in the fault plan.
- Cross-checks: occupancy against each train's reported position, axle counters beside track circuits on chosen sections, and a section that can't go from occupied to clear without a train being seen to leave it.
- Invariants that mark what no interlocking can defend against as `expected`, with why, so a run reports it without failing.
- A section of the write-up on what these failures mean on real railways.

Changed by the spec ([milestone 5](milestone-5.md), "Changes from the roadmap"): obstructions on the line and an emergency stop the train can't refuse, which answers milestone 3's open question 6; axle counters that lie and lose their count, since a second detector that never fails proves nothing; `liesNoticed`, which judges each lie that hid something, whether or not a collision followed; and milestone 4's fixes that take a reading of clear as proof, each judged again against a lie.

### 6. A 3D close-up of one area

**Outcome:** a 3D close-up of one area, in the style of the Little Railway scene from `tiny-trains`, sits beside the panel. Its trains move as the plant says, its points throw and its signals change as the interlocking sets routes, and a train held at a red signal is held in both views. Clicking an area on the panel moves the camera there. A replay line plays in both.

Scope:

- A scene per area, or one scene the camera moves across, sized to one area: 10 to 20 sections with 2 to 4 trains in view, about twice Little Railway's table. The plant still simulates the whole network; only the area in view is drawn.
- Turnouts: points that throw, with their rails and blades, which Little Railway doesn't have. It has loops and a diamond crossing only.
- An adapter from the plant's state, as the worker sends it, to the scene's trains, points, signals and crossing.
- Keeping the frame rate as trains are added: smoke capped to the trains in view or moved to the GPU, since it's simulated on the CPU per puff, and shadows that stay sharp over a larger board.
- Little Railway's own two loops and level crossing as a small extra layout.
- Deciding whether the scene's code moves into this repo, or stays in `tiny-trains` and becomes a dependency.

Before the spec: add eight trains to `tiny-trains` and measure the frame rate, to find how much room its style has. Not chosen: one 3D view of the whole network as the demo's centrepiece. It would need a new low-poly art direction with instanced trains and no per-train smoke, and it would compete with the panel for the job of showing the system.

Changed by the spec ([milestone 6](milestone-6.md), "Changes from the roadmap"): the measurement became its T1; each area's 3D track is laid out as data in the layout, since the schematic's scale varies 4.5× from one section to the next; a board per area, with portals where the track runs on to the next; the scene draws incidents, so a run from `/hunt/` ends in a collision in 3D; the scene's code moves into this repo, with `tiny-trains` left as it is; and it keeps Little Railway's assets but not its style: the board is set before dawn in the panel's palette, lit only by the signalling and life beside the line, and its trains are modern multiple units, not steam engines, so it has no smoke.

### 7. Hardening: a real cluster, mutation testing and the write-up

**Outcome:** the same system runs as separate Node processes on TCP and Postgres in Docker, with a kill-a-node script, and its failover times are measured. Mutation testing checks that the invariants catch broken interlocking rules. A write-up tells the whole story for a reader who has never seen a signal box.

Scope:

- Docker Compose with three nodes and Postgres, and the plant in its own process.
- Failover measured over repeated kills, as Troupe's README does.
- Stryker on the interlocking's rules and on the invariants.
- What the hunt's `network`, `heavy` and `lies` mixes find on Little Railway: 10 failing seeds of 1 to 100, each fixed or named as a limit ([milestone 6](milestone-6.md), open question 11).
- The design write-up, built from the decision records, published on the demo site.

Changed by the spec ([milestone 7](milestone-7.md), "Changes from the roadmap"): Little Railway's failing seeds come first, since fixing them may change the rules everything else measures; the panel and the close-up are drawn from the real cluster, so a killed node is something to watch, not log lines; a real run is judged by the hunt's safety invariants; mutation testing asks whether the unit tests notice a broken rule and, on a sample, whether the invariants would have without them; and the hunt runs a last round on the finished code.

## What was left out

Nothing here is planned. Each is a limit of what's built, or a milestone of its own.

- **A signaller.** Some lies leave the railway stopped, safely, until a person looks at the track and says it's clear, and the hunt has no such person. One would need moves on sight, which nothing here has ([milestone 7](milestone-7.md), open question 3).
- **More than one machine.** The real cluster runs on one Docker host. What a second machine adds is clocks that disagree, which was tested by moving them apart ([0025](decisions/0025-the-emergency-stop.md)).
- **Faults other than a kill, on real processes.** Pauses, partitions and slow disks are drawn only in Rehearsal.
- **A laptop that sleeps with the cluster running.** It should end the run safely, but it hasn't been tried ([0031](decisions/0031-the-railway-runs-as-processes.md)).
- **Mutating the rest.** Mutation testing covers the interlocking's rules and the invariants, not the actor that decides when those rules run, nor the plant, the train's computer or the dispatcher ([0034](decisions/0034-mutation-testing.md)).

## Asks of Troupe

Signal Box may need things Troupe doesn't do yet. Raise each in Troupe's roadmap, as Steadfast did, when a milestone finds it needs one.

- **A plant that faults don't touch.** The railway isn't a node: killing a node shouldn't stop the trains, which keep rolling until their brakes act. Milestone 4's spec found that a Rehearsal client can't carry it: a client downs itself and restarts when it's cut off, its clock drifts and dies with it, and `recovers` expects every shard on a member that isn't a client. It asks for a scenario `world` instead: built once per run on simulation time and never faulted, handed to every member's `setup`, a place the run's own faults can land, and `recovers` judging each shard among the members that host its type.
- **A public way to tell which node owns an entity**, already asked by Steadfast, so a test can kill the node that holds a given area.
- **A cluster singleton**, for the dispatcher. One sharded entity with a fixed ID may be enough.
- **Per-run state beside a persistent actor's journaled state**, which a restart resets: raised in Troupe's roadmap in milestone 1, T8. An area keeps when it last heard each object and whether it has had a full report since it started, in a map outside Troupe's model, and persists `started` through a message it tells itself, since `onSignal` can't persist.

## Open questions

1. Check the name for collisions on npm, GitHub and the domain before milestone 1, as Steadfast did. "Signal Box" is a common phrase.
2. Which signalling to model: lineside signals that drivers obey, in-cab authority, or both. The roadmap assumes in-cab authority, with lineside signals drawn from it, because the lease parallel is the point.
3. How fast the demo runs: real time is too slow to watch a timetable, and too fast hides what the interlocking does. Probably a speed control, with a default of a few times real time.
4. How much real railway practice to follow. Enough that the rules are recognisable and the invariants mean something, without claiming to model any real railway's rules.
