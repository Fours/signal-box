# 0018. The plant runs in Rehearsal's world, on simulation time, and its member is a client that faults can cut off but never stop

- **Status:** Accepted
- **Date:** 2026-12-13
- **Milestone:** 4

## Context

Milestone 4 rehearses the railway under Troupe's Rehearsal, which kills, pauses, partitions and restarts its members. The plant is the railway itself. It has to step on whatever happens to the members, and note what happens on it on the simulation's own time, since the invariants judge safety on its record alone ([0001](0001-the-plant-and-the-control-system-are-kept-apart.md)). In the demo the plant's member is never faulted ([0015](0015-the-plant-is-a-cluster-member-of-its-own.md)). Troupe 1.6 has nowhere to put something that outlives every fault. A Rehearsal client is a member that faults can down and restart, `setup` runs on each incarnation's own clock, which drifts and dies with it (Troupe's 0050), and `recovers` places every shard on the hosts. A plant kept in `setup` would stop or vanish for the length of every restart, which no railway does.

## Decision

The railway is split into its **world** and its **members**, in `src/sim/`, and both the demo and the scenario build it from them:

- **The world** (`createWorld`, `world.ts`) is the plant, stepped on the scheduler it's handed, and the timetable's placing of trains, which is the plant's work. It knows nothing of the cluster. It says when the timetable starts and when each train is placed, for a member to act on.
- **The plant's member** (`plantMemberSetup`, `members.ts`) is set up on a cluster it's handed, with the world. It hosts `field`, `cab` and `radio`, made from the world's plant, and sets up `area`, `train` and `dispatcher` only to reach them. It wakes each cab train's computer as the world places it, the dispatcher as the timetable starts, and both every `wakeMs`.
- **A node** (`nodeSetup`) is set up on a cluster it's handed, with its journal and a way to read the timetable's time 0. It hosts `area`, `train` and `dispatcher`, remembered, and sets up the plant's types only to reach them, with entity factories that throw, so a node never holds the plant at all.
- Both return every type they set up and the names of those they host, the shape Rehearsal's `setup` result takes.
- **`createNetwork`** builds the world, the in-memory network, the store and the journal, joins the plant's member as the first seed and the nodes behind gates, and calls the setups. The demo, the site and every test run on it unchanged.
- **The scenario** (milestone 4, T2) builds the world in Rehearsal's world, on simulation time and never faulted, and calls the setups from Rehearsal's `setup`. There the plant's member is a client that hosts the plant's types and runs no workload. Faults cut it off and restart it, and that's what they should do: it's the railway's links to the lineside and the trains. The lamps drop to danger after `holdMs` and the cabs brake after `cabHoldMs`, as when the areas go quiet ([0010](0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)), and the plant steps on.

**The timetable's time 0** is when the cluster is first up: in the demo, when every member is in, and in the scenario, when the plant's member first is. The world holds it, and a node reads it through the function it's handed when its dispatcher starts, which is only once woken after the timetable starts.

**What Troupe is asked for.** Rehearsal has no world, so this is raised with Troupe rather than worked around here (AGENTS.md). The ask is in Troupe's roadmap under "Later ideas", from Signal Box's milestone 4, T1: a scenario's `world`, on simulation time, with its own chance stream and `note`, built before any node and never faulted; the world in `setup`'s context, with a way to know an incarnation has ended; own faults that land on the world; and clients that host types, with `recovers` judging each shard's owner among the members that host its type. Troupe settles the shape, in a minor release, and T2 waits for it.

## Alternatives considered

| Option | Why not |
| --- | --- |
| The plant built in a client's `setup` | A partition or reset that names the client downs it, and its next incarnation would build the railway again from nothing, or keep a plant whose timers died with the first incarnation. The trains would stop or vanish for a restart |
| The plant on a host node that no plan faults | Rehearsal faults every host, and its plan can't be told to spare one. Shards would also be placed on it, so the control system would run beside the plant, which 0001 forbids |
| The plant stepped from the scenario's invariants or workload | Neither runs on simulation time throughout, and the workload runs on a client, which faults stop |
| A copy of `createNetwork`'s wiring inside the scenario | The hunt would rehearse a copy of the railway, not the railway visitors watch, and the two would drift apart |
| A node's setup handed the world, to build the plant's types it only reaches | The factories never run on a node, so it doesn't need the plant, and not holding it makes 0001's fence plain in the code, not just in the imports |

## Evidence

Accepted for milestone 4. T1 split the wiring, T2 proved the plant in Rehearsal's world on Troupe 1.7.0, and the hunt has run it there 281,000 times since.

- **T1 (2026-12-13):** `createNetwork` builds the cluster only through `createWorld`, `plantMemberSetup` and `nodeSetup`, and every existing test passes unchanged, the site's e2e suite among them. `test/sim/members.test.ts` joins the plant's member and one node by hand, as a scenario would, with no `createNetwork`, sets each up from its setup, and runs network-hour's first five minutes: trains are placed and run with no incident, messages for `field`, `cab` and `radio` are delivered on the plant's member only, and for `area`, `train` and `dispatcher` on the node only.
- **T2 (2026-12-13):** on Troupe 1.7.0's world (its 0057), `src/rehearsal/`: `railwayWorld` builds the world from Rehearsal's `WorldContext`, on its frozen simulation-time scheduler and the `world` chance stream, and notes every entry of the plant's record as a `worldNote` named `plant` after each tick. `railwaySetup` runs `nodeSetup` on each node, on the run's database, and `plantMemberSetup` on the plant's member, a client, through `incarnationView` (in `src/sim/` since milestone 7's T2, since the real cluster's plant needs it too): a view of the world whose listeners run on the incarnation's own clock and are all removed in `onEnd`. That view is needed, not just tidy. A downed client's process is paused for good, so its field and cab actors never reach `postStop` to unhook their tick listeners, and the world would go on calling them. The timetable's time 0 is the first moment the plant's member is up. In `test/rehearsal/scenario.test.ts`, on the rush:
  - With no faults, every working calls where it should and ends, every train leaves, and the plant's notes have no incident. The start entries show the plant's member hosting `field`, `cab` and `radio` and each node `area`, `train` and `dispatcher`, and `recovers` passes.
  - The same seed, with Rehearsal's node, clock, network and disk faults, gives the same history twice, byte for byte, and from its replay line, and another seed gives another plan and history.
  - Killing each node in turn, by a plan, leaves the plant ticking every 100 ms from start to end, as an observer in the world sees it, and trains move while each node is down, with no incident.
  - A 20 s partition that cuts the plant's member off downs it, and it starts again as a new incarnation. Lamps drop to danger on their hold and every cab train on the railway is held, while the plant ticks on. Once it heals, every train moves again and the dispatcher ends most workings within the run, with no incident.
  - **What it found.** The restarted plant's member knew no subscriber: its fields, cabs and radios start empty, and areas and computers subscribed only on start. The railway stood for good. Now an area subscribes to its field again once it's quiet for `staleAfterMs`, and a computer to its cab and radio once the cab is unheard for `holdMs` ([0010](0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md), [0012](0012-a-trains-computer-keeps-nothing.md)). Separately, `placeTimetabledTrains` placed two trains due at one edge on the same tick, where they collided, since a train placed on a tick isn't in the plant until the next (`test/sim/entering.test.ts`). Network-hour never queued two trains at an edge, so the demo never showed it.
- **What a run costs (T2, 2026-12-13),** `npm run measure:run`, raw data in [data/0018-run-cost-2026-12-14.json](data/0018-run-cost-2026-12-14.json), one run at a time on an Apple M5 Pro with Node 26.12.1. A twenty-minute run of the rush with no faults takes 2.27 s and writes a 93 MB history, so a million seeds on 17 workers would take 37 hours. With Rehearsal's node, clock, network and disk faults, the median run is 2.31 s, but 11 of 50 seeds hit a radio storm (the milestone spec's open question 9) and take up to 18 s and 810 MB, which brings the mean to 4.34 s. Without them it's 2.35 s, or 38 hours for a million. 97% of every history is Rehearsal's `delivered` events, one per message an entity gets. On the eight-train rush, skipping them cut a run from 3.24 s to 2.45 s and its history from 104 MB to 0.45 MB. That's raised with Troupe rather than trimmed here (the spec's open question 2).
- **The hunt (T5 to T8, 2026-12-14 to 2026-12-16):** 281,000 runs of the rush, in five rounds, on every fault mix in both network modes ([0021](0021-the-hunt.md)). In every mix that draws node or network faults, the plant's member is a client that Rehearsal kills, pauses, partitions and restarts, and the plant stepped through all of it: the last round, 100,000 runs at f83a47f, broke no invariant, `recovers` among them, and every seed run twice gave the same history. The world itself was never faulted, and the railway's own faults landed on it, as the ask said they should.

## Consequences

- The demo and the hunt run the same wiring, so a bug the hunt finds is in the railway visitors watch.
- In the hunt the plant's member counts towards the cluster's membership and is faulted, unlike in the demo. 0015 says so once T2 has run it.
- The plant's member's setup adds listeners to the world, on the plant's ticks and the timetable, and so do the field and cab actors it hosts. On a member restarted under Rehearsal, the old incarnation's are removed in `onEnd`, through the incarnation's view of the world, since a downed process's actors never stop.
- Troupe settled the shape in 1.7.0 as a client and a world, not a third kind of member (Troupe's 0057), so the spec's open question 1 needed no change of plan. No kill, pause, leave or drift lands on the plant's member; partitions, resets and faults on its link to the database can.
- A restart of the plant's member is now something the control system recovers from: areas and computers subscribe again when the field or the cab goes quiet.
