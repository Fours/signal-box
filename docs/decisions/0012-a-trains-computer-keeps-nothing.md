# 0012. A train's computer keeps nothing: the area knows what it may do, and the plant where it is

- **Status:** Accepted
- **Date:** 2026-12-11
- **Milestone:** 2

## Context

Each train has an on-board computer that drives it on its movement authority ([0011](0011-movement-authority-is-a-lease.md)). In a cluster the computer is a sharded entity, and it dies with its node and starts again on another. Whatever it needs after that has to come from somewhere. A persistent computer would journal its authority and its position, but both already have an owner that outlives it: the area journals every authority before the train hears of it ([0009](0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md)), and the plant knows where the train is. A second copy could only disagree with them.

## Decision

**The computer is an ordinary actor, not a persistent one.** Its state is what it has heard since it started, and nothing in it is journaled. On every start it:

1. subscribes to its train's cab and radio, and waits for odometry, subscribing again once the cab has gone unheard for `holdMs`, as it does when the plant's member restarts (milestone 4), and to its radio alone once two renewals have gone unanswered, as when its subscribe was lost on the way (milestone 4, T8);
2. reports to the area its head is in, over the radio;
3. drives on whatever authority comes back, which after a restart is the authority the area remembers, renewed.

Until an area has answered one of this run's reports, it drives nothing at all, so a computer that starts while its train is running leaves the cab's display as it was: the cab runs on the last drive it had, and brakes on its own after `cabHoldMs` if no other comes. Once answered, with no authority, or with its deadline passed, it drives nothing while the train moves, for the same reason, and at 0 with nothing on the display once it stands, so the cab holds the train standing. Milestone 4's hunt found a computer started again whose train was still running on another area's authority. It heard first from the area its head was in, which didn't know the train, and blanked the cab of a moving train (decision 0021). It also found one that heard only the area its train was leaving, whose authority ended at a boundary just ahead, accepted beyond it by a next area that was moving node. So the computer also drives nothing while its run ends at a boundary the train can't stop short of: it was running on the next area's authority, which the cab's display still shows and that area still holds, as it holds every authority it gave until its lease runs out.

**Each cycle** (500 ms) it sends the cab `drive`, with a target speed and the end of authority to show. The target is the lowest of line speed, the train's maximum, the speed from which it would stop 20 m short of the end of authority, and the speed from which it would be standing before its deadline, each allowing for `holdMs` of running on at that speed first, and for how far the train may have run since the cab's reading it plans from. Each `drive` names that reading, and the cab ignores one from a reading `cabHoldMs` old or more (decision 0021's `stale-drives`). `holdMs` is the cab's `cabHoldMs` plus two of the plant's ticks: how long the cab can run on after the computer's last `drive` before it falls to safe ([0010](0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)). So the train stops within its authority, and by its deadline, whether its computer lives or not.

**It reports** to each area it holds authority from, to the one its head is in, and to the one whose signal its head stands at the berth of, every `renewMs` (5 s), and at once when it comes to a stand, when its head comes into another section, when it takes up or refuses a new authority, and when it has turned round. The report as its head comes into a section lets the area check the section's track circuit against the train within a radio round trip ([0023](0023-a-section-is-believed-clear-only-when-its-clearing-is-explained.md), milestone 5). Told the next area has accepted it at a boundary, it reports every cycle until that area answers, so a report lost there doesn't wait for the renewal (milestone 4, T8). A train standing at a boundary signal is in one area's track at the next area's signal, and only the next area can register it there (milestone 4, T8). Its deadline from each area is the time it sent the report that area answered, plus `ttlMs`, less `marginMs` (5 s), on its own clock. Sequence numbers are its clock readings in ms, kept rising, so an answer to a report from an earlier run almost never matches one of this run's, and is ignored if it doesn't.

**It takes up a new authority** if it reaches as far as the one before, or if the train can stop short of it. Otherwise it refuses it, and runs on what it had, which the area keeps renewing.

**It holds authority from at most two areas**, and its run of authority joins them where the first ends at a boundary signal and the second starts at the berth behind it. Its deadline is the earlier of the two.

**Changing ends** (`{ type: 'changeEnds', berth }`) names the signal the train should stand at once turned. The computer turns a train only when it's standing with no authority beyond the section it's in, then drops its authority and reports, so the area registers it again at the berth. A train already at that berth has turned, so a repeat does nothing.

**It stops itself** once its train has gone off the edge of the layout. Before it has seen its train at all, `gone` means the train isn't on the railway yet, and it waits.

## Alternatives considered

| Option | Why not |
| --- | --- |
| A persistent computer, journaling its authority | A second record of what the area already journals, which could only disagree with it after a restart on either side. The area's is the one releases are judged on. |
| Journal the train's position | The plant knows it exactly, and milestone 5 makes odometry lie. A journaled position would be one more stale claim to reconcile. |
| A `changeEnds` that turns the train whatever way it faces | Messages are repeated until their effect is seen, and a repeat would turn the train back. Naming the berth makes it idempotent. |

## Evidence

Accepted. T6 proved it on one area, and T9 on three nodes, where computers die with their nodes.

- **T6 (2026-12-11):** `src/train/`, in `test/train/computer.test.ts` and `test/train/curve.test.ts`:
  - A train registers, waits 20 m short of the signal ahead, and runs through each route as it's set, standing between 20 and 21 m short of each end, with no incident. It reports as soon as it stands, so its route's overlap is released at once.
  - A computer stopped mid-route leaves the cab to fall to safe within `cabHoldMs` plus a tick of its last drive, and the train stops inside its authority. Started again, the computer picks up the same authority version from the area, and runs on to stand 20 m short of the end.
  - At a terminus platform the train stops 20 m short of the buffers, turns round, registers facing out, and departs. A second `changeEnds` to the same berth does nothing.
  - A shortening it can stop short of is taken up and acknowledged. One it can't is refused, and the train runs on through the route.
  - Answers to reports it never sent, older versions, and out-of-date refusals are ignored.
- **T9 (2026-12-11):** each computer is a sharded `train` entity with `remember: true` on three nodes, in `test/network.test.ts`, measured on an Apple M5 Pro with Node 26.12.1:
  - Killed with its node, a computer's train brakes to a stand within its authority, and the computer starts on another node, picks up the authority the area remembers, and the train runs on. Every working ends with the same calls as in one process.
  - **What it found.** A restarted node takes shards back by handoff, which stops each computer on its old node and starts it on the new one while its train is running. On start the computer used to drive at 0 with nothing on the display at once, before the area had answered, so the cab showed no authority on a moving train, and the plant recorded `authorityOverrun`. T6's restart test hadn't seen it, because its train had already stopped. Now a computer drives nothing until an area answers (`test/train/computer.test.ts`).
- **T10 (2026-12-11):** in `npm run example:network`, with and without `--kill node-2 --at 20m`, a killed node's trains brake to a stand on their cabs, and their computers come back on the other nodes and drive them on from what the areas know. The dev view draws each train's end of authority from its computer's status.
- **Milestone 4, T2 (2026-12-13):** in a Rehearsal run, the plant's member restarts when a partition downs it, and its cabs and radios forget their subscribers. Computers that subscribed only on start never heard their trains again, and drove on a cab that told them nothing. Now a computer subscribes to its cab and radio again on the first cycle `holdMs` after it last heard the cab, and once each `holdMs` after that, in `test/train/computer.test.ts`, and the railway runs on after the partition heals, in `test/rehearsal/scenario.test.ts`.
- **Milestone 4, T8 (2026-12-15):** the hunt found u2's authority lapsing as it stood at L_S8, the boundary from the terminus into the single line, its radio cut. Its computer reported only to the terminus, whose track it stood in, which answered that its authority had lapsed and can't register it at the single line's signal, so nobody took u2 up again and the trains behind it waited for good (`unheard-at-boundary` in [0021](0021-the-hunt.md)). The computer also reports to the area whose signal its head stands at the berth of (`test/train/computer.test.ts`).
- **Milestone 4, T8 (2026-12-15):** round 1 found u2's subscribe to its radio lost to a fault dropping messages between its computer's node and the plant's, 5 s into the run. Its subscribe to its cab got through, and the cab kept talking, so the computer never subscribed again. No answer reached it all run, so it never drove; once its areas let it lapse, the single line forgot it for good (`radio-unsubscribed` in [0021](0021-the-hunt.md)). Now the computer subscribes to its radio again once two renewals have gone unanswered (`test/train/computer.test.ts`).
- **Milestone 5, T4 (2026-12-17):** the computer reports at once as its head comes into another section, so the area can check the section's track circuit against the train within a radio round trip, not a renewal later ([0023](0023-a-section-is-believed-clear-only-when-its-clearing-is-explained.md)). Without it, a train running onto a track circuit lying clear went unnoticed for up to 5 s, past `liesNoticed`'s 3 s, in the baseline's `track-circuit-clear-unnoticed`. In `test/train/computer.test.ts`.

## Consequences

- A computer can move to any node at any moment without a handover: the area and the plant have everything it needs.
- After a restart the computer is silent for one round trip over the radio, about 200 ms, before it hears its authority again, well inside the cab's hold, so a moving train runs on without braking. A train whose area fails over runs on too, on the authority it holds, if that reaches far enough (T9).
- A computer started for a train that has already left the railway can't tell that from one not yet placed, and waits for ever. The sim wakes computers only for trains on the railway, and the tests ask for status only from those, so it doesn't happen here. A computer whose node dies just as its train runs off the edge could still come back to wait, harmlessly.
- The computer trusts the plant's odometry, which is exact here. Milestone 5's odometry errors will test the braking curve's margins.
