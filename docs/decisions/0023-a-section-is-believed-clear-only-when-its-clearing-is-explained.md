# 0023. A section is believed clear only when its clearing is explained; suspicion is journaled, and survives a restart

- **Status:** Proposed
- **Date:** 2026-12-17
- **Milestone:** 5

## Context

Milestone 4's interlocking believed every reading of clear. A track circuit that reads clear with a train on it, the commonest wrong-side failure on a real railway, went unseen: the baseline's `track-circuit-clear-unnoticed` ([0022](0022-any-one-lie-and-what-is-beyond.md)) has L_T5 read clear under u4 for 49.5 s, and any route over it could have been set. Milestone 4's own fixes made it worse, since six of them took a reading of clear as proof that a train had gone ([0021](0021-the-hunt.md)). The interlocking needs a second opinion on every clearing, from what it already sees: the order sections go occupied in, the trains' own reports, and on chosen sections a second detector ([0024](0024-axle-counters-sit-beside-track-circuits.md)).

## Decision

**A section is believed clear only when its clearing is explained.** One whose clearing isn't is suspect, and a suspect section counts as occupied: `occupancy()` reads suspect as occupied, so every rule that reads occupancy, setting and clearing routes, granting authority and releasing, reads "known clear and not suspect" without changing. A raw `reads()` is kept for the few rules that need proof a train is somewhere, such as the section ahead of a route's front reading occupied: a section only suspected proves nothing.

**What came in.** The area folds, from the indications it journals, what came into each of its sections as it went occupied: the train it knew held authority over it, and the neighbours a train could have come from. A neighbour counts only if it read occupied before that report and still did after it, since a train crossing a joint occupies both sections for far longer than a field cycle. Nor does a neighbour count if its own train came into it from this section, and is running away; if every train the area knows over it has no authority here, and can't be further than its authority lets it ([0011](0011-movement-authority-is-a-lease.md)); or if nothing came into it either. A neighbour the area sees go occupied from this one, by the same train, marks this one's train **moved on**.

**What explains a section going clear:**

- **The sequence.** Its train was seen to move on, into a neighbour still occupied, or earlier, even if that neighbour has gone clear since, as when a failed track circuit held the section occupied after the train had gone. Running off the edge of the layout explains it too, but not, since T8, while a fresh report still puts a train on the section beyond its margin: a track circuit lying clear under a train standing at the edge would look like the train running off it, so the section is suspect as vanished instead. A report is fresh when it was sent within `staleAfterMs` of now, by its `sentAt`. A report of any age keeps a train on an edge section while even the farthest it could have run since, by `emergencyReach` (decision 0025), leaves its tail short of the edge: a train's next report can come 5 s after its last. Where points under the train lose detection, the sequence still holds: the neighbour's entry says it was entered from here, when the points allowed it.
- **A report.** A train the area knows last reported a head and a length that put its tail clear of the section, by its margin, along the steps of its authority behind it. The margin is 10 m, and as far as the train runs at its speed in `staleAfterMs`.
- **The other detector.** On a section with an axle counter, both detectors read clear.
- **Nothing came in.** It went occupied from known clear with no neighbour a train could have come from and no train with authority over it, as a failed track circuit or an obstruction does, and no train the area knows has authority over it as it goes clear. A section found occupied as the area starts may hold a train it doesn't know, so it isn't one of these.
- **The other half of a crossing,** which shares the track circuit, going clear with it, explained.

**What makes a section suspect,** journaled as `sectionSuspect { section, why, train? }`:

- **`vanished`:** it went clear with no explanation. Every section the train could have run on to is suspect too, **`reachable`**: along its authority from the section if the area knows the train, anywhere on what's left of its authority if the area knows it and it has passed the section, and if not, away from where it came from, as the points lie, up to the next signal facing that way. Never into or past a section with an axle counter reading clear on both detectors, which would have counted it.
- **`report`:** a train the area knows reports itself over a section that reads clear, or, since T8, one it doesn't know, in a fresh report: its head's section, however far in, and the sections its tail lies over beyond its margin. The train reports at once as its head comes into a section ([0012](0012-a-trains-computer-keeps-nothing.md)), so a lie under it is seen within a radio round trip. A report that beats the field's makes the section suspect until the train is seen to move on from it. Its extent is found along the track behind its head, as the points lie, not along its authority, since a section released behind a train has left its authority while its tail may still be in it. Where the way back crosses points that aren't detected, the walk stops: the tail could be either way. A train whose report puts its tail within its margin of running off the edge is gone from its head's section, and suspects nothing there. A section suspected only on a train's own report is no proof the train is there, so the train can't register on it: registering needs the section read occupied, or suspect for some other reason.
- **`detectors`:** a section's two detectors disagree for two field cycles, longer than a train takes to pass a joint. A disturbed counter has lost its count, and doesn't disagree.

**What clears suspicion,** journaled as `suspicionCleared { section, why }`: the same explanations, later. The section reads occupied again and its train is seen to move on (`sequence`), both detectors come to read clear (`detectors`), or a report from the train the suspicion is of puts it elsewhere (`report`). A report can come late: the hunt saw them 7 s late in contract mode, three times `staleAfterMs`. So a report clears a section only if the train is neither on it by its extent when it reported, over any joint, nor could have run onto it since, along its authority. It clears nothing ahead of a train. A suspicion with no train, or whose train is never heard again, waits for a train to be seen through the section, which only a signaller could arrange. A report running off the edge clears what was suspected of its train in its head's section.

**Releases follow.** A section believed again releases as it would have when its track circuit went clear, so a report that clears a suspicion also releases what that allows. A train the area suspects a section of isn't let go, by `ranOnPast` or as having left, until its reports clear it, since once it's gone nothing it says reaches the area.

**Suspicion is journaled, and survives a restart.** The reports an area hears are per run, as [0009](0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md) says, but what it decides from them is journaled, so the fold stays pure and what the area should do next is derived from state. `started` makes every section unknown, as before, and keeps every suspicion and every entry. Forgetting what it knows on a restart is safe, since unknown counts as occupied; forgetting a suspicion would trust a section the area had reason to doubt. A section that was occupied when the area went down, and comes clear from unknown when it's back, is judged as if it had just gone clear: trusted only if explained.

**Axle counters reset only with agreement** ([0024](0024-axle-counters-sit-beside-track-circuits.md)). The area asks for a reset of a disturbed counter only once the track circuit beside it has read clear for a field cycle, and the section isn't suspect, at most once each `staleAfterMs`. Resets aren't journaled: whether one is due is derived from state.

**Only the area's own sections are suspected.** A fringe section is the neighbour's to doubt (milestone 5's open question 10).

## Alternatives considered

| Option | Why not |
| --- | --- |
| A `sectionEntered` event for each section a train goes into | What came in is a function of the indications the area already journals. An event of its own would journal it twice, and the fold could disagree with it. |
| A `suspect` field on each section's belief, beside `occupied` | Every rule that reads occupancy, and every hand-built state in the tests, would change. Suspect counting as occupied in `occupancy()` changes none of them. |
| A report's margin as the distance it runs between two reports | Reports come 5 s apart while a train holds authority, so the margin would be 100 m at line speed, and a train would leave a trail of suspicion behind it. A late report is answered instead by clearing nothing a train could have run onto since. |
| A report clears what's ahead of the train, along its authority, that it hasn't reached | Under the network's delays, the train may have reached it since. The hunt found reports 7 s late. |
| A margin on the head's section too, as on the tail's | A train running onto a section lying clear would go unnoticed until its head was past the margin, and its next renewal, up to 5 s later. A report that beats the field's costs only a suspicion the train clears by moving on. |
| Keep suspicion per run, like reports | An area restarted over a lying section would believe it again. The window is the one milestone 4's open question 11 asked about. |
| Suspect the fringe too | The neighbour owns those sections, their detectors and their routes. Two areas suspecting the same section, each with half the evidence, would clear it at different times. |
| Believe an unknown train's report, and let it register on it | A train could make its own berth occupied by saying so. Registering needs evidence the area has of its own. |
| Let a signaller examine the line | Not planned this milestone. The hunt counts how often a suspicion outlasts the faults instead (open question 3). |

## Evidence

Proposed. T4 proves the rules and T8's hunt proves them across seeds.

- **The rules, pure.** In `test/interlocking/suspicion.test.ts`, on the plain line:
  - a train seen to move on explains its section; a section ahead that went occupied before the train came, or one behind, doesn't; running off the edge and a report putting the tail past do; a failed and repaired track circuit over clear track explains itself, unless a train held authority over it;
  - a train that vanishes makes suspect the sections it could reach along its authority, and no further than its end; one the area doesn't know, up to the next signal facing the way it ran;
  - seen to move on again, or reported elsewhere, it's believed gone;
  - a report over a section reading clear makes it suspect: its head's section however far in, and the sections behind only beyond its margin;
  - a restart keeps every suspicion and every entry, and a section a train was in when the area went down isn't trusted clear unexplained;
  - two detectors explain a clearing when both read clear, disagree for two cycles, clear a suspicion when they agree, and a disturbed counter is reset only with its track circuit clear and the section not suspect.
- **On the plant.** In the same file: a track circuit lying under a train running through it and one standing on it, heard and unheard, the lie beginning before the train enters and after, is made suspect with its train, and no route over it clears while it is. A failed and repaired track circuit over clear track leaves nothing suspect. An area restarted over a suspect section still holds it. On the counted plain line, an occupation no counting head saw is suspect after two cycles and believed once it's gone, and a lost count is reset once its track circuit reads clear, and not before.
- **Milestone 4's rules that trusted clear.** In `test/interlocking/trusted-clear.test.ts`, for each of the six, a plan with a lie where the rule reads clear: what the rule did believing it, released track under a train or let it go, and that it now releases nothing ahead of a train, keeps the train's route locked, and gives no train authority over another, until the train's report proves it clear.
- **The baseline.** `baseline.test.ts` replays `track-circuit-clear-unnoticed`, and it runs with no violation. It needed the train to report as its head comes into a section: on renewals alone, a train's next report can come up to 5 s after it runs onto a section, past `liesNoticed`'s 3 s, in `test/train/computer.test.ts` ([0012](0012-a-trains-computer-keeps-nothing.md)).
- **Milestone 4's mixes.** See the spec's T4 "As built" for the short hunt before and after.
- **T8 (2026-12-18): the hunt's bugs,** each with its recorded run in [0026](0026-the-hunt-for-wrong-side-failures.md). In `test/interlocking/suspicion.test.ts`: a train standing at the edge of the layout isn't believed to have run off it while a fresh report puts it still in the section, and a report running off clears what was suspected of it there (`edge-standing`, seed 78 of `lies`); a fresh report from a train the area doesn't know suspects the section, and an old one doesn't, and in `test/interlocking/authority.test.ts` the train isn't registered on it (`unknown-unheeded`, seed 46 of `heavy`).

## Consequences

- Most wrong-side failures of a track circuit are now caught by the area that has evidence against them, and a lie with no evidence against it, a train unseen and unheard, is a named limit ([0022](0022-any-one-lie-and-what-is-beyond.md)).
- Suspicion costs the railway time. A train running past an area's boundary leaves its last section suspect until its next report, since the area can't see the neighbour's track. A failed track circuit next to a train, or found failed as an area starts, can leave sections suspect that nothing but a signaller could clear. `timetableRecovers` marks a standstill `expected` while an area still suspects a section from before the faults ended, and says which.
- A track circuit lying clear over an obstruction is believed: an obstruction came in from nothing, which explains its going clear, as it does a repaired failure. The short hunt found one in 100 seeds of `lies`. Milestone 5's emergency stop, 0025 to come, is the answer to an obstruction. A train running onto one that a lie hides strikes it, as T8's hunt found in seed 73 of `heavy`, and that is `unseenUnheard` ([0022](0022-any-one-lie-and-what-is-beyond.md)).
- A route can't release over a section still suspect, so `noRoutesLeftLocked` marks one held over a suspicion from before the faults ended `expected`, as `timetableRecovers` marks a standstill (T8, seeds 84 and 96 of `heavy` in chaos mode).
- The area's state gained `suspect` and `entered`, so its snapshot's version went from 5 to 6.
- A mutation in milestone 7 can break one check at a time, since each is a function of its own in `src/interlocking/suspicion.ts`.
