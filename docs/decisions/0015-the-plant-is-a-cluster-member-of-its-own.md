# 0015. The plant is a cluster member of its own, hosting the field, the cabs and the radio, and nothing of the control system

- **Status:** Accepted
- **Date:** 2026-12-11
- **Milestone:** 2

## Context

Milestone 2 runs the control system on three nodes of a Troupe cluster, and kills them. The plant has to be reachable from every node, by whichever node runs an area or a train at the moment, and it must outlive every kill, since it's the railway itself: a dead node loses its interlocking, not its track. Troupe's refs only cross between cluster members, so whatever fronts the plant has to be on a member, or reached through one. And the plant and the control system must stay apart ([0001](0001-the-plant-and-the-control-system-are-kept-apart.md)), so no control system entity may share a home with it by accident.

## Decision

The plant gets a member of its own, `plant`, beside the three nodes. It hosts the entity types that front the plant, and nothing else:

- **`field`**, one entity per area, the area's id, made by `fieldActor(plant, { area })`, which serves that one area.
- **`cab`** and **`radio`**, one of each per train, the train's id, made by `cabActor` and `radioActor`.
- **`area`**, **`train`** and **`dispatcher`** with `host: false`, only to reach them. Each area subscribes to its field, and each computer to its cab and radio, with its own entity ref, and an entity ref decodes only on a member that has initialised its type (Troupe's 0030). The plant's member also wakes each cab train's computer and the dispatcher, a message that starts an entity and does nothing to one that's running, every 5 s, since the plant is never killed.

The nodes, `node-1` to `node-3`, host `area`, `train` and `dispatcher` with `remember: true`, so a killed node's entities start on the others as soon as their shards do, and initialise `field`, `cab` and `radio` with `host: false` to reach them. With a timetable, the timetable's time 0 is when every member is up: the dispatcher is woken then, and trains are placed from then on. Every member shares one scheduler, one in-memory network, one shard store and one journal. `createNetwork` in `src/sim/` builds them, and sets up each member with `plantMemberSetup` and `nodeSetup`, which milestone 4's scenario calls too ([0018](0018-the-plant-runs-in-rehearsals-world.md)). Those, and `createSim`, are the only places where the plant and the control system are wired together. The plant's member is the first seed and is never killed. A node is killed as `kill -9` would kill it: its connections drop, and it loses the journal and the shard store at once, through a gate, so its leases run out rather than being released.

**On a real cluster, the plant's member is a process of its own** (milestone 7, T3), set up by the same `plantMemberSetup`, and still the first seed. It can be downed: with every node killed, it's a side of one. Then its process ends that member and joins again as a new one on the same railway, through a new `incarnationView`, as the hunt's plant does. The railway steps on meanwhile ([0031](0031-the-railway-runs-as-processes.md)).

## Alternatives considered

| Option | Why not |
| --- | --- |
| The plant's actors on every node, each node fronting the plant for its own areas | Killing a node would kill part of the railway's field with it, and the plant's actors would live beside the control system's, inviting the coupling 0001 forbids |
| The plant's actors on one of the three nodes | Killing that node would take the field with it, so no test could kill every node in turn, and an area could never fail over without its field failing too |
| The plant outside the cluster, as a client | Troupe has no client that isn't a member, so refs from the plant couldn't reach the areas. This is the ask in the roadmap, "a plant that faults don't touch", for milestone 4 |
| Plain refs to the field, captured when the system starts | They break when the field's home changes. Entity refs reach it wherever it lives, and in a cluster it's sharded like everything else |

## Evidence

Accepted for milestone 2. T1 built the plant's member and the three nodes with milestone 1's areas and field, and T9 added the trains' cabs and radios and ran the timetable on them. Milestone 4 revisits where the plant lives, since Rehearsal must fault the control system without touching the plant (the spec's open question 1).

- **T1 (2026-12-11):** `test/sim/network.test.ts` runs milestone 1's outcome on the double junction, with its area on one of three nodes and its field on the plant's member. Every message to a field or an area crosses between members, and each is a JSON value plus refs. Killing the node that holds the area drops its signals to danger within `holdMs`, the lineside driver stops its train short of S1, and the area recovers on another node from the shared journal, clears S1 again, and the train runs on with no incident. A killed node started again rejoins, and the cluster is three nodes and the plant once more.

- **T9 (2026-12-11):** network-hour on three nodes, in `test/network.test.ts`, measured on an Apple M5 Pro with Node 26.12.1. Every message delivered to an entity on any member is a JSON value plus refs. `field`, `cab` and `radio` are delivered to on the plant's member only, and `area`, `train` and `dispatcher` on the nodes only. Killing each node in turn, at three minutes of the hour, twice over, ends the timetable with the same calls and no incident: the killed node's signals drop to danger within `holdMs`, its trains brake to a stand within their authority, its entities come back on the other two, and started again five minutes later it takes shards back. The hour on three nodes takes about 15 s of wall time, against 2 s in one process.
- **T10 (2026-12-11):** `npm run example:network`, with and without `--kill node-2 --at 20m` runs on the plant's member and three nodes in CI, and the dev view runs the same cluster in the page, with Troupe's default membership and leases, and kills and restarts nodes from buttons.
- **Milestone 4, T1 (2026-12-13):** the wiring is split into the world and each member's setup, so Rehearsal can set up the same members ([0018](0018-the-plant-runs-in-rehearsals-world.md)). A node's `field`, `cab` and `radio` are now set up with factories that throw, since only the plant's member makes them, so a node never holds the plant. Every test above passes unchanged.
- **Milestone 4, T2 to T8 (2026-12-13 to 2026-12-16):** in Rehearsal, the plant's member is a client set up by the same `plantMemberSetup`, on every incarnation, fronting the one plant in the run's world. Every mix with node or network faults cuts it off, downs it or restarts it, and the last round of the hunt, 100,000 runs, broke no invariant ([0021](0021-the-hunt.md)). The lamps drop to danger on their hold and the cabs brake on theirs while it's gone, and the railway runs on once it's back.

- **Milestone 7, T3 (2026-12-23):** `test/multiprocess/all-killed.test.ts` kills all three nodes at once. The plant's member is downed and is back in the cluster as a new one about 21 s after the kill, with the same process and the same railway, and both trains the kill stopped run on once the nodes are started again.

## Consequences

- The plant's member counts towards the cluster's majority, holds leases for its shards, and could in principle be partitioned or downed like any member. Nothing faults it in milestone 2. **Milestone 4 settled it** ([0018](0018-the-plant-runs-in-rehearsals-world.md)): in the demo it's still the first seed and never faulted, and in the hunt it's a client of Rehearsal's, hosting `field`, `cab` and `radio`, that faults cut off, down and restart, while the plant itself steps on in Rehearsal's world.
- Every member that reaches an entity type must initialise it with an entity definition, even with `host: false`, and the plant's member must know `area`, `train` and `dispatcher` only to decode their refs and wake them (open question 2).
- With three areas placed by rendezvous hashing, one node may hold no area at all: in the demo, `node-3` holds only trains. Killing it tests trains failing over, not areas, so the kill tests wait until the node they kill holds something.
- Status says which node an area runs on, from the name each node passes into the definitions it makes, since Troupe has no public way to ask (open question 3).
- The loop that drives every member on one manual scheduler lives in `src/sim/`, and is handed a real event-loop turn, since `src/` names no timers of its own ([0003](0003-every-source-of-time-and-chance-is-injected.md)).
