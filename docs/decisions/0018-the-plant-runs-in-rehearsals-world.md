# 0018. The plant runs in Rehearsal's world, on simulation time, and its member is a client that faults can cut off but never stop

- **Status:** Proposed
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

Proposed. T1 split the wiring; T2 proves the plant in Rehearsal's world once Troupe releases it.

- **T1 (2026-12-13):** `createNetwork` builds the cluster only through `createWorld`, `plantMemberSetup` and `nodeSetup`, and every existing test passes unchanged, the site's e2e suite among them. `test/sim/members.test.ts` joins the plant's member and one node by hand, as a scenario would, with no `createNetwork`, sets each up from its setup, and runs network-hour's first five minutes: trains are placed and run with no incident, messages for `field`, `cab` and `radio` are delivered on the plant's member only, and for `area`, `train` and `dispatcher` on the node only.
- **T2** will show that killing every node in turn leaves the plant stepping with no gap longer than a tick, and that a partition cutting off the plant's member drops the lamps and brakes the cab trains while the plant steps on.

## Consequences

- The demo and the hunt run the same wiring, so a bug the hunt finds is in the railway visitors watch.
- In the hunt the plant's member counts towards the cluster's membership and is faulted, unlike in the demo. 0015 says so once T2 has run it.
- The plant's member's setup adds listeners to the world, on the plant's ticks and the timetable. On a member restarted under Rehearsal, the old incarnation's must be removed, which is why the ask includes a way to know an incarnation has ended. `PlantMember.stop()` removes them.
- Nothing in `src/` still waits on Troupe for T1. If Troupe can't take the world on soon, the milestone pauses rather than keep the plant in `setup` (the spec's open question 1).
