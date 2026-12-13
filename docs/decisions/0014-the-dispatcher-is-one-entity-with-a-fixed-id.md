# 0014. The dispatcher is one sharded entity with a fixed id, and avoids deadlock by claiming single-line stretches

- **Status:** Accepted
- **Date:** 2026-12-11
- **Milestone:** 2

## Context

Trains need routes set in front of them, in the order the timetable says, across three areas. Each area knows only its own track, so whatever sets routes must see the whole railway. It must also keep two trains from facing each other on the single line, where each would wait for the other for ever. Nothing about that is unsafe, so the interlocking won't stop it. Troupe has no cluster singleton (roadmap, "Asks of Troupe"), and the dispatcher must survive its node dying as an area does.

## Decision

**One persistent entity, of type `dispatcher`, with the fixed id `main`,** stands in for a singleton. Its journal is `dispatcher-<timetable id>`. In T8, in one process, it's a persistent actor; from T9 it's a sharded type on the cluster with `remember: true`, with no change to what it journals, so it starts on another node as soon as its shard does. `createNetwork` wakes it once the cluster is up, and again every few seconds in case a wake is lost. It has no power the signaller won't have in milestone 3: it asks areas to set routes, cancels routes, and tells a train to change ends. It never commands the plant.

**It polls, and decides from what the areas say.** Every `pollMs` (1 s) it asks each area for its status, piping each answer to itself on its own, with a timeout. An area that doesn't answer counts as down for that poll: its sections count as occupied, and nobody it knows has ended a working. Once every area has answered or timed out, a pure `decide` takes the statuses and the dispatcher's state, and returns events to journal, routes to ask for and trains to turn round. Trains go in timetable order of their current working, so the earliest-due asks first. A refused route is asked for again on the next poll, and that is holding.

**It cancels routes left with nothing to do,** as a signaller would after a failure. On each poll it cancels, in each area that answered, any route `releasing` with no train's authority through it and every section it still locks known to be clear, and any route `cleared` with no train's authority through it or ending at its entrance. The first is left by a train that ran through while its area was down, so the area never saw its sections release: the cancel approach locks it, and its timer lets it go, by milestone 1's release rules in `src/interlocking/release.ts`. The second is left set for a train that has gone. Both are read afresh from the areas each poll, so nothing about them is journaled, and a cancel is asked again on every poll until the route moves on. Every train the dispatcher runs is driven from its cab, so a cleared route no authority reaches has nobody coming to it. A signaller's route for a train driven by sight would look the same, which milestone 3 must remember.

**It can be paused,** for a signaller to work the railway by hand: told `pause`, it journals `paused` and polls nothing until told `resume`. Pausing is a decision, so it's journaled, and a restarted dispatcher stays paused.

**The signaller works beside it.** On the panel a visitor can set and cancel routes with the dispatcher on, as a signaller beside an automatic route setter would. The dispatcher doesn't tell the visitor's routes from its own: it cancels a cleared route no train's authority reaches, so a route set for no train goes within a poll or two. Every train on the site is driven from its cab, so that route has nobody coming to it, which settles what this record said milestone 3 must remember. With the dispatcher off, routes stay as they're set, and trains wait at their signals for the visitor to route them. What the dispatcher refuses and cancels is said in its log, under the names `DISPATCHER_LOG` exports, so the demo's log tells the visitor why a route went, or why a train waits. It says them on every poll; the worker tells each once while it repeats. Its log is an observer, not part of the run, so this changes nothing the dispatcher decides or journals.

**It journals its decisions, not the railway.** It journals each working started, leaving and ended, each call it saw a train stand at and when, each departure from a call, each claim made and released, and, for a repeating timetable, each cycle whose workings have all ended. Once a cycle has ended its state lets that cycle's workings go, so the state holds only the cycles still running, however long the timetable has run. It never journals where trains are or which routes are set. A restarted dispatcher learns that again from the areas on its first poll, and its journal tells it what it had already promised. A call's dwell runs from the journaled time, so a restart doesn't restart it.

**A working that leaves the railway ends once it's leaving and no area knows its train.** It's leaving once the route that runs off the railway is set for it, or its train's authority is seen to reach the end of the track, whichever the dispatcher sees first. An area also forgets a train whose authority lapses, which is still standing somewhere on the railway. Before it's leaving, a train no area knows is one of those, so its working goes on, and the dispatcher sets its routes once the train registers again. Milestone 3's T3 found this.

**Calls are seen on the train's report.** An area's status includes each known train's last report: its head and speed. A train calls at a signal once it reports standing still on the signal's berth section, facing it. Changing ends at a buffer stop is a call there, of no dwell unless the timetable gives one.

**Deadlock is avoided by claims.** A single-line stretch is claimed for one train, together with a place to stand beyond it: the last section of the first route that runs past the stretch. The dispatcher asks for no route onto a stretch until it holds that claim. It claims only a stretch no other train holds, and a place no other train holds. A train that starts standing at a signal claims the section it stands on. A stretch is let go once it's clear and its train is past it or on to its next working. A place is let go once it's clear and its train is past it on the working it's on now.

The interlocking knows nothing of claims. A dispatcher that gets them wrong can deadlock the railway, but can't make it unsafe, which is what milestone 4's liveness invariants are for.

## Alternatives considered

| Option | Why not |
| --- | --- |
| A dispatcher per area | Each sees only its own track, so none can tell that two trains are heading onto the single line from either end. They'd need a protocol of their own to agree, which is a singleton by another name. |
| Wait for Troupe to add singletons | It blocks milestone 2 on Troupe. A fixed id gives the same placement, at the cost of a failover as slow as any entity's (milestone 2's open question 4). |
| Direction-of-traffic locking in the interlocking | The real railway's answer, and it makes deadlock impossible for any signaller. But it moves a liveness rule into the safety system, and milestone 4 wants a dispatcher that can get it wrong, so the hunt has a liveness failure to find (open question 9). |
| Journal where trains are, or which routes are set | It would go stale at once, and the areas are the truth anyway. A restarted dispatcher that trusted it would act on a railway that has moved on. |
| Claim a stretch without a place beyond it | A train can run through the stretch and then stand on it, waiting for its next route. That holds the stretch, and the train from the other end, until it moves, and two trains can still meet face to face at the loop's points. |
| One ask of every area, through `Promise.all` | The test kit's `settle` can't see an ask that only times out as time passes, so an area that never answers hangs the test. Piping each ask on its own keeps every wait on the scheduler. |

## Evidence

Accepted. T8 ran it in one process. T9 ran it on three nodes, as a sharded entity, through node failures.

- **T8 (2026-12-11):** `src/dispatcher/` and `src/timetable/`, on the demo network, measured on an Apple M5 Pro with Node 26.12.1 (`npx vitest run test/dispatcher`).
  - **The whole hour.** `timetables/network-hour.json` has 8 trains and 12 workings. It runs to its end at 3,395 s of virtual time, in about 2 s of wall time, with 112 dispatcher events. The checks, all made on the plant's record (`test/dispatcher/dispatcher.test.ts`):
    - Every call is kept for at least its dwell, less one tick.
    - Every train that starts standing waits for its time.
    - Two trains cross at the loop.
    - Four turn round at the terminus.
    - No train faces another on a stretch.
    - The plant records no incident.
  - **The diamond.** Two trains whose routes cross there are taken in timetable order, both ways round. The second stands at its signal while the first is on the diamond, and the second's route is set only after the first's is released.
  - **Deadlock.** `crossing.json` sends one train up the single line while another comes down. With `singleLines` removed from the layout, the two meet face to face at the loop's east points and stand there for good. With claims, the down train waits in its platform until the up train has passed, and both workings end by 900 s.
  - **Restarts.** Restarted every minute of network-hour, and once each at minutes 9, 17, 34 and 52, the dispatcher keeps the same calls and ends every working no more than 15 s later than with no restart, with no claim doubled (`test/dispatcher/restarts.test.ts`). In practice no working ended later at all. Each restart falls at a different moment within the poll, so some lose asks in flight.
  - **What the tests found.** The restart runs found that an area kept the report of a train it had let go. When that train came back to the area a quarter of an hour later, the area answered its old report, and the train dated its new authority from it, already expired. Areas now forget a train's report when they let it go. The whole hour also found a deadlock at the loop, described under Consequences.

- **T9 (2026-12-11):** the sharded type `dispatcher`, with id `main`, on three nodes, in `test/network.test.ts`, measured on an Apple M5 Pro with Node 26.12.1.
  - network-hour runs to its end on three nodes with the same calls as in one process, every call kept for its dwell, no claim doubled, no stretch faced both ways, and no incident, in about 15 s of wall time.
  - Killing each node in turn and starting it again, twice over at different minutes, the dispatcher and everything else on the killed node come back on the other two, and the timetable ends with the same calls and no incident.
  - **What the kills found.** A train ran through two boundary routes while their area was down, which left both `releasing` for good and blocked the trains behind it. And the area, back again, asked its neighbour to expect a train that had already crossed and left the railway. The neighbour accepted it, the dispatcher set routes for it, and they stayed cleared after its authority lapsed, blocking another train. Before the dispatcher cancelled such routes, the hour never ended (`test/dispatcher/stranded.test.ts` reads both from an area's status).
- **T10 (2026-12-11):** the dev view turns the dispatcher off and on with `pause` and `resume`, journaled as `paused` and `resumed`, so a restarted dispatcher stays off. Paused, it polls nothing, so it sets and cancels no routes and turns no train round, and a signaller sets routes by hand (`test/dispatcher/pause.test.ts`). `npm run example:network`, with and without `--kill node-2 --at 20m` narrates each route set and each refused, each claim, and each crossing.

- **Milestone 3's T2 (2026-12-12):** a repeating timetable. The dispatcher keys each working by its cycle, `1T01@2`, and takes the trains of every cycle that has begun, in timetable order, so a late cycle's trains go before the next cycle's. Its `trains` option is now a function that reaches any train's computer, since a repeating timetable's trains never stop coming. Over three cycles of network-hour no claim is doubled and no stretch is faced both ways. With the dispatcher stopped for ten minutes before the hour, both cycles end (`test/dispatcher/repeat.test.ts`). That run found `SL1` listed too short in the layout ([0005](0005-layouts-are-data.md)). Over six hours of railway time the dispatcher journals 116 events an hour, the same every cycle.
- **Milestone 3's T3 (2026-12-12):** on three nodes with leases of 90 s, longer than the authority, a node holding a running train's computer was killed for five minutes. Train `u4`, standing at its first signal, had its authority lapse, and its area forgot it. The dispatcher took that for the train having left the railway, ended `2W02` with `u4` still standing there, and the hour never ended. Workings that leave are now `leaving` first, and each that leaves network-hour is leaving once (`test/dispatcher/dispatcher.test.ts`). A working whose train no area knows ends only once it's leaving (`test/dispatcher/stranded.test.ts`). The killed run ends, with no incident (`test/network.test.ts`).
- **Milestone 3's T5 (2026-12-13):** in the live run, with the dispatcher on, a route the visitor sets for no train is cancelled within 2 s of railway time, and the log says so once. A refusal the dispatcher repeats every poll is told once until it has gone unsaid for 5 s (`test/worker/working.test.ts`, and in Chromium, `e2e/working.spec.ts`). With it off, routes set by clicks stay set, conflict and cancel by the interlocking's rules alone.

## Consequences

- The dispatcher can be stopped at any moment and loses nothing the areas don't know. The cost is a poll or two of asks thrown away.
- Claims are coarse. A train holds a whole stretch, and the place beyond it, from its first route onto the stretch until it is clear of both, so the single line carries one train at a time even where two following trains could share it. That's enough for an hour's timetable, and milestone 3's signaller can do better by hand.
- The areas' status grew each train's last report, so the dispatcher reads positions the train reported, not positions on the plant. A train that misreports its position could keep the dispatcher from seeing a call, which milestone 5's odometry faults may find.
- The hour found a deadlock the claims don't cover. With conflicts at route level, a train standing on the loop kept its route set, which blocked the opposing train's route into the other loop line. The interlocking now releases any route whose train stands alone in its last section with the overlap gone ([0011](0011-movement-authority-is-a-lease.md)).
- The log showed the tidying at work with no failure (milestone 3, T5). On network-hour, seed 1, the dispatcher cancels each boundary route a train has just crossed, `J_S2-L_S7` first: it's still `releasing` when the area behind lets the train go, half a second after the train's tail clears it, so it has nothing in it and no authority through it. The area approach locks it for up to 2 min. That's never unsafe, but it may hold the track longer than the area's own release would, if the area would have released it a cycle later. Milestone 3's open question 10.
