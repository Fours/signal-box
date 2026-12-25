# 0010. Field objects are refreshed each cycle, and fall to safe when they stop hearing

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

An interlocking can die or be cut off at any moment: its node killed, its messages lost. A signal it left at proceed would stay at proceed, and a train could run onto a route nobody is protecting any more. Real signalling avoids this with cyclic telegrams: object controllers expect to hear from the interlocking constantly, and go to their safe state when they don't.

## Decision

Messages across the field are cyclic both ways:

- The field reports every indication of an area every 500 ms, as well as each change as it happens.
- The interlocking re-sends every output each cycle: the aspect of each of its signals, and the position each locked set of points must hold.
- A signal that hasn't been commanded for `holdMs` (2 s) drops to danger by itself. Points hold where they are, as real points do.
- A cab that hasn't been sent `drive` for `cabHoldMs` (2 s) brakes its train to a stand at its service rate, keeping what its display shows. The next `drive` releases it (milestone 2). Each `drive` names the odometry reading it was planned from, and the cab holds `cabHoldMs` after that reading, not after the drive comes, as the computer's curve assumes. It ignores a drive from a reading `cabHoldMs` old or more as it comes, so drives held up and delivered late can't release it, one from a reading older than the last drive's, and one from a reading taken before the train last changed ends, whose end of authority may lie behind it now (milestone 4).
- An area that hasn't heard about an object for `staleAfterMs` (2 s) treats it as unknown: occupied, undetected, at danger. An area whose field has been quiet for `staleAfterMs` subscribes to it again, once each `staleAfterMs`, since a field restarted with the plant's member has forgotten its subscribers (milestone 4).
- A track circuit that fails reports its section occupied, whatever is on it, as a real one does when it loses its feed (milestone 3). The interlocking can't tell, and needs nothing new for it.
- **A suspect section counts as occupied too** (milestone 5). A section whose clearing the area can't explain is suspect, and every rule that reads occupancy reads it as occupied, as it does unknown ([0023](0023-a-section-is-believed-clear-only-when-its-clearing-is-explained.md)). A failed track circuit is no longer the only thing the interlocking can't tell from a train: one lying clear under a train is told from track that's clear by what came before it and what the train reports.
- **Points out of correspondence count as undetected** (milestone 5, T5). The area keeps where it last threw each set of points, folded from what its routes called for, and believes their detection only once it has followed that throw: seen to drop out, then detected where they were sent. Points detected anywhere else, or in the new position with no drop-out first, are out of correspondence, and every rule reads them as undetected until they're thrown again. Before its first throw, the area takes the points as thrown normal, where the plant starts them. A `started` says the area checks correspondence, so a journal from before milestone 5's T5, whose `started` doesn't, is folded as the area then believed its points.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Send changes only | Fewer messages, but a lost message or a dead interlocking leaves the field as it was, which may be unsafe. |
| The plant watches the interlocking's health and sets signals to danger | The plant would need to know about the control system, breaking 0001, and real signals don't know why their controller went quiet. |

## Evidence

Accepted. Milestone 1 proved it in T3 (a signal drops to danger after `holdMs`), T5 (cyclic full reports) and T8 (a dead area's signals fall to danger and an approaching train stops, and a section the field stops reporting turns its signal to danger).

- **T3 (2026-12-09):** a signal at proceed drops to danger `holdMs` after its last command, and holds at proceed while the command is repeated each cycle, in `test/plant/signals.test.ts`. Points stay where they lie.
- **T5 (2026-12-10):** the field actor sends each subscriber a full report when it subscribes and every `cycleMs` after, and each change on the tick it happens, in `test/plant/field-actor.test.ts`. A signal commanded once through the field drops to danger `holdMs` later, and the subscriber is told. Full reports run off the plant's ticks, so a plant that stops goes silent rather than repeating its last report.

- **T8 (2026-12-10):** in `test/interlocking/recovery.test.ts`. An area that's stopped leaves its signal at proceed, which drops to danger by itself within `holdMs` of the area's last cycle, and the train approaching it stops short with no SPAD. A section the field stops reporting is journaled in `indicationsLost` on the first cycle `staleAfterMs` after it was last heard, and the signal it protects returns to danger. Heard again, the signal stays at danger, since its route stopped being clear for that setting.

- **Milestone 2, T4 (2026-12-11):** a cab train starts held, runs at the target speed its computer sends, and once `drive` stops for `cabHoldMs` its cab falls to safe, recorded as `cabHeld`, and brakes it to a stand at its service rate, in `test/plant/cab.test.ts`. A cab driven through the cab actor that stops being driven does the same, in `test/plant/cab-actor.test.ts`.
- **Milestone 2, T6 (2026-12-11):** a train's computer stopped mid-route leaves its cab to fall to safe within `cabHoldMs` and a tick of the last `drive`, and the train stands inside its authority with no incident, in `test/train/computer.test.ts`. The computer's braking curve allows for that hold, so the cab falling to safe is what stops a train whose computer dies ([0012](0012-a-trains-computer-keeps-nothing.md)).

- **Milestone 3, T3 (2026-12-12):** `failTrackCircuit` on the plant. A failed track circuit is reported occupied with nothing on it, while the truth is unchanged under a train running over it, and each failure and repair is recorded once, in `test/plant/track-circuits.test.ts`. In `test/interlocking/track-circuits.test.ts`, on the double junction: a route over a failed section is set but held at danger, one that must move points in it is refused `pointsOccupied`, and a cleared route over one drops its signal and goes `releasing`. After repair both set again and clear.

- **Milestone 4, T2 (2026-12-13):** in a Rehearsal run, a partition that cuts the plant's member off downs it, and it restarts with fields, cabs and radios that know no subscriber. Every area lost its indications and never heard them again, so the railway stood for good. Now an area subscribes again once its field has been quiet for `staleAfterMs`, and the railway runs on once the partition heals, in `test/rehearsal/scenario.test.ts`. The area does it once each `staleAfterMs`, and never while the field reports, in `test/interlocking/interlocking.test.ts`.
- **Milestone 4, T8 (2026-12-15):** the hunt found a computer started again on another node while its train ran, whose cab fell to its hold and was let go by drives that came in together, planned from where an old reading put the train. It passed its end of authority (`stale-drives` in [0021](0021-the-hunt.md)). The cab ignores a drive from a reading `cabHoldMs` old or more, in `test/plant/cab.test.ts`.
- **Milestone 4, T8 (2026-12-15):** the hunt found a drive planned before u1 turned round in the platform at buffers come after it, held up in the network. It showed the end of authority u1 had just reached, behind it now, as if ahead, along points lying against the way it faced (`drive-before-turn` in [0021](0021-the-hunt.md)). The cab ignores a drive from a reading taken before the train last changed ends, in `test/plant/cab.test.ts`.
- **Milestone 4, T8 (2026-12-15):** the hunt found a disk hang holding up a computer's drive 1.7 s. The cab ran on at its speed for a full hold from when the drive came, 1.7 s further than the computer's curve allowed for, and u2 passed J_S10 braking (`late-drive-hold` in [0021](0021-the-hunt.md)). The cab holds `cabHoldMs` after the reading a drive was planned from, and ignores a drive from a reading older than the last one's, in `test/plant/cab.test.ts`.
- **Milestone 5, T4 (2026-12-17):** a suspect section counts as occupied, in `occupancy()`, so every rule that reads occupancy reads "known clear and not suspect" ([0023](0023-a-section-is-believed-clear-only-when-its-clearing-is-explained.md)). A route over a suspect section is held at danger, and a failed and repaired track circuit over clear track leaves nothing suspect, in `test/interlocking/suspicion.test.ts`.

- **Milestone 5, T5 (2026-12-17):** points are believed only when their detection follows the area's last throw, in `src/interlocking/correspondence.ts`. `detectionStuck` begun before a throw, during one in the position thrown from, and after one leaves the points undetected to the area, with no signal cleared over them, until a throw the other way is seen to move; with `pointsStuck` too it is caught the same way. An area that comes back trusts only points detected where it last threw them, in `test/interlocking/correspondence.test.ts`. Points that work clear their routes as fast as at 5893662, within a field cycle, in `test/rehearsal/correspondence.test.ts`. Two things no correspondence catches are limits ([0022](0022-any-one-lie-and-what-is-beyond.md)): detection bypassed on stuck points, and detection stuck in the position the points are being thrown to, begun mid-throw.
- **Milestone 7, T8 (2026-12-25):** the last round found the other side of `drive-before-turn`. u1's computer took up authority to the buffers and drove on, and within the same tick of the plant was told to change ends, u1 still standing by its last reading. The cab changed ends and kept the drive, so u1 set off the other way with nothing on its display, for 0.9 s (`drive-through-turn` in [0026](0026-the-hunt-for-wrong-side-failures.md)). A cab's controls now go to a stand as its train changes ends, whatever it was last sent, in `test/plant/cab.test.ts`.

## Consequences

- Losing the interlocking is safe by construction, before any recovery runs.
- The timings are plausible, not taken from any real railway. They're options, so milestone 4's hunt can vary them.
- Constant traffic across the field, which milestone 4's radio and network faults can delay and drop.
- Points out of correspondence stay so until a route throws them the other way. A route waiting on them holds them where they are, so the railway can stand still until a signaller swings them. `timetableRecovers` marks such a standstill `expected` and names the points, and milestone 5's T8 counts how often it happens.
