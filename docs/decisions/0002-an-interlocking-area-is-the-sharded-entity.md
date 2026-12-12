# 0002. An interlocking area is the sharded entity

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

The interlocking has to be split across Troupe's sharded entities somehow. Setting a route checks and locks many sections and points at once, and that check must be atomic: two routes that conflict must never both be set. Troupe offers one writer per entity and no transactions across entities.

## Decision

An interlocking area is one persistent entity. An area owns its sections, points and signals, and a route never leaves its area, so setting a route is one entity's decision, made in one command. The distributed part is the handoff of trains between areas at their boundaries, from milestone 2. Trains are entities too, one per train, from milestone 2.

This is how real railways divide control: a network is split into areas, each with one interlocking, and neighbouring interlockings exchange messages at their boundaries.

## Alternatives considered

| Option | Why not |
| --- | --- |
| One entity per section, or per points and signal | Every route would be a transaction across several entities, which Troupe doesn't offer and would need locking or a saga to fake. The railway doesn't need it. |
| One entity for the whole network | No sharding to show, and one node failing would stop the whole railway. |
| One entity per route | Conflicting routes would be different entities, so the check that matters most would cross entities. |

## Evidence

Accepted. Milestone 1 built the area as one persistent actor, and T6 to T8 proved route setting, locking and recovery within one area, in one process. Milestone 2 shards areas across three nodes and hands trains between them, which tests the rest of the decision.

- **T6 (2026-12-10):** the area is one persistent actor, `interlocking(options)` in `src/interlocking/`. Setting a route is one command: it checks the route against every route set in the area and its points, and persists `routeSet` or refuses with a reason, so two conflicting routes are never both set. Tested in `test/interlocking/interlocking.test.ts`.

- **T8 (2026-12-10):** the area recovers on its own from its journal, or from a snapshot and the events after it, on any start, so a node that picks it up after another dies can run it with nothing but the journal and the field. `createSim` can stop, start and restart an area, which milestone 2's node kills stand in for. Tested in `test/interlocking/recovery.test.ts` and `test/outcome-restarts.test.ts`.
- **Milestone 2 (2026-12-11):** areas are a sharded entity type, `area`, with `remember: true`, on three nodes of a cluster (`createNetwork` in `src/sim/network.ts`). Routes stay inside one area, and areas meet only at the fringe ([0013](0013-areas-meet-at-the-fringe.md)). In `test/sim/network.test.ts` (T1) and `test/network.test.ts` (T9), killing the node that holds an area drops its signals to danger within `holdMs`, and the area recovers on another node from the shared journal. network-hour then ends with the same calls as in one process, and no incident. T10's example, `npm run example:network`, with and without `--kill node-2 --at 20m`, runs it in CI.

## Consequences

- Conflicts are checked inside one actor, one message at a time, so they're simple and certain.
- A layout must place area boundaries where no route crosses them. The layout checks enforce it. Approaches and overlaps may cross, and areas meet at the fringe ([0013](0013-areas-meet-at-the-fringe.md)).
- An area is the unit of failure: when its node dies, its whole area stops, and its signals fall to danger (0010).
