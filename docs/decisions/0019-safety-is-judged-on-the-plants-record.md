# 0019. Safety is judged on the plant's record, noted into the run's history; the journals are checked only for what the interlocking decided

- **Status:** Proposed
- **Date:** 2026-12-14
- **Milestone:** 4

## Context

Rehearsal checks each run against invariants. An invariant only gets the run's history, never the live system. Signal Box's claim is that no two trains ever meet, so the claim has to be judged on what really happened on the railway, not on what the control system believed ([0001](0001-the-plant-and-the-control-system-are-kept-apart.md)). The plant already records incidents. But if the invariants only repeated the plant's incidents, a bug in how the plant judges a collision would hide one. And some failures leave no incident at all, such as authority over a train that hasn't been reached yet. Milestone 7 mutates the interlocking and runs the invariants each time, so they also have to stay fast and need no cluster.

## Decision

**Six safety invariants, each a pure function of a history** (`check(history)`), in `src/rehearsal/`, each built from the layout. They're listed gravest first, the order Rehearsal shrinks a failing seed for: `noCollision`, `noPointsUnderTrain`, `noRunThrough`, `noOverrun`, `noUnsafeAuthority`, then `noConflictingRoutes`. `railwayScenario` checks them, then the liveness invariants and Troupe's (below), unless it's given other invariants.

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

**Liveness is judged the same way, after safety** (T5). `railwayInvariants(timetable)` lists the six, then two of the railway's own, then Troupe's `oneLiveInstance` and `recovers`:

- **`timetableRecovers`, on the plant's notes and the timetable.** Each train has its progress points: each call's berth, entered facing the signal or faced once it changes ends, then the end of its last working, or leaving the railway there. Once the faults end, the railway may not stand still for longer than `withinMs` while trains are on it or due: some train must reach its next point, enter the railway or leave it. It's judged on the railway as a whole, not train by train, because on the rush a train rightly waits up to eleven minutes for a single line. A train that never moves again is found once the trains it might be waiting for have gone. `withinMs` is the longest the rush stands still with no faults, 225 s measured and 230 s set, plus a failover (10 s), an authority's lease (60 s) and approach locking's timeout (120 s): seven minutes in all. A spell in which a train stands where no signal's approach reaches is `expected` (0011), and so, since T8, is one in which a train stands past the end of authority it overran, or a signal it passed at danger, and hasn't moved the timetable on since, by reaching a progress point or being placed again: nothing but a signaller sends it on, however far it rolls on as it brakes, and wherever it registers again. `noOverrun` judges the overrun itself. A run cut short before a spell's time is up has nothing to judge.
- **`noRoutesLeftLocked`, on the journals.** When the run ends, every route an area holds (set, cleared, approach locked or releasing), every overlap it holds for a neighbour, and every train lock, is for a working still running by the dispatcher's journal. Each area's and the dispatcher's events are folded with their own `onEvent`, as `noConflictingRoutes` folds them. Leftover locks are what the control system decided, so they're judged on its journals. A route held under a train that overran, standing in it until a signaller sends it on, is `expected`, as the standstill behind it is (T8's hunt).
- **Troupe's two, last.** `oneLiveInstance`, over every entity type, and `recovers` within 30 s, since an area or a train's computer running twice at once is the cluster's failure, not the railway's, and belongs in the same run. The scenario runs no workload, so Troupe's operation invariants don't apply.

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
| `timetableRecovers` train by train: each train reaches its next call within `withinMs` of the faults ending (the spec's first sketch) | On the rush with no faults a train waits up to eleven minutes for a single line, so `withinMs` would be over fifteen minutes and no run would ever be judged |
| An invariant that walks the track with its own copy of the layout's geometry | A second walk would have to agree with the plant's on every joint. The plant's `beyond` only reads the layout, so sharing it can't hide an incident |

## Evidence

Proposed. T3 builds and tests the invariants. T6's planted bugs prove each one catches what it's for, from random seeds.

- **T3 (2026-12-14):** `src/rehearsal/notes.ts`, `safety.ts`, `journal.ts`, `invariants.ts` and `violations.ts`.
  - **Hand-written histories of the double junction,** in `test/rehearsal/safety.test.ts` and `journal.test.ts`. Each invariant finds what it's for at the tick it happens, with `until` when it stops, and passes the near misses: a train entering a section the tick after another leaves it, or on the same tick; points thrown the tick after a train clears them; a shortening refused under approach locking, with S1 at danger and the cab still showing S2; and authority to S2 with a train just past it on T5. Each gives the same violations with entries of every other kind mixed in, and plant records it doesn't use. `noCollision` and `noPointsUnderTrain` give the same violations with the plant's incident left out of the history as with it in.
  - **The rush in Rehearsal.** `test/rehearsal/scenario.test.ts` passes all six on the rush with no faults, with every node killed in turn, and with the plant's member cut off for 20 s.
  - **Every earlier test.** All 751 tests of milestones 1 to 4 ran with every plant judged. One was flagged: `test/interlocking/authority.test.ts` stands two trains apart on T1 on purpose, to show the second is refused at the berth. That breaks `noCollision`'s rule of one train per section, but they never touch, so the plant records no incident. It's marked `unsafeOnPurpose`, saying why. `test/setup/every-plant.test.ts` shows the check sees every plant and in-memory journal a test makes, finds a collision and a conflict, and leaves out a record that has an incident.

- **T5 (2026-12-14):** `src/rehearsal/liveness.ts`. Hand-written histories of the demo network in `test/rehearsal/liveness.test.ts`: `timetableRecovers` finds a train that never moves again, a timetable that never starts and trains due that never enter, judges only from when the faults end, judges nothing in a run cut short, and marks a train standing where no approach reaches as expected but not one at a berth. `noRoutesLeftLocked` finds a route left set for a working that has ended, and an overlap and a train lock held for no working, and passes the same held for a working still running. A fault-free run of the rush stands still for at most 225 s. The rush passes every invariant with no faults, and with the plant's member cut off for 20 s (`test/rehearsal/scenario.test.ts`). In the first hundred seeds of the `all` mix, `timetableRecovers` fails 28 of them, most from the radio storm of the spec's open question 9, and `noRoutesLeftLocked` five.

- **T6 (2026-12-14):** the planted bugs, `src/interlocking/planted.ts`, `src/train/planted.ts`, `src/dispatcher/planted.ts` and `src/rehearsal/planted.ts`, hunted with `npm run hunt -- --planted <bug> --seeds 1..1000` in contract mode, each stopping at its first find, at d2c04b7 with T6's changes. Each found bug is the lowest seed whose run broke an invariant on its row with the bug and passed it without, shrunk for that invariant alone. Its line replays in `test/rehearsal/planted.test.ts`, with the bug and the same violation, and without it, as the site would, clean.

  | Bug | Mix | Seeds run | Found at | Invariant | Faults | Shrink runs |
  | --- | --- | --- | --- | --- | --- | --- |
  | `no-conflict-check` | railway | 17 | 1 | `noConflictingRoutes` | 21 → 0 | 6 |
  | `points-unlocked` | railway | 1,000 | tolerated | | | |
  | `clears-on-occupied` | railway | 40 | 13 | `noUnsafeAuthority` | 22 → 1 | 38 |
  | `releases-at-head` | railway | 1,000 | tolerated | | | |
  | `trusts-old-occupancy` | nodes, all | 1,000 each | tolerated | | | |
  | `deadline-from-answer` | railway | 1,000 | tolerated | | | |
  | `no-single-line-claim` | railway | 27 | 2 | `timetableRecovers` | 21 → 0 | 8 |
  | `keeps-leftover-routes` | nodes | 24 | 2 | `noRoutesLeftLocked` | 39 → 1 | 86 |

  - **Tolerated, with why.** `points-unlocked`: every train the area knows is held by its route's lock or its own train lock, and `setRoute` checks both before the points' locks (`test/interlocking/planted.test.ts`). `releases-at-head`: a section released at the head is still behind its route, which stays in the conflict table until the tail leaves its last section; on every built-in layout it changes no answer to `setRoute` and no aspect (the same file). `trusts-old-occupancy`: a restarted area has every set of points unknown, so clears nothing over points, and refuses routes until the field's first full report replaces every section (the same file). `deadline-from-answer`: the lease does run late (`test/train/computer.test.ts`), but radio delays of 10 s on eight trains break no safety invariant, since the area still holds the track locked for each (`test/rehearsal/tolerated.test.ts`, as T5's drift test found for drift).
  - **Not yet shown:** `noPointsUnderTrain` and `noRunThrough` have no planted bug found, and `noCollision` broke on one seed of `clears-on-occupied`'s hunt but isn't the invariant any line records (the milestone's open question 11).
  - **The hunt's baseline,** checked with public calls, never had to reject a shrunk line: each was clean without its bug.

- **T8 (2026-12-15):** the hunt's standstills after a train braking late overran its signal, as `noOverrun` expects of a fault of the train's own, and stood past it with the trains behind it waiting. They were 106 of the 122 failures of seeds 1 to 100 at 176220d. `timetableRecovers` marks such a spell `expected`, in `test/rehearsal/liveness.test.ts`. At first it took a train that entered any section after its overrun as sent on. Eight standstills left at b2dda11 were behind u2, which overran L_S2 braking late, rolled on two sections, and stood there, never shown a new end of authority. A train then waited for a signaller until its cab showed a new end. In round 1, 18 of the 33 failures were standstills that this rule now expects. On the one traced, seed 1000 of `all` in contract mode, u2 overran L_S2 and registered again at L_S4, off its working's path, where the dispatcher had no route for it. A train now waits for a signaller until it reaches its next progress point. In round 2, u2 overran J_S10 with its tail in L_T13, inside L_S6-J_S10, and its working ended under a radio cut. `noRoutesLeftLocked` now marks a route held under such a train `expected` too (`overran-in-route`, in the same file).

## Consequences

- The project's claim rests on the five plant invariants. `noConflictingRoutes` says where the claim broke when it does, and is the one T6's interlocking bugs should trip first.
- `noCollision` is stricter than the plant: two trains on one section that never touch break it. Fixed-block signalling never allows that, and permissive moves would have to revisit it, as 0011 says of the approach check.
- `noOverrun` marks an overrun `expected` when the train was braking late within the shortest overlap (T4, [0011](0011-movement-authority-is-a-lease.md)), and reports every other one. An end with no overlap beyond it has nothing to absorb that, so the train's computer plans toward it as if braking late by the shortest overlap, and a train braking late within it stops by the end (T8). The marking reads the plant's `fault` notes, which say which train braked late, by how much and at what rate, so it's judged on the plant's record like the rest.
- Judging every test's plant makes each test of the railway working a near miss the invariants must pass, at a few milliseconds a test.
- Liveness judged on the railway as a whole misses a train left standing while others still have somewhere to go, until they've gone. A once-through timetable always runs out of trains, so the miss lasts only until the railway empties, and `noRoutesLeftLocked` sees what it leaves behind.
- Walking ahead of each cab train every tick costs time in proportion to the plant's notes, not the run's messages, so a run's invariants take milliseconds beside its seconds of simulation.
