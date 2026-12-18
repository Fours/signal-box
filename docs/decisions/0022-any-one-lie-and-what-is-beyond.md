# 0022. Signal Box defends against any one lie it has evidence against, and names each limit beyond the interlocking, marked `expected` by narrow rules

- **Status:** Proposed
- **Date:** 2026-12-17
- **Milestone:** 5

## Context

Milestone 5 adds faults that lie: a track circuit that reads clear with a train on it, an axle counter that reads clear, detection that reports where points don't lie. No interlocking can catch every lie. One the area has no evidence against at all, such as a track circuit lying under a train it never saw arrive and can't hear, is beyond it. Railways handle that by keeping failures independent, so that two at once are rare, rather than by defending against them. The hunt has to tell the two kinds apart. A lie the interlocking should have caught is a bug. A lie no interlocking could catch is a limit, and it should be reported as one. But a rule that excuses too much would hide the very bugs the cross-checks are meant to stop. And most lies end before they cause a collision, so the safety invariants alone would say little about whether the cross-checks work.

## Decision

**Any one lie is caught,** with any number of milestone 4's faults beside it, whenever the area had evidence against it: a sensor, a train's report, or the order it saw things in. **A lie the area had no evidence against is beyond the interlocking.** Each such case is a named limit:

| Limit | Why no interlocking catches it | What would |
| --- | --- | --- |
| `unseenUnheard` | A track circuit lies under a train on a section with no axle counter. The area was away as the train came, restarted or lost its indications, and can't hear it: its radio is cut or its computer silent. Every reading and report says clear. The same goes for a track circuit lying over an obstruction, which never reports and which no axle counter counts. | A second detector of another kind, which is why the single lines get axle counters |
| `bothDetectors` | A section's track circuit and axle counter lie at once: two independent failures | Nothing in the interlocking. Railways keep the two independent, so it's rare |
| `resetOverTrain` | An axle counter is reset while the track circuit beside it lies clear over a train. The reset needs the track circuit to agree, and it lies: two failures | A sweep: a train sent through at caution before the section is trusted again |
| `bypassedAndStuck` | Detection is bypassed on points whose motor has stuck, so the detector reports what working points would. Bypassed detection alone is harmless, and a stuck motor alone is caught | Detection on the blades, independent of the motor, and maintenance that never leaves it bypassed |
| `stuckMidThrow` | Detection sticks in the position its points are being thrown to, while they move there. The area saw the drop-out, then detection where it sent them, within the motor's time, as working points give it: the detector is a moment early, and no correspondence can tell. Found by the baseline | Detection that proves the blades home, not the motor's word |
| `insideBraking` | An obstruction appears inside the distance a train needs to stop at its rate, counting the time the area takes to hear of it | Lower speeds, longer overlaps |
| `alreadyOccupied` | An obstruction falls ahead of a train in the section its head is already in, or that it runs into before the area could know, or lies in a section a train is placed into as it enters. The section read occupied by the train, or the train came from beyond the railway. Milestone 5, T6 ([0025](0025-the-emergency-stop.md)) | Shorter sections, or detection of what's in a section beside the train |
| `onMovingPoints` | An obstruction falls on points' section after they've begun to move, with no train there. They were thrown over clear track, and nothing stops a throw under way. Found by the baseline | Detection that fails to show the points home, so no signal clears over them |
| `lateBraking` | Milestone 4's case: a train braking late past what its overlap allows, its own fault (0011) | Already in 0011 |

**One place says what's beyond: `src/rehearsal/beyond.ts`.** Each limit is a function of its own, named for it. `withLimits` wraps each of the six safety invariants and `liesNoticed`, and asks the limits about each violation the invariant didn't already mark. The first limit whose conditions the history shows marks the violation, `expected` with why in words and `limit` with the limit's name. Milestone 4's `lateBraking` marking moved here from `noOverrun`, unchanged. The liveness invariants keep their own markings (a train waiting for a signaller, a train stranded off every approach). Those are about what the railway can't recover from, not about what the interlocking can't defend against.

**The limits are narrow by construction.** A limit marks a violation only when the history shows the limit's conditions at the moment the violation is about, never because a lie was merely under way:

- **The lie is about the violation.** It's on a section or points the violation names, and it was hiding something at the violation's moment, or stopped no longer before than a train takes to stop from line speed at the slowest braking rate (40 s on the network). For `unseenUnheard` with trains named, the train it hid is one of them.
- **`unseenUnheard`, the train unseen.** From the train's head entering the section to the violation, the area never believed the section occupied, and it journaled `started`, or lost the section's indications, in that time. A lie that began before the train came in, with the area up throughout, isn't beyond: the order the area saw things in is evidence (T4). Nor is one over a section the area suspected in that time, since it had evidence and acted on it.
- **`unseenUnheard`, the train unheard.** From the lie hiding it, or its entering, whichever is later, the area's journal held no authority for the train, and the plant's record shows its radio cut, by hand or by a fault, or its cab held, its computer silent, throughout. A train the area knows has a report that disagrees (T4), so `ignores-reports` can never be excused. `liesNoticed` counts a lie noticed once its area suspects the section, as well as once the other detector reads occupied (T4).
- **`bothDetectors`.** Both of the section's lies were hiding, in stretches that overlap.
- **`resetOverTrain`.** The plant recorded a reset of the section's counter while the track circuit's lie was hiding a train on it.
- **`bypassedAndStuck`.** The bypass was hiding while a `pointsStuck` on the same points was under way.
- **`stuckMidThrow`.** A `detectionStuck` on the violation's points, in the position a `pointsMoving` was taking them to, begun after that throw began and before the points came to lie there, and hiding only from the throw's start until they lay there. Stuck where the points came from, begun before the throw, or on points that never got there, isn't this (T5).
- **`alreadyOccupied`.** A `noCollision` naming one train and one section, struck while the obstruction lay there, where the plant recorded the train heading for it with `headIn` (its head in the obstruction's section as it began), recorded it entering that section within `noticeMs` of the obstruction beginning, or placed the train into that section while it lay there.
- **`onMovingPoints`.** A `noPointsUnderTrain` violation with no train named, whose section's obstruction began at or after the points' last `pointsMoving`, and still lay there.
- **`insideBraking`, obstructions only for now.** As an obstruction begins, the plant records each train heading for it along the track ahead, as the points lie, with how far it has to go, its speed and its braking rate. One already over it is 0 m from it. A strike is `insideBraking` if that distance is no more than the train runs in `noticeMs` at that speed, plus what it needs to stop. The plant's record has no positions otherwise, and the hunt doesn't sample trains, so the plant is the one that judges it on the truth, as it judges what a lie hides. Until T6 the rate was the service rate. Since T6, which gives trains an emergency rate and stops one for an obstruction ahead of it, it's the emergency rate, as late braking leaves it ([0025](0025-the-emergency-stop.md)), and a record from before T6, with none, is judged at the service rate. A lie noticed too late isn't given `insideBraking`: `liesNoticed` already judges the noticing, and a lie noticed in time stops a train as an obstruction does.

T7 proves they're narrow: a planted bug that switches off a cross-check must be found as a violation, never marked `expected`.

**`liesNoticed` says whether each cross-check did its job.** It reads the plant's record and the areas' journals together. For each lie, `liesOf` gives the stretches in which it hid something, as the plant judged it. Each lie belongs to the area whose section or points it lies about, and that area's journal is folded with its own `onEvent` into timelines of what it believed (`src/rehearsal/areas.ts`). A stretch is noticed once the area's belief shows it:

- a section lying clear is read occupied by its other detector
- points detected where they don't lie read undetected, or out of correspondence (T5).

T4 adds suspicion. A stretch not noticed within `noticeMs` of its start is a violation at that moment, about the area, the section or points, and the trains it hid. Each time the area journals `started`, the clock starts again, since a restarted area knows nothing until the field reports. A lie that begins to hide before the area's first `started` is judged from that start, since until then there's no area to notice it (T5). Nothing is judged for a lie that hid nothing, a stretch that ended in time, or an area whose journal the history doesn't hold, so a test of the plant alone passes. `liesNoticed` runs after the safety invariants and before liveness, so a seed is still shrunk for a collision before a lie that was merely unnoticed. It isn't one of `safetyInvariants`, so the check on every test's plant (0019) doesn't run it.

**`noticeMs` is six field cycles,** 3 s on the site's timings and 9 s on tight ones: two for a report to reach the area and be acted on, two for a radio round trip, and two for a train passing a joint, which two detectors may see a cycle apart.

## Alternatives considered

| Option | Why not |
| --- | --- |
| No limits: every violation under a lie is a bug | Some lies can't be caught by any interlocking, and the hunt would fail forever on them, hiding the lies it should catch |
| Mark a violation `expected` whenever a lie was under way | Too wide: it would excuse a planted bug that switches a cross-check off. The narrowness check in T7 exists to stop this |
| Each invariant marks its own limits, as `noOverrun` did | A limit would be stated in several places and drift. One file says what Signal Box doesn't defend against |
| Count a lie noticed when the area reads the section unknown | Unknown is safe, since it counts as occupied, but it's no evidence: a restarted area reads everything unknown until the field reports again, then believes the lie |
| A train is "heard" if its radio works, whatever the area knows | The area may not know a train whose radio works, and T4's report check reads only trains it knows. Asking for both keeps the limit to what really can't be heard |
| Work out `insideBraking` from section entry times | The record gives no position within a section or any speed, so the distance could only be guessed, and guessing wide excuses bugs |
| Put `liesNoticed` with the safety invariants, judged on every test's plant | Plant-only tests carry lies with no area to notice them, and the plant's tests aren't about the interlocking |

## Evidence

Proposed. T3 builds the limits and `liesNoticed`, and hunts the baseline. T7 proves the limits narrow with the planted bugs.

- **T3 (2026-12-17):** `src/rehearsal/beyond.ts`, `areas.ts` and `lies.ts`, and the plant's `approaching` on an obstruction's beginning (`src/plant/step.ts`).
  - **Hand-written histories of the demo network,** in `test/rehearsal/beyond.test.ts`. Each limit marks its case with its name. None marks a near miss: the train heard, by radio or by an authority the area holds; an axle counter on the section; the area up throughout; the area having seen the train arrive; a violation about another section, or more than a stopping time after the lie stopped hiding; one detector lying alone; a reset with the track circuit honest or before the lie; bypassed detection on working points, and stuck detection on stuck ones; an obstruction a metre further off than the train needed to stop. A collision through `safetyInvariants` comes out marked `unseenUnheard`.
  - **`liesNoticed`,** in `test/rehearsal/lies.test.ts`. It finds a lie never noticed `noticeMs` after it began to hide. It passes one noticed in time by the other detector, and finds one noticed late. It skips a lie that hid nothing, one that stopped hiding in time, and an area that never ran. A restart starts the clock again. Points read undetected count as noticed.
  - **`noCollision` over obstructions,** in `test/rehearsal/safety.test.ts`: a train that ran through one, and the plant's `obstructionStruck`, give one violation. A train standing short of one on its section, one that ran on after it ended, and one that appeared after the train came onto its section all pass. 0019's stricter rule for two trains, one train a section, would fail a train stopped short, so it doesn't apply.
  - **`noticeMs`, measured** on seed 1 of the rush with no faults (`test/rehearsal/notice.test.ts`): the field took at most 147 ms to bring a change on the railway into the area's belief, the radio 1,380 ms there and back from an authority's journaling to the cab showing it, and the two detectors changed on the same tick. That is 1.5 s against the bound's 3 s.
  - **Every earlier test passes unchanged,** but for the three that moved with the code: the late-braking cases of `noOverrun` now ask `withLimits`, and the scenario lists `liesNoticed` among its invariants.
  - **The baseline,** the `lies` mix hunted on milestone 4's interlocking before any cross-check: 1,000 seeds in each mode at 9748a03 (`data/0022-baseline/`), shrunk from the lowest seed of each class, lines printed at 9748a03, runs recorded at ca88704 (`data/0022-baseline/runs/`, `test/rehearsal/baseline.ts`). ca88704 changed only how the hunt and the site replay a line: on `heavy`, which declares every kind of fault, since `railway` doesn't declare the lies and no lie's line could replay.

    | Seeds with a violation | contract | chaos |
    | --- | --- | --- |
    | failing | 871 | 871 |
    | `liesNoticed` | 674 | 673 |
    | `noCollision` | 74 | 76 |
    | `noUnsafeAuthority` | 39 | 39 |
    | `noPointsUnderTrain` | 3 | 3 |
    | `timetableRecovers` | 549 | 548 |
    | `noRoutesLeftLocked` | 102 | 102 |
    | with violations marked expected | 231 | 231 |

    | Class | Seed | Faults, shrunk | Shrink runs | Run | What happened |
    | --- | --- | --- | --- | --- | --- |
    | `trackCircuitClear`, `liesNoticed` (563 seeds in contract mode are `detectionStuck`, 111 `trackCircuitClear`) | 1 | 26 to 1 | 14 | `track-circuit-clear-unnoticed` | L_T5's track circuit read clear for 49.5 s with u4 on it. L_T5 has no axle counter, and milestone 4's interlocking has no other way to doubt a reading of clear |
    | `detectionStuck`, `liesNoticed` | 3 | 29 to 1 | 133 | `detection-stuck-unnoticed` | T_P4's detection stuck at reverse with the points normal. The terminus kept no record of where it last threw them to doubt it by |
    | `detectionStuck`, `noUnsafeAuthority` (all 39 seeds: authority across moving points) | 260 | 31 to 1 | 84 | `detection-stuck-authority` | L_P3, thrown reverse at 10.1 s on a 5.0 s throw, had its detection stick at reverse at 14.3 s, while they still moved there. The single line had seen the drop-out, took them as reverse, cleared L_S1's route and gave u1 authority across them for the 0.8 s before they lay reverse. T5 found this beyond any correspondence: `stuckMidThrow` |
    | obstruction, `noCollision` (74 seeds unmarked in contract mode, and 58 of the failing seeds with one marked `insideBraking`) | 9 | 26 to 1 | 124 | `obstruction-struck` | An obstruction fell on J_T15 348 m ahead of u2 at 20 m/s, 2 m more than u2 needed to stop at its service rate once the junction could know. Nothing shortens an authority a train holds (milestone 3's open question 6), so u2 ran on for 17 s and struck it |

    - **`axleCounterClear` found nothing unmarked.** Either detector reading occupied counts (0024), so the track circuit beside it overruled it. It went unnoticed only with the track circuit lying at once, in 3 seeds in each mode, all marked `bothDetectors`.
    - **`detectionBypassed` found nothing,** marked or not. It hides something only on stuck points during a throw, and T2 found it hid nothing in 600 seeds.
    - **No two trains met.** Every `noCollision` was a train striking an obstruction, every `noPointsUnderTrain` an obstruction (below), and every `noUnsafeAuthority` an authority across moving points, as a stuck detector gives. `trackCircuitClear` showed only in `liesNoticed`: on milestone 4's interlocking, a lie under a train went unnoticed every time, and `liesNoticed` is what says so before a collision does.
    - **The three `noPointsUnderTrain` seeds, 131, 700 and 737, were all obstructions** that fell on points already moving, with no lie involved (shrunk to one obstruction, and in 131 a kill beside it). The interlocking had thrown them over clear track. That is no interlocking's to prevent, so `onMovingPoints` was added (49a3e16), and each shrunk line now runs with the violation marked (`baseline.test.ts`).
    - **Among the failing seeds,** `unseenUnheard` marked a `liesNoticed` in 5 in each mode, `bothDetectors` 3, `insideBraking` 58, and `lateBraking` 75. The summaries list marked violations only for failing seeds.
- **T4 (2026-12-17):** `liesNoticed` counts a section suspected within `noticeMs` as noticed, in `test/rehearsal/lies.test.ts`, and `unseenUnheard` doesn't mark a violation over a section the area suspected, in `test/rehearsal/beyond.test.ts`. The baseline's `track-circuit-clear-unnoticed` now runs with no violation, in `test/rehearsal/baseline.test.ts`.
- **T5 (2026-12-17):** `liesNoticed` counts points out of correspondence as noticed, since the area believes them undetected, and the baseline's `detection-stuck-unnoticed` now runs with no violation. Its `detection-stuck-authority` was a lie begun mid-throw, where the points were going: what working points report, a moment early. `stuckMidThrow` was added for it, with its near misses in `test/rehearsal/beyond.test.ts`, and the line now runs with only that marked. Correcting T3's account of it: the points weren't lying normal, but moving to reverse. With `pointsStuck`, `detectionBypassed` gives `bypassedAndStuck` on a plan made by hand, and `detectionStuck` where the points were sent is caught, in `test/rehearsal/correspondence.test.ts`.
  - **The short hunt found `liesNoticed` judging an area before it had ever run.** Seeds 14 and 59 of `lies` in contract mode: detection stuck at 1.9 s and 1.2 s, the areas' first `started` at 5.2 s and 6.8 s, and each area believed the points undetected from its first report. The clock started as the lie began to hide, so the violation fell before the area existed. Now a lie begun before an area's first `started` is judged from that start, in `test/rehearsal/lies.test.ts`. A journal with no `started` at all, as hand-written ones are, is judged from the lie, as before.
- **T6 (2026-12-17):** the baseline's `obstruction-struck`, 348 m ahead of u2 at 20 m/s, is now further than the 227 m u2 needs at its emergency rate once the junction could know: the junction stops u2 short, and the line runs with no violation, in `test/rehearsal/baseline.test.ts`. One inside that distance is struck and marked `insideBraking`, in `test/rehearsal/emergency.test.ts`.

## Consequences

- The hunt can fail only on what the interlocking could have caught. Each limit's count is a fact about the network, not a bug, and 0026 reports it by limit.
- A limit that is wrong excuses bugs silently. The narrowness check, and the near misses in `beyond.test.ts`, are what stand against that, so a new limit needs both.
- `liesNoticed` judges each cross-check directly, so a lie that ends before it causes harm still counts against the interlocking if it went unnoticed.
- `noticeMs` is fixed in field cycles. A run with radio delays may notice late through no fault of the interlocking. If the hunt finds that, the clock should start when the evidence arrives, not when the lie begins to hide.
- An area that is killed and not yet started again can't notice anything, and its journal doesn't show that it's down. `liesNoticed` counts that time against it. If the hunt finds that common, the history's node entries could say when each area was hosted.
