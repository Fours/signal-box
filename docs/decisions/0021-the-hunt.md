# 0021. The hunt: a million seeds pass on the fixed code, and what it found

- **Status:** Proposed
- **Date:** 2026-12-15
- **Milestone:** 4

## Context

Rehearsal runs the railway and its cluster under faults, seed by seed, and checks each run against invariants judged on the plant's record ([0019](0019-safety-is-judged-on-the-plants-record.md)). T5's first hunt, 10,000 seeds of each mix in contract mode, failed between 21% and 51% of them, and T2 and T4 had already seen some of the bugs behind that. A bug found by a seed is only worth something if it stays found: its run recorded for the site before the fix, the fix tested, and its line replayed on every later commit. And the claim the project makes, that no fault the hunt draws makes the railway unsafe or leaves it stuck, needs the hunt to pass at its full size on the fixed code.

## Decision

**The hunt runs in rounds.** Each failing seed is shrunk, traced from its history, its run recorded at the commit before its fix (`npm run hunt -- --replay '<line>' --record <file>`, into `data/0021-runs-<date>/`), fixed with a test of the rule it broke, and kept in `test/rehearsal/found.ts`. There `found.test.ts` replays its line on the code as it is now, with every invariant checked. A fix changes timing, which moves the failures, so each round runs again from seed 1. The rounds are 1,000 seeds of each mix in each mode, then 10,000, then 100,000, a million in all, with every thousandth seed run twice for determinism. One more round runs tight timings (milestone 4's open question 5).

**Each fix is its own commit,** named for its bug, so each recorded run names the commit it was recorded at, and the site plays the bug from a recording rather than from code that no longer has it.

**The hunt runs within a memory budget.** Each worker's heap is capped, and only as many workers run as fit in `--memory` (milestone 4, "A memory budget").

**Until the last round passes,** CI's short hunt knows each mix's and mode's failures in seeds 1 to 100 on the latest fix (`data/0021-t8/`), so it stays green on what the hunt has found and fails on anything new.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Fix everything T5 found, then hunt once | Each fix moves the failures, and some bugs hide behind others: the radio storm stood a train still for good in runs that also had other ways to stand still. Only a fresh round says what's left. |
| Record the runs after the fixes, with the bug planted | A planted bug is a copy of the bug, not the bug. The run a visitor watches should be the code that had it. |
| Shrink every failing seed | A shrink of a storm run took up to 18 s a run and 500 runs. Seeds are classed by what they break and where, and a few of each class are shrunk. |

## Evidence

Proposed. T8 proves it with the last round passing on every mix and mode, and the table below complete.

**What the hunt found:**

| Bug | Found by | Seed | Faults, shrunk | What went wrong | Fix | Commit |
| --- | --- | --- | --- | --- | --- | --- |
| `radio-storm` | `timetableRecovers` | 87, `all`, contract | 43 to 9 | A computer started again while its train stood inside the 20 m it stops short of a signal counted less than no room to the authority it was registered with, and refused it, though standing. The area answered with the same version, and the computer refused and reported again at once, up to 6,145 answers in ten seconds, for good. | A standing train takes up any authority, and a version already refused is refused again without a report. | 040d4dc |
| `release-after-restart` | `timetableRecovers` | 10, `all`, contract | 54 to 1 | A partition cut the terminus's node off for 7.6 s as a train ran out through a route the terminus had begun to release. Started again, it saw the sections the train had left come known clear from unknown, never from occupied, so none released, and the route held T_T4 and T_T5 for good. | A section that comes known clear from unknown, behind a train already releasing the route, releases as one that clears. | b99c789 |
| `blank-cab` | `noOverrun` | 48, `all`, contract | 52 to 2 | A node left as u2 ran, and its computer started again on another. It reported only to the area its head was in, which didn't know the train and answered with no authority, and the computer blanked the cab of a train still running on the next area's authority. | With no authority it holds, or past its deadline, a computer drives nothing while its train moves, so the cab brakes by itself under the display it shows. Standing, it holds the train at 0. | 82dc332 |
| `repaired-track-circuit` | `noOverrun` | 1, track circuits failing alone at ten times their rate, contract (T4's fail-safe test) | 19 to 4, shrunk outside the hunt | Milestone 4's open question 9. J_T16's track circuit failed to occupied after route J_S8-J_J7, its only section, to the edge of the layout, was set for u2. Repaired, it read clear, and the junction took that for u2 leaving: it released the route ahead of u2, two sections short of it at 20 m/s, and took its authority away. | The last section of a route to the edge releases on reading clear only once no train holding authority through the route has a step behind it that isn't known clear. | c2685f6 |
| `stale-drives` | `noOverrun` | 107, `all`, contract | 45 to 7 | u2's computer started again on another node as u2 ran at 18 m/s toward L_S6. The cab fell to its hold, two drives came in together and let it go, and the computer planned as if the train were where the cab's last reading put it, not where it had run on to. u2 braked too late, and passed L_S6. | Every drive names the reading it was planned from, and the cab ignores one from a reading its hold old or more. The computer plans on how far the train may have run since. | f7e85ee |
| `no-overlap-end` | `noRunThrough` | 1, `all`, contract | 44 to 1 | u1 turned round at the terminus and registered at T_S3, 258 m back, braking late by 170 m. A registration's end has no overlap beyond it, but the computer braked toward it as toward any end, and u1 ran past T_S3 and through T_P2, set against it for u4. | An authority says whether its end has an overlap. Toward one with none, the computer plans as if braking late by the shortest overlap. | 0473924 |
| `handoff-after-restart` | `noOverrun` | 237, `all`, contract (26, 61 and 259 the same) | 45 to 1, a disk hang | Every area restarted as u1 ran toward L_S7, the boundary into single. The junction asked single again to expect u1. Single had extended u1 past L_S7, no longer took it for the train it had accepted there, and never answered. u1 ran on the junction's authority to L_S7 alone, couldn't stop, and passed it. | A train the area knows, with authority running on from the signal's berth, is the train accepted there, and is answered as such. | 563f611 |
| `ran-on-past` | `noRoutesLeftLocked` | 385, `all`, contract (618 the same) | 50 to 4 | The terminus was cut off as u4 ran through T_S5-L_S8 toward single. Started again, it saw the route's sections only clear, so none released. u4 kept reporting to it, and its authority to the boundary was renewed for good, holding the route here and its overlap in single. | A train whose own report puts its head in the next area's track, past its boundary, with every section of its authority known clear, has left. | 62af15e |
| `unknown-at-exit` | `noRoutesLeftLocked` | 295, `all`, contract (222 the same) | 49 to 2, shrunk outside the hunt, keeping only plans the fix ran clean | u2's radio was cut as it drew up at J_S10, the boundary from single into the junction, and its authority lapsed in both areas as it stood there. Single heard it only as a train it didn't know, which, standing in the route's last section, didn't let the route go as one it knew would. | A train the area doesn't know, standing in a boundary route's last section, lets the route go. | 83e1f43 |
| `taken-up-in-route` | `noRoutesLeftLocked` | 94, `all`, contract (74, 485 and 660 the same) | 38 to 3, shrunk outside the hunt as `unknown-at-exit` was | b1's radio was cut for 56 s just after it was granted route J_S1-J_S4. Its computer stopped it inside the route, in J_T10, its authority lapsed, and no berth or approach could register it there: it stood for good, holding the route. | A train the area doesn't know, standing in a section a route still holds, facing its way, with the sections ahead locked and known clear and nobody else holding the route, is given the rest of it again (`trainResumed`). | c6b910f |
| `restart-before-release` | `timetableRecovers` | 12, `nodes`, contract (48 the same, and most standstills of seeds 1 to 100 at c6b910f) | 50 to 3 | The terminus restarted on the tick u1's tail left T_T15, the first section of T_S7-T_J6, before any of the route had released. T_T15 came known clear from unknown, which isn't proof the train left it, so the route held every section behind u1 for good, and u4 never left the terminus. | A known train's report releases the sections of its routes behind its head that read known clear, while its head's section reads occupied. | 176220d |
| `platform-held` | `timetableRecovers` | 63, `network`, contract | 34 to 5, shrunk outside the hunt | T_T3's track circuit failed to occupied as u1 ran through it into the platform at buffers, holding T_S7-T_J6's front. Repaired, it read clear with T_T4 clear too, as a flicker does, so nothing released. By then u1 had turned round and registered at T_S3, holding none of the route, which held T_T5 for good, so u4 never left. | In a route a train has entered, the front releases when it and every section up to an occupied one read known clear, and a route to the end of the track goes once it holds only the section a train stands in, facing either way. | 742bcce |
| `short-of-boundary` | `noOverrun` | 35, `all`, contract (89, `heavy`, the same at L_S8) | 52 to 7, shrunk outside the hunt | u2's computer started again on another node as u2 ran at 20 m/s toward J_S10, the boundary from single into the junction. It heard only single's authority, ending at J_S10. The junction, whose authority u2 had been running on, was moving node and didn't answer for ten seconds, and braking for J_S10 from too close to stop, u2 passed it. | Short of a boundary it can't stop at, the computer drives nothing, so the cab brakes under the display it shows, which the next area still holds. Accepted by a next area it hasn't heard, it reports every cycle. | |

**Found while tracing,** with no run of its own: `approachOf` gave up on a train at the toe of a set of points once the first approach through it failed its checks, though the toe is on one approach for each leg, so a train there could be left unregistered with the points lying for the other. No shrunk line needed it, so it has no recorded run (`test/interlocking/approach.test.ts`, 16a9a61).

**Round 1,** 1,000 seeds of each mix in each mode at 040d4dc, the storm fixed (`data/0021-t8/round-1/`): 3,397 of 10,000 runs failed, and every seed checked twice ran the same. Three of the summaries, chaos mode's `network`, `railway` and `heavy`, are labelled `040d4dc+changes`: the first fix was being written in the working tree as they ran, but the hunt ran the build of 040d4dc. Each failing seed was classed by what it broke and where, and a seed or two of each class shrunk at 040d4dc, the commit their runs were recorded at.

**A train that overran waits for a signaller.** At 176220d, 106 of the 122 failures of seeds 1 to 100 were standstills behind a train that, braking late, overran its signal as `noOverrun` expects, and stood past it. The interlocking shouldn't send a train on past a signal it passed at danger, so `timetableRecovers` marks the spell `expected` (decision 0019), as it does one with a train stranded off every approach. It isn't a bug, so it has no row.

**A shrink can land on another bug.** The hunt's shrink keeps the first invariant a run breaks, and a smaller plan can break it another way: at 62af15e, seed 295's shrink ended at one radio cut, a train left standing inside a route, which is `taken-up-in-route`'s. `unknown-at-exit`'s line was shrunk outside the hunt, a fault at a time, keeping only plans that broke the invariant before the fix and ran clean after it.

**Planted bugs move with the fixes.** A fix that changes how trains run moves a planted bug's run as well, so `npm run hunt -- --planted <bug>` finds it again on the fixed code, and its line and recorded run are replaced in the same commit. After `no-overlap-end`, `no-single-line-claim` stood still 5 s later on seed 2, and `keeps-leftover-routes` shrank on seed 2 to one track circuit failing at the terminus, leaving T_S4-L_S8 releasing. After `restart-before-release`, `keeps-leftover-routes` shrank on seed 2 to a radio cut and a track circuit's flicker, leaving J_S1-J_S4 releasing.

**Costs.** With the storm fixed, a run of the `all` mix takes 5.2 s of a worker's time, down from T5's 10.4 s (`npm run hunt -- --seeds 1..300 --mix all`, Apple M5 Pro, Node 26.12.1, 14 workers).

## Consequences

- Every bug the hunt finds is watched failing on the site, from its recorded run, whatever the code does now.
- A fix that brings a bug back fails `found.test.ts`, with the line of the run that found it.
- Runs recorded before a fix are as big as their histories trimmed: the storm's is 1.6 MB.
