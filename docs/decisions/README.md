# Design decisions

Each file here records one design choice: the choice itself, the alternatives, and the evidence for it. Write them for a reader, not just as notes to yourself. Milestone 7's write-up, [Permission that runs out](https://signalbox.kylewillett.com/design/), tells them as one story.

## How to add one

1. Copy `template.md` to `NNNN-short-title.md`, using the next free number.
2. Set the status:
   - **Proposed** means it's planned but not proven yet.
   - **Accepted** means it's backed by evidence or built.
   - **Superseded by NNNN** means a later record replaced it. Don't delete old records, and don't rewrite their history.
3. Add a row to the index below.
4. Put raw benchmark output in `data/`, named after the record, and link it from the Evidence section. Every set of numbers states the machine, the runtime and its version, and the exact command, so it can be rerun.

When you change a decision, update its record in the same commit as the code.

Troupe's records are in `../troupe/docs/decisions/`, and Steadfast's in `../steadfast/docs/decisions/`. Cite them as "Troupe's 0029" when a choice here rests on one there.

## Index

| # | Decision | Status | Milestone |
| --- | --- | --- | --- |
| [0001](0001-the-plant-and-the-control-system-are-kept-apart.md) | The plant and the control system are kept apart, and meet only at the field | Accepted | 1 |
| [0002](0002-an-interlocking-area-is-the-sharded-entity.md) | An interlocking area is the sharded entity | Accepted | 1 |
| [0003](0003-every-source-of-time-and-chance-is-injected.md) | Every source of time and chance is injected | Accepted | 1 |
| [0004](0004-an-app-not-a-library.md) | An app, not a library | Accepted | 1 |
| [0005](0005-layouts-are-data.md) | Layouts are data, checked by a schema, with routes derived where possible | Accepted | 1 |
| [0006](0006-layouts-are-sized-for-the-signalling.md) | Layouts are sized for the signalling, not for a renderer | Accepted | 1 |
| [0007](0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md) | The panel shows the system; the 3D view is a close-up | Accepted | 1 |
| [0008](0008-the-simulation-runs-in-a-web-worker.md) | The simulation runs in a Web Worker | Accepted | 1 |
| [0009](0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md) | The interlocking journals what it knows and what it decided, and forgets what it knows on restart | Accepted | 1 |
| [0010](0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md) | Field objects are refreshed each cycle, and fall to safe when they stop hearing | Accepted | 1 |
| [0011](0011-movement-authority-is-a-lease.md) | Movement authority is a lease the area grants and the train holds, and lineside signals are for trains driven by sight | Accepted | 2 |
| [0012](0012-a-trains-computer-keeps-nothing.md) | A train's computer keeps nothing: the area knows what it may do, and the plant where it is | Accepted | 2 |
| [0013](0013-areas-meet-at-the-fringe.md) | Areas meet at the fringe: each reads its neighbours' boundary sections, and locks overlaps in a neighbour by its consent | Accepted | 2 |
| [0014](0014-the-dispatcher-is-one-entity-with-a-fixed-id.md) | The dispatcher is one sharded entity with a fixed id, and avoids deadlock by claiming single-line stretches | Accepted | 2 |
| [0015](0015-the-plant-is-a-cluster-member-of-its-own.md) | The plant is a cluster member of its own, hosting the field, the cabs and the radio, and nothing of the control system | Accepted | 2 |
| [0016](0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md) | The demo's railway runs on virtual time in the worker, paced from real time, so pausing pauses the railway, and a run is its seed and its script | Accepted | 3 |
| [0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md) | The panel is drawn from what the railway recorded, never by asking the control system, and live and past views are built by one function | Accepted | 3 |
| [0018](0018-the-plant-runs-in-rehearsals-world.md) | The plant runs in Rehearsal's world, on simulation time, and its member is a client that faults can cut off but never stop | Accepted | 4 |
| [0019](0019-safety-is-judged-on-the-plants-record.md) | Safety is judged on the plant's record, noted into the run's history; the journals are checked only for what the interlocking decided | Accepted | 4 |
| [0020](0020-a-run-is-drawn-from-its-history.md) | A run is drawn from its history by the panel's own view function, so a replay line and a recorded run play on the panel | Accepted | 4 |
| [0021](0021-the-hunt.md) | The hunt: 100,000 runs pass on the fixed code, and what it found | Accepted | 4 |
| [0022](0022-any-one-lie-and-what-is-beyond.md) | Signal Box defends against any one lie it has evidence against, and names each limit beyond the interlocking, marked `expected` by narrow rules | Accepted | 5 |
| [0023](0023-a-section-is-believed-clear-only-when-its-clearing-is-explained.md) | A section is believed clear only when its clearing is explained; suspicion is journaled, and survives a restart | Accepted | 5 |
| [0024](0024-axle-counters-sit-beside-track-circuits.md) | Axle counters sit beside track circuits on chosen sections; either reading occupied counts, and a reset needs the other to agree | Accepted | 5 |
| [0025](0025-the-emergency-stop.md) | An area stops a train at once when its way ahead goes bad, at its emergency rate; the stop can't be refused, keeps its routes locked, and is lifted once the train stands with its way clear | Accepted | 5 |
| [0026](0026-the-hunt-for-wrong-side-failures.md) | The hunt for wrong-side failures: twenty-three bugs, and 60,000 runs on the fixed code | Accepted | 5 |
| [0027](0027-the-scenes-code-lives-here.md) | The scene's code lives here, moved from `tiny-trains` without its simulation, its steam or its smoke, and the scene only watches | Accepted | 6 |
| [0028](0028-the-scene-is-a-board-per-area-laid-out-as-data.md) | The scene is a board per area, laid out as data in the layout, checked against the sections' lengths, with portals at the fringe | Accepted | 6 |
| [0029](0029-the-scene-draws-the-plant-from-the-views.md) | The scene draws the plant from the views, by a pure adapter, interpolating between the plant's ticks and never ahead of them; belief is an overlay | Accepted | 6 |
| [0030](0030-the-scene-is-the-panels-railway-before-dawn.md) | The scene is the panel's railway before dawn: Little Railway's assets in the panel's palette, where only signalling and life beside the line give light | Accepted | 6 |
| [0031](0031-the-railway-runs-as-processes.md) | The railway runs as processes set up by the code the hunt rehearses, with the run's facts in the database and a plant that outlives its place in the cluster | Accepted | 7 |
| [0032](0032-the-panel-on-the-real-cluster.md) | The panel is drawn from the real cluster by the plant's process, over the worker's own protocol, and shows only what a real run can do | Accepted | 7 |
| [0033](0033-what-a-failover-costs-the-railway.md) | A node killed costs the railway its signals for about 8 s and its trains some speed, and no train its authority | Accepted | 7 |
| [0034](0034-mutation-testing.md) | Mutation testing asks whether the tests notice a broken rule, and whether the invariants would have without them | Accepted | 7 |
