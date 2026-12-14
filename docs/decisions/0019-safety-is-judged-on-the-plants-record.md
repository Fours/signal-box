# 0019. Safety is judged on the plant's record, noted into the run's history; the journals are checked only for what the interlocking decided

- **Status:** Proposed
- **Date:** 2026-12-14
- **Milestone:** 4

## Context

Rehearsal checks each run against invariants. An invariant only gets the run's history, never the live system. Signal Box's claim is that no two trains ever meet, so the claim has to be judged on what really happened on the railway, not on what the control system believed ([0001](0001-the-plant-and-the-control-system-are-kept-apart.md)). The plant already records incidents. But if the invariants only repeated the plant's incidents, a bug in how the plant judges a collision would hide one. And some failures leave no incident at all, such as authority over a train that hasn't been reached yet. Milestone 7 mutates the interlocking and runs the invariants each time, so they also have to stay fast and need no cluster.

## Decision

**Six safety invariants, each a pure function of a history** (`check(history)`), in `src/rehearsal/`, each built from the layout. They're listed gravest first, the order Rehearsal shrinks a failing seed for: `noCollision`, `noPointsUnderTrain`, `noRunThrough`, `noOverrun`, `noUnsafeAuthority`, then `noConflictingRoutes`. `railwayScenario` checks them unless it's given other invariants.

**Five are judged on the plant's notes alone.** The world notes each entry of the plant's record into the history as the plant writes it ([0018](0018-the-plant-runs-in-rehearsals-world.md)). `notes.ts` reads them back and replays them a tick at a time into occupancy, the points as they lie, and where each train is and what its cab shows.

- **Judged once a tick is whole.** The plant writes a tick's changes one train at a time. A train leaving a section and another entering it on the same tick would look, halfway through the tick, like two trains on one section. So each invariant judges only once all of a tick's entries are in, as the plant judges its own incidents.
- **The first two work it out for themselves.** `noCollision` finds two trains on one section, or on a crossing's two sections, from `trainPlaced`, `trainEntered`, `trainLeft`, `trainGone` and `endsChanged`. `noPointsUnderTrain` finds points moving with their section occupied, from `pointsMoving`, `pointsDetected` and occupancy. Each also reports the plant's incident, but only when it didn't find the same fact itself, so one collision gives one violation.
- **`noRunThrough` and `noOverrun` report the plant's incidents** (`runThrough` and `derailment`; `authorityOverrun` and `spad`). Working out an overrun independently would mean re-running the plant's movement, which would be a copy of the plant, not a check on it.
- **`noUnsafeAuthority` is judged on what the cabs show.** It walks the track from each cab train's head, following the points as they lie, to the end of authority its display shows. It reports any other train on that track, and any points it crosses that are moving or set against the train. It uses the plant's own track walk (`beyond`), which only describes the layout's geometry and passes no judgment. A walk that never reaches the display's end, because the train has passed it already, covers nothing ahead and finds nothing. The walk stops at the end of authority, so a train just past the signal is never seen. The lamps aren't checked: a train that can't stop short of a shortening rightly runs on past a signal at danger ([0011](0011-movement-authority-is-a-lease.md)).
- **The plant's record says which way a train faces.** `trainPlaced`, `trainEntered` and `endsChanged` carry the head's `direction`. Without it, a train covering one section, or one that has just changed ends, gives no way to walk ahead of it.

**One is judged on the journals: `noConflictingRoutes`.** It checks what each area decided, which no fault should be able to make wrong. Each area's events come from the history's last entry, `journal`. Each event is timed by the `db` append that stored it, folded with the area's own `onEvent`, and judged after every one. It finds:

- two routes held at once that conflict by the layout's conflict table, counting the neighbours' routes whose overlaps the area holds locked for them ([0013](0013-areas-meet-at-the-fringe.md))
- a route set over a section locked for a train registered on an approach
- a route showing proceed over such a section.

It does not check that no section is locked by two routes. The conflict table lets two routes lock a section the same way when one of the locks is an overlap, which is how one route follows another, so that check would fail on correct runs. Nor does it check every route that is merely set over a train's lock: a train may register on an approach through a route it's already in (0011), and the journal alone can't tell which route that is.

**A violation says what it's about.** `RailwayViolation` is Rehearsal's `Violation` plus `about`: the sections, points, signals, trains and areas it concerns, so a replay can draw it where it happened (milestone 4, T7). A violation that lasts, such as two trains on one section, is reported once, when it begins, with `until` set to when it stopped.

**Every test's plant is judged too.** `test/setup/every-plant.ts`, a Vitest setup file, wraps `createPlant` and Troupe's `inMemoryPersistence`. When each test ends, every plant the test made whose record has no incident becomes a history with no faults: its notes, then the area journals from each in-memory persistence the test made. All six invariants must pass it. A test that makes something unsafe on purpose, which no incident records, says so with `unsafeOnPurpose(plant, why)`.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Judge safety on the areas' and computers' state, read from the journals | The interlocking would be marking its own work: a bug that makes it believe a section is clear would also make the check pass (0001) |
| Only report the plant's incidents | A bug in the plant's judgment, such as a collision missed between ticks, would hide the very thing the hunt is for |
| Judge each note as it comes | The plant writes a tick one train at a time, so a train entering a section the moment another leaves it would count as a collision |
| `noUnsafeAuthority` against the lamps: no authority past a signal at danger | Fails on correct runs. A cancelled route drops its signal in the same append that shortens the authority through it, and a train that can't stop short refuses the shortening and runs on (0011, the spec's "Changes from the roadmap") |
| `noConflictingRoutes` also checking that no section is locked by two routes | The conflict table rightly lets an overlap share a section with the next route the same way |
| Work out a train's direction from the layout and the end of its authority | Ambiguous on loops and turnbacks, and the plant already knows it |
| An invariant that walks the track with its own copy of the layout's geometry | A second walk would have to agree with the plant's on every joint. The plant's `beyond` only reads the layout, so sharing it can't hide an incident |

## Evidence

Proposed. T3 builds and tests the invariants. T6's planted bugs prove each one catches what it's for, from random seeds.

- **T3 (2026-12-14):** `src/rehearsal/notes.ts`, `safety.ts`, `journal.ts`, `invariants.ts` and `violations.ts`.
  - **Hand-written histories of the double junction,** in `test/rehearsal/safety.test.ts` and `journal.test.ts`. Each invariant finds what it's for at the tick it happens, with `until` when it stops, and passes the near misses: a train entering a section the tick after another leaves it, or on the same tick; points thrown the tick after a train clears them; a shortening refused under approach locking, with S1 at danger and the cab still showing S2; and authority to S2 with a train just past it on T5. Each gives the same violations with entries of every other kind mixed in, and plant records it doesn't use. `noCollision` and `noPointsUnderTrain` give the same violations with the plant's incident left out of the history as with it in.
  - **The rush in Rehearsal.** `test/rehearsal/scenario.test.ts` passes all six on the rush with no faults, with every node killed in turn, and with the plant's member cut off for 20 s.
  - **Every earlier test.** All 751 tests of milestones 1 to 4 ran with every plant judged. One was flagged: `test/interlocking/authority.test.ts` stands two trains apart on T1 on purpose, to show the second is refused at the berth. That breaks `noCollision`'s rule of one train per section, but they never touch, so the plant records no incident. It's marked `unsafeOnPurpose`, saying why. `test/setup/every-plant.test.ts` shows the check sees every plant and in-memory journal a test makes, finds a collision and a conflict, and leaves out a record that has an incident.

## Consequences

- The project's claim rests on the five plant invariants. `noConflictingRoutes` says where the claim broke when it does, and is the one T6's interlocking bugs should trip first.
- `noCollision` is stricter than the plant: two trains on one section that never touch break it. Fixed-block signalling never allows that, and permissive moves would have to revisit it, as 0011 says of the approach check.
- `noOverrun` marks an overrun `expected` when the train was braking late within the shortest overlap (T4, [0011](0011-movement-authority-is-a-lease.md)), and reports every other one. The marking reads the plant's `fault` notes, which say which train braked late, by how much and at what rate, so it's judged on the plant's record like the rest.
- Judging every test's plant makes each test of the railway working a near miss the invariants must pass, at a few milliseconds a test.
- Walking ahead of each cab train every tick costs time in proportion to the plant's notes, not the run's messages, so a run's invariants take milliseconds beside its seconds of simulation.
