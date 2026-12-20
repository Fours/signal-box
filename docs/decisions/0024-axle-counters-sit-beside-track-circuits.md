# 0024. Axle counters sit beside track circuits on chosen sections; either reading occupied counts, and a reset needs the other to agree

- **Status:** Accepted
- **Date:** 2026-12-17
- **Milestone:** 5

## Context

Milestone 5 adds detectors that lie, such as a track circuit that reads clear with a train on it. One detector can't catch its own lie. The interlocking needs a second opinion that fails in a different way. A real axle counter fails differently from a track circuit:

- It keeps its count while the interlocking is away.
- It doesn't see what never passed one of its counting heads.
- When it loses its count, it reads occupied until it's reset.

A second detector that never failed would prove nothing about defence in depth, so the counter has to be able to fail too.

## Decision

- **In the layout, as data.** A section may have `"axleCounter": true`. It sits beside the section's track circuit, which every section keeps. A crossing's sections can't have one, because they share one track circuit and would need counting heads at the diamond. The load refuses such a layout, naming the section.
- **On the demo network, on the single lines.**
  - Every section of SL1 and SL2 gets a counter. That includes the junction's and the terminus's sections on those lines.
  - A head-on meeting there is the worst thing a lie can cause, and the dispatcher's claims are all that keep trains apart.
  - The rest of the junction and the terminus keep track circuits alone. That way the hunt can show the same lie caught on one and beyond the interlocking on the other.
- **The plant counts trains, not axles.**
  - A train is counted in when its head comes onto a section, and out when its tail leaves.
  - This is judged tick by tick from the train's extent, the same reading the track circuit takes, so with no fault the two detectors change on the same tick.
  - A train placed on the railway counts in on every section under it, as if it had come in past the counting heads. A train running off the edge counts out.
  - The count is the plant's alone. Nothing the control system does, going down, coming back or losing its indications, touches it.
  - Something put on the line by hand is seen by the track circuit and missed by the counter.
- **Disturbed.**
  - A count can't go below zero. A train counted out at zero, as after a reset with a train inside, disturbs the counter.
  - A disturbed counter reads occupied until it's reset.
  - `resetAxleCounter` sets the count to zero and clears the disturbance. The plant records every reset, even one that changes nothing.
- **In the field.**
  - Each section with a counter gets an indication of its own, `{ kind: 'axleCounter'; id; occupied; disturbed }`. It's reported each cycle after the track circuits, for the area's own sections and its fringe.
  - The control is `{ type: 'resetAxleCounter'; section }`. The field actor drops a reset for a section with no counter, as it drops a throw of unknown points.
  - The plant records `axleCount` whenever a count changes.
- **In the interlocking, either reading occupied counts.**
  - A section with a counter keeps both detectors' last readings beside what the area believes.
  - The section is occupied if either detector reads occupied, unknown if either is unknown, and clear only when both read clear. That is 0010's fail-safe rule applied to two detectors.
  - Every rule still reads the one belief, so nothing else changes.
  - Losing indications or a restart makes both readings unknown, as it does for one.
- **A reset only with agreement** (T4). The area asks for a reset of a disturbed counter only when the track circuit beside it has read clear for a full field cycle and the section isn't suspect, at most once each `staleAfterMs`. Resets aren't journaled: whether one is due is derived from state. Detectors that disagree for two field cycles, longer than a train takes to pass a joint, make the section suspect, and agreeing on clear again clears it. A disturbed counter has lost its count, and doesn't disagree ([0023](0023-a-section-is-believed-clear-only-when-its-clearing-is-explained.md)).
- **Runs recorded before counters existed.** Their journals hold no counter readings. `replayOf` folds such a run's areas on the layout without counters, so the site still draws milestone 4's recorded runs as they were.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Count axles | The plant knows where every train's ends are. Counting trains is the same signal with no axle model, and it fails only by the faults that are drawn. |
| The axle counter's reading inside the track circuit's indication | They are two detectors, and a lie hides in one of them. Kept apart, each is refreshed, goes stale and is journaled on its own terms, and the panel can draw each. |
| Replace a section's `occupied` with its two readings | Every rule that reads occupancy, and every hand-built state in the tests, would change for nothing. The combined belief is what the rules need. The readings are what T4's cross-checks need. |
| A counter that clamps at zero silently, with no disturbance | A reset over a train would then read clear for ever once the train left, with no sign of it. A real counter that counts out more than it counted in knows it has lost its count. |
| Axle counters on the junction and the terminus as well | Then the hunt could show no lie that only a second detector catches. The demo's point is the same lie caught on one line and not on the other. |
| Fold old recorded runs on today's layout | Their single lines would be drawn unknown at 87% of sampled seconds (`test/worker/replay-counters.test.ts`). They never heard a counter, so they wait for a reading that never comes. |

## Evidence

Accepted for milestone 5. T1 proved the counting and the belief, T4 the reset with agreement, and T8's hunt both across seeds: every one of the 9,406 times `axleCounterClear` hid something in its last round, the track circuit beside it was noticed reading what the counter hid ([0026](0026-the-hunt-for-wrong-side-failures.md)).

- **Counting.** In `test/plant/axle-counters.test.ts`:
  - a train running over four counted sections is counted in on the tick its head enters each one, and out on the tick its tail leaves;
  - the counter and the track circuit read the same at every tick of a run;
  - a placed train counts in, and two trains count two;
  - something put on the line by hand is seen by the track circuit only;
  - a reset with a train inside, followed by the train leaving, disturbs the counter until the next reset.
- **The interlocking.** In `test/interlocking/axle-counters.test.ts`:
  - every combination of the two readings gives the belief above;
  - an area restarted over a train standing on a counted section reads it occupied, on both detectors, from the first full report after the restart, and the plant's count never moved;
  - something put on a counted section by hand reads occupied on its track circuit alone.
- **The layout.** `test/layout/checks.test.ts` shows that a counter on a crossing's section is refused at load, naming the section.
- **Nothing else changes, but one seed.**
  - **Setup:** Apple M5 Pro, Node 26.12.1. At 22967b3 and then at T1's changes, I ran `npm run hunt -- --seeds 1..100 --mix <mix> --mode <mode> --memory 8 --json <file>` for every mix and mode, one at a time.
  - **Results:** with nothing lying, no seed fails before or after.

    | Mode | Mix | Faults before | Faults after | Failing before | Failing after | Seeds with expected violations |
    | --- | --- | --- | --- | --- | --- | --- |
    | contract | all | 4,545 | 4,545 | 0 | 0 | 23 → 23 |
    | contract | nodes | 3,822 | 3,822 | 0 | 0 | 20 → 20 |
    | contract | network | 3,189 | 3,189 | 0 | 0 | 20 → 20 |
    | contract | railway | 2,293 | 2,293 | 0 | 0 | 29 → 29 |
    | contract | heavy | 7,908 | 7,908 | 0 | 0 | 28 → 27 |
    | chaos | all | 4,764 | 4,764 | 0 | 0 | 12 → 12 |
    | chaos | nodes | 3,822 | 3,822 | 0 | 0 | 20 → 20 |
    | chaos | network | 3,538 | 3,538 | 0 | 0 | 22 → 22 |
    | chaos | railway | 2,293 | 2,293 | 0 | 0 | 29 → 29 |
    | chaos | heavy | 8,427 | 8,427 | 0 | 0 | 22 → 22 |

  - **The one that moved:** seed 43 of `heavy` in contract mode.
    - At 22967b3, u4 braked late and overran L_S4, marked `expected` as `lateBraking`, and the railway stood still after it.
    - On T1's code it runs with no violation and nothing expected.
    - The two runs part at 119.5 s. L_T13's track circuit had failed at 104.9 s, and a train entered L_T13 while it was failed. Its axle counter's reading changed on its own, and the area journaled that, as 0009 says it must journal what changes what it knows. That append wasn't in the old run, and the run's timing moved on from there.
    - Folding T1's run with and without counter readings gives the same belief of every section throughout. The belief never differed; only the journal did.
    - Every other summary is the same.
  - **Raw data:** [data/0024-t1/](data/0024-t1/), each summary before and after.
- **T4 (2026-12-17):** in `test/interlocking/suspicion.test.ts`, on the plain line with counters: an occupation no counting head saw is suspect after two cycles and believed once both detectors agree it's gone, and a disturbed counter is reset once its track circuit has read clear for a cycle, once, and not before.

## Consequences

- T4's cross-checks have a second detector to compare against, and T2's lies have a second detector to fool.
- The interlocking's state has a new shape on counted sections, so the area snapshot's version went from 4 to 5.
- The two detectors agree tick for tick only because the plant has no lag between them. A real counter's heads sit at the joints, a little apart from the track circuit's ends. T4's "longer than a train takes to pass a joint" leaves room for that, and a later plant could model it.
