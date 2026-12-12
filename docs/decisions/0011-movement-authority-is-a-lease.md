# 0011. Movement authority is a lease the area grants and the train holds, and lineside signals are for trains driven by sight

- **Status:** Accepted
- **Date:** 2026-12-11
- **Milestone:** 2

## Context

The roadmap's open question 2 asked which signalling to model: lineside signals that drivers obey, in-cab authority, or both. Milestone 1's trains read lamps, and a lamp drops to danger whenever its area goes quiet ([0010](0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)). In a cluster an area can go quiet for a whole failover, and while it does nothing can tell a train how far it may still go. Whatever the train holds has to stay safe through that without the area. Troupe's leases solve the same problem for a node's shards: a grant with a deadline, which the holder gives up early by its own clock.

## Decision

**An area grants a train movement authority**: permission to run to an end, a signal, the end of the track or a boundary into the next area, along routes it has set and cleared, until a deadline. It's a lease, timed as Troupe's are:

- **The train asks, and the area answers.** Each report over the radio is a registration, a renewal and an acknowledgement at once. The area answers every one with the authority it holds for the train and `ttlMs` (60 s). The train measures its deadline from when it sent the report, less a margin. The area counts the authority live until `ttlMs` after it last answered, on its own clock. The answer comes after the report, so the train's deadline is the earlier, and no two clocks are compared.
- **A train registers at a berth**: its head in the section right behind one of the area's signals, facing it, the section known occupied, and no other train's authority over it. It's given authority to that signal, so it stands. A train the area already knows registers again at a berth once it has turned round there: standing still, at a signal its authority doesn't already end at, with no authority beyond the section it stands in, so it can't still be running on any.
- **The authority grows only as routes clear.** When a route's signal clears, the train whose authority ends at its entrance has it extended to the route's end, in the same append as `signalCleared`. The journal never lags the authority, as it never lags the lamp ([0009](0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md)). A route clears once per setting and a berth registers one train, so no two trains ever hold authority to one signal.
- **Cancelling shortens, and the train must agree.** A route cancelled under a train's authority shortens it to the route's entrance. The area keeps the authority it replaced, as what the train may still be running on, until the train reports holding the shortened one, or refuses it because it can't stop short, when the area takes back the shortening.
- **A route a live authority may reach into is never released**: not by approach locking's timer, not by cancelling. It stops reaching once the train acknowledges a shortening, or its tail has left the route, or the deadline passes on the area's clock. Then the area journals `authorityLapsed` and forgets the train, and milestone 1's rules apply. A train standing still, alone in a route's approach or in its last section, lets the route or its overlap go at once. Once its overlap has gone and the route holds only that last section, the train lets the whole route go too. Otherwise the route would hold the section until the train left it, and a route out the other way, which conflicts with it, could never be set. That happens at a platform at buffers, where a train turns round, and on a passing loop, where a train stands while another passes the other way. The section stays occupied, so no route into it can clear. T5 released only routes to the end of the track. T8 found the loop's deadlock and widened the release.
- **A train is handed on at a boundary.** An authority that reaches a boundary signal ends there, and the area tells the next area to expect the train. The next area accepts it as if it had registered at that signal, before it arrives, so a route that clears from the signal extends it. The current area's answers then say the train has been accepted, and the train reports to both areas, joining their authorities at the boundary signal. The current area forgets the train once its tail has left and every section of its routes has released. A boundary route's overlap, in the neighbour, may still be on its timer by then.
- **A restarted area counts every authority as live for `ttlMs` from the restart**, since it can't know when it last renewed one, as approach locking's timer restarts in full.
- **`ttlMs` must be longer than any train takes to stop from line speed.** The area checks it against the layout's line speed and `slowestBraking` when it's built, and throws if not.

**Lineside signals stay, for trains driven by sight and for the panel.** A cab train doesn't read lamps. A lamp that drops to danger in front of a cab train holding authority past it isn't a SPAD, and the plant records `authorityOverrun` against what the cab shows instead.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Lineside signals only | A train stopped by a lamp that dropped because its area went quiet stops at once, wherever it is. A failover becomes a string of emergency brakings, and the lease parallel, the point of the project, is lost. |
| Authority with no deadline, withdrawn by message | A train that never hears the withdrawal, because its radio or its area is down, runs on for ever. Troupe delivers at most once. |
| The area times the deadline from when it granted, the train from when it heard | Both measure from an event the other doesn't see, and the train's deadline could fall after the area's by the radio's latency. Measuring from the train's own report puts it before, by construction. |
| Journal every renewal | A journal entry every 5 s per train, for a deadline a restart can't trust anyway. Counting from the restart is safe, and costs one `ttlMs` of held routes after it. |
| Lapse by time alone, without an event | A train that reports again after its deadline, or after a restart, would be renewed over routes released since. Journaling the lapse makes forgetting it a decision. |

## Evidence

Accepted. T5 built the area's side, T6 the train's, T9 ran it on three nodes, and T10's example runs it in CI.

- **T5 (2026-12-11):** `src/interlocking/authority.ts` and `trains.ts`, pure, beside the fold, and the area actor, which answers reports over the radio. In `test/interlocking/authority.test.ts`, with the radio driven by hand:
  - A train registers at a berth and nowhere else.
  - `authorityGranted` is persisted in the same append as `signalCleared`, before the train hears.
  - A cancelled route stays approach locked past its own timer until the shortening is acknowledged, or until `ttlMs` after the train's last renewal on the area's clock, and is released within 100 ms after.
  - A refused shortening keeps the route while the train runs through it, releasing section by section.
  - A restart 29 s after the last renewal holds the route until `ttlMs` after the restart.
  - A train standing in a route's last section has its overlap released on its next report.
  - `ttlMs` shorter than line speed over `slowestBraking` throws.
  - Every journal the tests write is folded event by event, and no two trains ever hold authority to one signal.
- **T6 (2026-12-11):** the train's side, in `src/train/` ([0012](0012-a-trains-computer-keeps-nothing.md)), in `test/train/computer.test.ts`, on a slow train given authority to the edge of the layout:
  - With its radio cut 5.7 s in, the train stands at 58.4 s, before its own deadline at 60.0 s and the area's `authorityLapsed` at 65.1 s.
  - With its computer's clock 5% slow, on a system with a `scaledScheduler` at 0.95 over the area's, it stands at 61.5 s, before the area counts its authority over at 65.4 s.
  - With its clock 15% slow, the area counts its authority over at 62.2 s while the train is still running at 2.2 m/s. It stands at 64.9 s, by its own deadline, with no incident: the plant can't tell, but the area has already released what the train still thinks it holds.
  - The test runs 15%, not the 10% the spec first planned, because a live computer brakes for its deadline as if it might die, and so stands `holdMs` (2.2 s) before it. That adds to the margin: a live computer is safe up to about 12% slow, a dead one, whose cab brakes only `cabHoldMs` after its last drive, up to about 8%. At 10% the train stood in time, which showed nothing.
  - A train turns round at a terminus platform: the route into the platform is released as it stands at the buffers, and it registers again at the signal facing out, and departs.
  - Every run ends with no incident, and no two trains holding authority to one signal after any event.
- **T7 (2026-12-11):** handoff between areas, in `test/train/handoff.test.ts` on the two-area test layout ([0013](0013-areas-meet-at-the-fringe.md)). Authority joins across the boundary without the train braking. The area it leaves journals `trainLeft` in the same append as the release of its last section, and answers its next report `left`.
- **T8 (2026-12-11):** a train standing on the passing loop's main line, with its overlap gone, lets its route go, so the opposing train's route into the loop line can be set. Before this, the network's hour deadlocked at the loop ([0014](0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). An area also forgets a train's last report when it lets the train go. Otherwise a train coming back much later was answered from its old report, and given authority already over (`test/train/handoff.test.ts`).

- **T9 (2026-12-11):** on three nodes, in `test/network.test.ts`, measured on an Apple M5 Pro with Node 26.12.1. A train running at speed, with authority far enough ahead, whose area's node is killed, runs on without its speed reaching 0 while the area fails over to another node and answers it again. With leases of 45 s, killing each node in turn, the killed node's trains brake to a stand within their authority and run on when their computers come back.
- **T10 (2026-12-11):** `npm run example:network`, with and without `--kill node-2 --at 20m` narrates each authority granted, extended and shortened, and each handoff. With node-2 killed, the area it held fails over while its trains run on on the authority they hold, with no incident. Both runs are in CI (`test/example-network.test.ts`).

## Consequences

- **Failover must be quicker than the lease.** A computer away for longer than `ttlMs` less `renewMs` finds that its area has let its authority lapse and forgotten the train. A train standing on a berth registers again, but one that braked to a stand between berths can't, and stays there until a signaller moves it by hand, which milestone 3 must offer. T9 first ran its kills with 60 s cluster leases and stranded a train that way. Troupe's default leases fail over in about 10 s, well inside the 60 s authority.
- A train holds no more than the area has journaled, so after any restart the area knows how far every train may think it can go.
- A quiet radio costs a route held for up to `ttlMs` after cancelling: up to a minute of track nobody else can use. That's the price of not trusting silence.
- Releases now depend on what a train reports as well as on track circuits: registering, `trainStopped` and acknowledgement each also require occupancy to agree. Milestone 5's odometry faults will test whether that's enough.
- Two trains in one section, which this milestone never does, would look like one to the approach check. Permissive moves would have to revisit it.
