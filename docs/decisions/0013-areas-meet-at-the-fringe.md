# 0013. Areas meet at the fringe: each reads its neighbours' boundary sections, and locks overlaps in a neighbour by its consent

- **Status:** Accepted
- **Date:** 2026-12-11
- **Milestone:** 2

## Context

Milestone 1's layouts were one area each, and its checks forbade a route, an overlap or an approach to cross into another. A network of areas has to let trains run from one to the next. A route must stay inside one area, so setting it is one entity's decision ([0002](0002-an-interlocking-area-is-the-sharded-entity.md)). But a route that ends at the edge of its area still needs an overlap beyond its exit signal, and approach locking needs to see trains coming from behind its entrance, and both of those are track in the neighbour.

## Decision

**A signal belongs to the area it faces into,** the area of the track it protects. That area commands its lamp, and its routes are that area's. At the end of the track, a signal belongs to its own section's area. A boundary signal stands at the end of one area's section, facing into the next, so it belongs to the next.

**Routes stay inside their area; approaches and overlaps may cross.** A route's sections are all in its entrance signal's area. A route that ends at a boundary signal is a boundary route: its exit signal and its overlap are in the neighbour. An approach may run back into a neighbour. An overlap that runs into one may not hold points, so boundaries go on plain line.

**An area's fringe** is the neighbour's sections that its routes' approaches and overlaps run over. The layout derives it, the field reports it to the area as well as its own objects, read-only, and the area never commands anything in a neighbour.

**Conflicts are global.** The conflict table is computed over every route in the layout, so a boundary route and a route in the neighbour that meets its overlap head-on conflict by milestone 1's rules, whichever areas they're in.

**A train is handed on by the area ahead accepting it.** An area that extends a train's authority to a boundary signal tells the next area to expect it there, every cycle until that area says it has. The next area journals `trainAccepted`, which gives the train authority to that signal before it arrives, as a registration there would. It refuses while another train's authority ends at the signal or covers its berth. Which trains the next area has accepted is per-run knowledge in the area behind, not journaled: after a restart it asks again, and the next area answers a train it already knows at once.

**A neighbour locks an overlap by consent, stated every cycle.** An area tells each neighbour, every cycle, the overlaps it wants locked there. The neighbour grants each that doesn't conflict with its own routes or the fringe locks it holds, journals it, and refuses the rest. A lock the wanting area stops listing is released. So a lost message, or either area restarting, ends with both agreeing again within a cycle or two, without a protocol of acknowledgements. The wanting area journals what the neighbour holds as knowledge, `fringeHeld`, forgotten on restart like an indication, and its boundary route's signal shows proceed only while it knows the overlap is held.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Routes that cross a boundary, set by both areas | Setting a route would be a transaction across two entities, which Troupe doesn't offer and 0002 exists to avoid. |
| Overlaps cut short at the boundary | A train that overruns its exit signal at a boundary would run into track nobody had checked or locked. The overlap is there for exactly that. |
| Each area locks its overlap in the neighbour directly | An area would command another's track, and two areas could each believe they held the same section. Consent keeps one writer per area. |
| A signal in the area of the section it stands on | A boundary signal would be commanded by the area behind it, while its routes, which decide when it clears, are the area ahead's. |
| Points allowed at a boundary | An overlap through points in a neighbour would need the neighbour to set and lock them for another area. Plain line costs nothing in a layout and keeps the lock to occupancy. |

## Evidence

Accepted. T2 built the layout side and T3 the fringe locks. T7 handed trains across a boundary, which proved it, and T9 did it on three nodes.

- **T2 (2026-12-11):** `src/layout/` puts each signal in the area it faces into (`Layout.signalAreas`), keeps routes inside their entrance signal's area, lets approaches and overlaps cross, stops an overlap with points that crosses, and derives each area's fringe (`Layout.fringes`). `layouts/network.json` joins the three built-in layouts in three areas, with boundary signals both ways at each boundary. Its 41 routes, its fringes and its 169 conflicting pairs match lists written by hand from the drawing, both ways, including the boundary routes' conflicts with the neighbours' routes that meet their overlaps head-on. Tested in `test/layout/routes.test.ts` and `test/layout/checks.test.ts`, and on a small two-area test layout, `test/fixtures/layouts/two-areas.json`.
- **T3 (2026-12-11):** `src/interlocking/fringe.ts`, pure, beside the fold, and the area actor, which takes its neighbours as refs, wired by `createSim` and `createNetwork`. The field reports each area's fringe with its own sections. In `test/interlocking/fringe.test.ts` on the two-area layout, a boundary route's signal stays at danger with its neighbour down, `setRoute` answers `neighbourUnavailable` after `fringeTimeoutMs` with the route still set, and the signal clears only after the neighbour journals `fringeLocked` and the wanting area `fringeHeld`. A train runs across, the boundary route's last section releases behind it on the fringe section's occupancy, the overlap on its timer, and the neighbour's lock with it. Each area refuses a route that conflicts with a lock it holds, and each refuses a lock that conflicts with a route it has set, which releases the boundary route at once with `fringeConflict`. In `test/interlocking/fringe-restarts.test.ts`, dropping the first `fringeWanted` or answer leaves both areas agreeing within two cycles, for locks and releases, and the crossing run once for each event of each area's journal, restarting that area right after it, never has the areas disagree for longer than two cycles, and ends as the uninterrupted run does, with no incident.
- **T7 (2026-12-11):** `expectTrain`, `trainExpected` and `trainAccepted`, in `src/interlocking/authority.ts` and the area actor, and `accepted` on the radio's authority, which the train's computer uses to report to the next area too. In `test/train/handoff.test.ts` on the two-area layout, with cab trains and their computers:
  - A train whose next area sets its route while the train is still two sections short of the boundary crosses at line speed, without its speed ever dropping. The next area journals `trainAccepted` before it grants anything.
  - With the next area stopped once it has locked the overlap, the train stands 20 m short of the boundary signal, on authority the current area keeps renewing. It stays there for 90 s. When the next area starts again, the current area asks again within a cycle, the next area accepts the train, the train holds both authorities, and it runs on once the next area's routes are set.
  - The area behind keeps the train for as long as any of it is on its track. It journals `trainLeft` in the same append as the release of the boundary route's last section, while the overlap is still locked, and the train drops that area's authority after its next report.
  - The crossing, run once for each of the 27 events of west's journal and the 31 of east's, restarting that area right after the event, always ends with the train gone off the far end, both areas' routes released, and neither area knowing the train, with no incident, and no two trains ever holding authority to one signal.
  - An area ignores a train handed on by an area it doesn't meet, and refuses one at a signal that isn't a boundary into it. A train it accepts and never hears from lapses after `ttlMs`.
- **T10 (2026-12-11):** `npm run example:network`, with and without `--kill node-2 --at 20m` narrates 20 handoffs at the two boundaries in network-hour, with no incident, with and without a node killed.

## Consequences

- A boundary is part of the layout: boundary signals both ways, plain line, and sections long enough to hold an overlap past the boundary.
- A boundary route's overlap is released on its timer, since whether a train has entered the next route under its proceed is the neighbour's knowledge, so the neighbour's track stays locked for `overlapReleaseMs` after each crossing. T7 kept it that way (the milestone's open question 12): an answer saying the next route had been entered could arrive late, after the same boundary route had cleared again for the following train, and release that train's overlap. Tying the answer to a train would need more handoff state, and the timer only costs capacity. The area behind doesn't wait for the overlap to let a train go.
- An area depends on its neighbour to clear a boundary signal. A neighbour that's down leaves the route set with its signal at danger, which is safe.
- The fringe is read-only, so a fault in reading it, such as a neighbour's section reported wrongly, can make an area wait but can't make it command anything outside its area.
