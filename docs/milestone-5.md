# Milestone 5: Wrong-side failures and defence in depth

Source: [roadmap](roadmap.md), Milestones → 5.

## Outcome

Milestone 4's faults all fail to the safe side: a track circuit that fails reads occupied, points that stick stay detected where they lie, and the interlocking holds signals at danger. This milestone adds faults that lie: a track circuit that reads clear with a train on it, an axle counter that loses its count, a points detector that reports a position the points aren't in. It also adds something real on the line ahead of a train. Signal Box adds the cross-checks real railways use to catch lies, and the hunt shows which lies they catch and which no interlocking can. And:

- each lie is first shown breaking milestone 4's interlocking, on the plant's record, with its failing run recorded before any defence is built
- the interlocking believes a section clear only when its clearing is explained: a train seen to leave it, a train's own report putting it elsewhere, and on chosen sections, a second detector that agrees. Anything it can't explain makes the section suspect, and a suspect section counts as occupied
- points are believed only when their detection follows what they were told: seen to move when thrown, and never detected anywhere they weren't sent
- an occupation the area didn't expect, inside a train's authority, stops the train with an emergency stop it can't refuse, unlike a shortening (milestone 3's open question 6)
- every lie the hunt draws is either noticed by its area within a bound, or marked `expected` by a narrow rule that names the limit it hit, with why. The rules for `expected` are proved narrow: a planted bug that switches off a cross-check is found as a violation, never excused
- the hunt has run its full size on the fixed code, the new mix of lies among the rest, with no violation that isn't `expected`

**Demo at the end:** on `signalbox.kylewillett.com`, a visitor makes a track circuit lie under a train standing on the single line, and watches the area mark it suspect and keep every route over it at danger. They make the same lie on the junction, which has track circuits alone, with the train's radio cut and the junction's node killed, and watch the junction set a route over a train it can't see: what no interlocking catches with the evidence it has. The `/hunt/` page gains a section on wrong-side failures, where each lie plays its run before and after the defence, and each limit plays the run that hit it. Locally, `npm run hunt -- --seeds 1..1000 --mix lies` runs a thousand seeds of lies.

## Scope

In scope:

- Axle counters: in the layout, as data, on chosen sections beside their track circuits; in the plant, counting trains in and out at their joints; and in the field, as an indication of their own and a reset control
- Wrong-side faults in the plant and in `faults.own`: track circuits and axle counters that read clear, detection stuck in one position, and detection bypassed. Two right-side faults with them: an axle counter disturbed, and an obstruction on the line
- The plant's record of each, and `obstructionStruck`, judged in `noCollision`
- A baseline: the lies hunted on milestone 4's interlocking, and its failing runs recorded, before any cross-check
- Cross-checks on occupancy: two detectors, the sequence a train is seen in, and the trains' reports. Suspicion journaled, and kept across a restart
- Cross-checks on points: correspondence with the last throw, and detection seen to drop out on a throw
- The emergency stop, and an emergency rate in the cab
- Milestone 4's rules that take a reading of clear as proof, each judged again against a lie
- `liesNoticed`, and the rules for what no interlocking can defend against, marked `expected`
- Planted bugs, one or more per cross-check
- The `lies` mix, and the hunt, in rounds
- The panel: suspicion, axle counters and each lie drawn, and the lies as faults a visitor can make
- The write-up on what these failures mean on real railways, on the how-it-works page and the `/hunt/` page
- Decision records 0022 to 0026, and updates to 0009, 0010, 0011 and 0019

No ask of Troupe is foreseen. Every new fault is a `faults.own` kind on the world, as milestone 4's are, and every new invariant reads the history Troupe already records.

Out of scope (later milestones):

| Item | Milestone |
| --- | --- |
| The 3D close-up, drawing suspect sections and obstructions | 6 |
| Separate processes, TCP and Postgres; Stryker on the rules, the cross-checks and the invariants | 7 |
| Trains driven by sight in the hunt, and lamps that fail | Not planned: every timetabled train is a cab train, and a cab train reads no lamp (milestone 4, "Changes from the roadmap") |
| A train's odometry that lies, through wheel slip or slide | Not planned (open question 9) |
| Radio messages that are corrupted or forged | Not planned: a safety layer on the radio, as real in-cab signalling has, is a transport's job, not the interlocking's (open question 9) |
| A node that computes wrong | Not planned: it's one of the limits marked beyond the interlocking, below |
| A signaller's procedures: examining the line, resetting an axle counter by hand, a move on sight | Not planned, unless the hunt finds suspicion the railway can't clear by itself often enough to matter (open question 3) |

Design for these without building them. In particular:

- **A cross-check is a rule over the area's state**, folded from its journal, so Stryker in milestone 7 can mutate it and the invariants find what it broke. Keep each one in a function of its own, named for what it checks.
- **Suspicion is part of the view.** Milestone 6's scene reads the same `PanelView` for the area in view, so a suspect section and an obstruction are plain values in it, not something only the panel's SVG knows.

### Changes from the roadmap

The roadmap's scope names lying track circuits and detectors, axle counters beside track circuits, and a section that can't go from occupied to clear without a train being seen to leave it. Four things are added, and the roadmap now says so:

- **Obstructions and the emergency stop.** Milestones 3 and 4 put milestone 3's open question 6 here: a train's authority isn't shortened when a section ahead of it suddenly reads occupied. With lies and real obstructions that matters, and this spec answers it with an emergency stop.
- **Axle counters fail too.** A second detector that never fails proves nothing about defence in depth. So an axle counter can lie, and can lose its count, which needs a reset, the axle counter's own classic risk.
- **`liesNoticed`.** Most lies in a run hide nothing that matters by the time they end, so the safety invariants alone would under-report what the cross-checks do. `liesNoticed` judges each lie that hid something, whether or not a collision followed.
- **Milestone 4's rules are judged again.** Several of the hunt's fixes in milestone 4 take a reading of clear as proof that a train has moved on. Each is exactly where a lie bites, so each is checked against one.

## Design

### Repo shape

No new folders. What grows:

```
layouts/
  layout.schema.json   + axle counters on sections
  network.json         + axle counters on the single lines
src/
  layout/        + axleCounter on a section, and the checks that go with it
  plant/         + axle counters, the lies, obstructions, the emergency rate
  field/         + the axle counter's indication and reset, the emergency stop downlink
  interlocking/  + suspicion.ts (occupancy), correspondence.ts (points), and the emergency stop
  train/         + the computer's answer to an emergency stop
  rehearsal/     + the lies as faults, the lies mix, liesNoticed, beyond.ts, the planted bugs
  worker/        + suspicion, axle counters and obstructions in the view, the lies as commands
site/
  src/panel/     + drawing them, and the faults to make them
test/
  rehearsal/     + lies.test.ts, beyond.test.ts, baseline.ts
```

The fences don't change: the plant and the control system still meet only through `src/field/`, and `src/rehearsal/` is still imported by neither ([0001](decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)).

### The principle: any one lie, and what's beyond

Railway signalling is designed so that no single failure is wrong-side. Two independent failures at once are made rare, by keeping the things that fail independent, rather than defended against. Signal Box takes the same line, and makes it something the hunt can judge:

- **Any one lie is caught,** with any number of milestone 4's faults beside it, whenever the area had evidence against it: a sensor, a report, or the sequence it saw.
- **A lie the area had no evidence against is beyond the interlocking.** Each such case is a named limit, marked `expected` with why, and each comes with what real railways do about it.

| Limit | Why no interlocking catches it | What would |
| --- | --- | --- |
| `unseenUnheard`: a track circuit lies under a train, on a section with no axle counter, and the area can't hear the train and never saw it arrive | Every reading and report the area has says clear. It restarted, or lost its indications, while the train came, and the train's radio is cut or its computer down | A second detector of another kind, which is why the single lines get axle counters |
| `bothDetectors`: a section's track circuit and axle counter lie at once | Two independent failures at once | Nothing in the interlocking. Railways keep the two independent, so it's rare |
| `resetOverTrain`: an axle counter reset while the track circuit beside it lies clear over a train | The reset needs the track circuit to agree, and it lies: two failures at once | A sweep: a train sent through at caution before the section is trusted again |
| `bypassedAndStuck`: detection bypassed on points whose motor has stuck | The detector reports what working points would. Bypassed detection alone is harmless, and a stuck motor alone is caught | Detection on the blades, independent of the motor, and maintenance that never leaves it bypassed |
| `insideBraking`: an obstruction, or a lie the area has just noticed, inside the distance a train needs to stop at its emergency rate, with the time the area takes to hear of it | No signal stops a train shorter than its brakes | Lower speeds, longer overlaps |
| `lateBraking`: milestone 4's, a train braking late past what its overlap allows | Already `expected` in milestone 4 | Already in 0011 |

A node that computes wrong is also beyond Signal Box, and isn't modelled: it trusts its own code, where real interlockings run two or three computers that must agree. The write-up says so, and milestone 7's mutation testing is the nearest Signal Box comes to testing it.

**The limits are narrow by construction.** `beyond.ts` marks a violation `expected` only when the history shows the limit's conditions, at the moment the violation is about: the lie, where it was, which detectors the section has, whether the area heard the train and when it last restarted or lost its indications. It never marks one because a lie was merely under way. A planted bug that switches off a cross-check must be found as a violation, not marked `expected`, and T7 proves that for every bug. Decision record 0022 records the principle and the table, and is updated as each limit is built.

### Axle counters

An axle counter counts axles into a section at the counting heads on its joints, and out again, and reads clear when the count is back to zero. It fails differently from a track circuit, which is the point of having both:

- **It keeps its count when the area is away.** The count is the field's, not the interlocking's, so an area that restarts finds the section occupied if a train went in while it was down. A track circuit read after a restart says only what's on the section now, and a lying one says nothing.
- **It doesn't see what didn't pass a counting head.** An obstruction that falls onto the line, or a vehicle put there, isn't counted. A track circuit sees anything metal across its rails.
- **When it loses its count, it reads occupied until it's reset.** A reset with a train inside is its own wrong-side failure.

The design:

- **In the layout,** a section may have `"axleCounter": true`, beside its track circuit, which every section has. Not on a crossing's sections, which share one track circuit and would need counting heads at the diamond (open question 5). After changing the schema, `npm run schema`.
- **On the demo network,** the two single lines, SL1 and SL2, get axle counters: a head-on meeting there is the gravest thing a lie can cause, and the dispatcher's claims are all that keep trains apart on them. The junction and the terminus keep track circuits alone, so the hunt shows the same lie caught on one and beyond on the other.
- **In the plant,** an axle counter counts trains, not axles: a train is counted in when its head passes a counting head into the section, and out when its tail passes one out. The plant knows where every train's ends are, so this needs no axle model, and fails only by the faults below.
- **In the field,** each section with one gets an indication of its own, `{ kind: 'axleCounter'; id; occupied; disturbed }`, reported each cycle like the rest, and a control, `{ type: 'resetAxleCounter'; section }`.
- **In the interlocking,** a section reads occupied if either detector reads occupied or unknown, as 0010's fail-safe rule already says for one. Detectors that disagree for longer than a train takes to pass a section's joint, about two field cycles, make the section suspect (below).
- **A reset only with agreement.** The area asks for a reset of a disturbed axle counter only when the track circuit beside it has read clear for a full field cycle, and the section isn't suspect. A disturbed counter on a section with no track circuit, which the demo network doesn't have, would need a signaller.

Decision record 0024 records it.

### Lies and obstructions in the plant

Each is a `faults.own` kind on the world, drawn from the seed, carried out by the plant as an input, recorded and so noted, as milestone 4's are. Each picks what it lands on in its `draw`.

| Kind | Side | What the plant does while it lasts | Lasts |
| --- | --- | --- | --- |
| `trackCircuitClear` | wrong | The section's track circuit reads clear, whatever is on it: rust, leaf fall, a light train that doesn't shunt it | 5 s to 120 s |
| `axleCounterClear` | wrong | The section's axle counter reads clear, whatever its count. Only on sections with one | 5 s to 120 s |
| `axleCounterDisturbed` | right | The section's axle counter loses its count, and reads occupied and disturbed until it's reset, from the fault's end. Only on sections with one | 10 s to 120 s, then until reset |
| `detectionStuck` | wrong | The field reports the points detected in one position, drawn, wherever they lie, moving or not | 10 s to 120 s |
| `detectionBypassed` | wrong | The field reports the points as working points would be: detection drops out for the motor's throw time on each throw, then reads the position thrown to, wherever the points lie | 10 s to 120 s |
| `obstruction` | real | Something fouls the section: it's really occupied, its track circuit sees it, an axle counter doesn't, and a train that runs into it is stopped, recorded as `obstructionStruck` | 10 s to 120 s |

- **A lie touches only the sensor.** The truth isn't changed, so every incident is still judged on it ([0019](decisions/0019-safety-is-judged-on-the-plants-record.md)).
- **`detectionBypassed` is harmless alone,** since working points go where they're thrown. Drawn beside `pointsStuck` on the same points, it's the `bypassedAndStuck` limit. The draw doesn't force the two together: the mixes make them likely enough to meet, and T2 counts how often they do.
- **An obstruction is real,** not a lie, but it's here because the emergency stop is for it. `noCollision` reports `obstructionStruck` beside collisions between trains, and derives the same fact from the plant's notes, as it does for trains. An obstruction that appears inside a train's braking distance is `insideBraking`.
- **Weights.** Milestone 4's kinds stay at 1. The lies start at 1 each, and T2 measures how often each lands on something it can hide, a train or points a route will need, and sets the weights so each does a few hundred times per 10,000 seeds of the `lies` mix.

### The baseline: lies on milestone 4's interlocking

Before any cross-check, the `lies` mix is hunted on the interlocking as milestone 4 left it, 1,000 seeds in each mode. What it finds is the case for this milestone, so it's recorded as milestone 4's hunt was: each class of failure shrunk, its line kept in `test/rehearsal/baseline.ts`, and its failing run recorded for the site, with the commit it ran on. These are the "before" runs on the `/hunt/` page. After the cross-checks, `baseline.test.ts` replays each line and checks it now runs with no violation, or with only an `expected` one, and says which limit.

### Cross-checks on occupancy

The rule: **a section is believed clear only when its clearing is explained.** A section that can't be explained is suspect, and a suspect section counts as occupied for every rule that reads occupancy: setting and clearing routes, granting authority, releasing.

What explains a section going from occupied to clear:

- **The sequence.** While it was occupied, the next section along the way a train was going went occupied: the train moved on. A section that goes clear with nothing ahead of it seen occupied is a train that vanished.
- **A report.** A train the area knows reports a head and a length that put its whole extent beyond the section, along its authority's steps.
- **The other detector.** On a section with an axle counter, both detectors read clear, and agreed for a field cycle.
- **Nothing came in.** A section that went occupied with no train entering it, nothing occupied behind it and no train reporting there, is a failed track circuit or an obstruction. Going clear again explains itself. This keeps milestone 4's `trackCircuitFailed` from leaving every repaired section suspect.

What makes a section suspect:

- **A train vanished.** A section goes clear with no explanation. It's suspect, and so is every section the train could have run on to: along its authority if the area knows it, as the points lie, and if not, up to the next signal. A train can't be further than its authority lets it ([0011](decisions/0011-movement-authority-is-a-lease.md)), so the lease that keeps trains apart also bounds where an unseen one can be.
- **A report disagrees.** A train the area knows reports itself over a section that reads clear.
- **The detectors disagree** for longer than a train takes to pass a joint.

What clears suspicion: the same explanations, later. The section reads occupied again and a train is seen to leave it, a report puts the train elsewhere, or both detectors agree it's clear. A suspicion that nothing can clear without a signaller is counted by the hunt and marked `expected` by `timetableRecovers` with why (open question 3).

Built so:

- **Suspicion is journaled.** The reports an area hears are per run, not journaled ([0009](decisions/0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md)), but what the area decides from them is: `sectionSuspect { section, why, train? }` and `suspicionCleared { section, why }`. The fold stays pure, and what an area should do next is still derived from its state.
- **Suspicion survives a restart; trust doesn't.** `started` makes every section unknown, as it does now, but keeps every suspicion. Forgetting what you know on a restart is safe because unknown counts as occupied. Forgetting a suspicion would trust a section the area had reason to doubt. 0009 is updated with this.
- **The area also journals which train it last saw enter each section,** so a section occupied when the area went down, and clear from unknown when it came back, isn't trusted unless explained. This is the window milestone 4's open question 11 asked about, for the junction's routes with no points.

Decision record 0023 records the rule, and why suspicion is journaled and kept.

#### Milestone 4's rules that trust a reading of clear

The hunt's fixes in milestone 4 kept the railway moving after restarts and failed track circuits by taking clear as proof in more places ([0021](decisions/0021-the-hunt.md)): a section coming known clear from unknown behind a train releasing its route (`release-after-restart`), a train's report releasing what's known clear behind its head (`restart-before-release`), a route's front releasing when it and every section up to an occupied one read clear (`platform-held`), a route let go by a train standing in its last section once every section before it reads clear (`front-failed`), a train taken up inside a route whose sections ahead read clear (`taken-up-in-route`, `trainResumed`), and a train that has left when its report is past the boundary with every section known clear (`ran-on-past`).

Each now reads "known clear and not suspect". T4 writes, for each, a hand-made plan with a lie where the rule would read clear, and checks it releases nothing ahead of a train and gives no train authority over another. If one can't be made safe that way, its liveness bug comes back, and the fix must find other proof, such as the train's report.

### Cross-checks on points

The rule: **points are believed only when their detection follows what they were told.**

- **Correspondence.** The area keeps the position it last threw each set of points to, journaled with the throw. Points detected in any other position are out of correspondence, and count as undetected, until they're thrown again and seen to move.
- **Seen to move.** A throw from one position to the other must be seen to drop out of detection before it's detected in the new one. Points detected in the new position without being seen undetected first count as undetected until thrown again.
- **Detection that changes with no throw** is out of correspondence by the first rule.

The field reports a change on the tick it happens, and the motor takes 3 s to 5 s, so the drop-out is always seen unless the area is away. An area that comes back to find points detected in the position it last threw them to trusts them; in any other, it doesn't. Together these catch `detectionStuck` alone, and `pointsStuck` with it. They don't catch `detectionBypassed` with `pointsStuck`, which is the `bypassedAndStuck` limit.

Milestone 4's open question 11 left `noPointsUnderTrain` and `noRunThrough` with no planted bug found. With correspondence the obvious candidate, a signal that clears before its points are detected, is now reachable through a lie, and T7 plants it.

### The emergency stop

Milestone 3 left a train's authority alone when a section ahead of it went occupied. That was safe while the only such fault was a track circuit failing to occupied over clear track. A lie found late, or an obstruction, is a real danger.

- **When.** A section within a train's authority, ahead of its head, goes occupied, unknown or suspect, or points within it go undetected or out of correspondence, and it isn't the train itself. The area sends the train an emergency stop: `{ type: 'emergencyStop'; area; inReplyTo; version; at: Step }`, with the authority cut back to where the area last knew the train's head.
- **It can't be refused.** A shortening the train can't stop short of is refused, and the area takes it back, which is approach locking working as it should ([0011](decisions/0011-movement-authority-is-a-lease.md)). An emergency stop isn't taken back: the computer brakes at the train's emergency rate, and stands until the area gives it a new authority.
- **The cab has an emergency rate.** A train's spec gains `emergencyBraking`, above its service rate. The computer asks for it in `drive`, and the cab applies it. A cab that falls to safe still brakes at its service rate, as now.
- **Signals drop at once.** Every route over the section or points goes `releasing`, as it already does when its signal can no longer show proceed.
- **The cost.** Every `trackCircuitFailed` ahead of a train now stops it, as it would on a real railway. T6 measures what that costs the timetable, and `timetableRecovers`'s `withinMs` is measured again (open question 4).

`insideBraking` is the limit: an occupation the train couldn't have stopped short of at its emergency rate, from where it was when the area could first have known, a field report and a radio round trip after it began. Decision record 0025 records it, and 0011 is updated.

### Invariants

The safety invariants stay as milestone 4 left them, judged on the plant's record, with two changes:

- **`noCollision` covers obstructions,** from the plant's `obstruction` notes and `obstructionStruck`, as it covers two trains.
- **Every safety invariant asks `beyond.ts`** whether a violation hit one of the limits, and marks it `expected` with the limit's name and why if it did. Milestone 4's `lateBraking` marking moves there too, so there's one place that says what Signal Box doesn't defend against.

One new invariant, on the plant's notes and the journals together:

| Invariant | What it checks |
| --- | --- |
| `liesNoticed` | Every lie that hid something is noticed by its area within `noticeMs`: a section lying clear with a train or an obstruction on it is suspect, or reads occupied by its other detector; points detected where they don't lie are undetected or out of correspondence. A lie that hid nothing, such as a track circuit reading clear over clear track, isn't judged |

- **`noticeMs`** is a field cycle, a radio round trip, and the time a train takes to pass a joint, measured in T3, about 3 s on the site's timings.
- **What it's for.** Most lies end before they cause a collision in a given run, so `noCollision` alone would say little about the cross-checks. `liesNoticed` says whether each one did its job. The hunt's summary counts, by kind: lies drawn, lies that hid something, lies noticed, and lies beyond, by limit.
- **Order.** After the plant's safety invariants and `noConflictingRoutes`, before liveness, so a seed is still shrunk for a collision before a lie merely unnoticed.

Decision record 0019 is updated: one place for `expected`, and an invariant that reads both the plant and the journals.

### Mixes and the hunt

One new mix, and the lies join `heavy`:

| Mix | Draws |
| --- | --- |
| `lies` | The lies and obstructions, with the railway's own faults, and kills, pauses and partitions of the nodes, since a lie under a restart is the case the cross-checks find hardest |
| `heavy` | As milestone 4's, with the lies among every kind |

`all`, `nodes`, `network` and `railway` draw what milestone 4's did, so the hunt also shows the cross-checks haven't broken what milestone 4 fixed.

**How many seeds.** Milestone 4's last round was 10,000 seeds of every mix in both modes, 100,000 runs, at about 2.8 runs a second on this machine, about ten hours. With `lies` it's 120,000 runs, about twelve hours. T2 measures a run with the new faults, and if a run costs much more, the round is cut, never below 5,000 seeds a mix and mode, and 0026 says why. Hunts run one at a time, within the memory budget milestone 4's T8 set.

**Hunting in rounds,** as milestone 4 did: each failing seed classed, shrunk, traced, its run recorded before the fix, fixed, and kept in `test/rehearsal/found.ts`. Each round runs again from seed 1 until every mix and mode passes. Decision record 0026 tells this hunt, with a table of every bug and the counts of lies noticed and beyond.

**In CI,** the short hunt grows the `lies` mix, `--seeds 1..100` in both modes, and `baseline.test.ts`.

### Planted bugs

Each cross-check is shown to matter: switched off, it's found from random seeds by the invariant that names it, and not marked `expected`. Candidates:

| Bug | What it does | Caught by |
| --- | --- | --- |
| `no-sequence-check` | A section going clear is believed, explained or not | `liesNoticed`, `noCollision` |
| `ignores-reports` | A train's report never makes a section suspect | `liesNoticed`, `noUnsafeAuthority` |
| `trusts-either-detector` | On a section with an axle counter, either detector reading clear is enough | `liesNoticed`, `noCollision` |
| `resets-without-agreement` | A disturbed axle counter is reset whatever the track circuit reads | `noCollision`, `noUnsafeAuthority` |
| `forgets-suspicion` | `started` forgets suspicion, as it forgets indications | `liesNoticed`, `noCollision` |
| `no-correspondence` | Points detected anywhere count as detected | `noRunThrough`, `liesNoticed` |
| `clears-before-detection` | A signal clears before its points are detected in the route's position (milestone 4's open question 11) | `noRunThrough`, `noPointsUnderTrain`, and as T7 found, `noUnsafeAuthority` |
| `emergency-refusable` | An emergency stop is taken back if the train can't stop short, as a shortening is | `noCollision` |

As in milestone 4: reachable only through the scenario's `planted` option, declared in the folder each lives in, found by `npm run hunt -- --planted <bug>`, its line kept in `test/rehearsal/planted.ts`, and its run recorded for the site. A bug the hunt can't find is recorded as tolerated, with the test that shows why.

**The narrowness check.** For each bug, the hunt also checks that none of the violations it finds is marked `expected`. A limit that excuses a planted bug is too wide, and is narrowed before the bug counts as found.

### The panel

- **Belief and truth.** A section's view already has where trains really are and what its area believes ([0017](decisions/0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). It gains `suspect`, with why, and for sections with one, the axle counter's reading and whether it's disturbed. Points gain whether they're in correspondence. An obstruction is drawn where it is.
- **A lie is drawn as a lie.** A train on a section its area shows clear is drawn in the panel's warning style, so a visitor sees the gap between the railway and what the interlocking believes, the gap the cross-checks close.
- **The log** says what made each section suspect and what cleared it: "L_T8 suspect: u2 seen to enter, not seen to leave", and each emergency stop.
- **Faults a visitor can make.** Each lie the hunt draws is a fault on the panel too, on the section or points it lands on, beside milestone 3's track circuit failure: "Make it read clear", "Lose its count", "Stick detection", "Bypass detection", and "Drop something on the line". Each is a command in the worker's protocol, kept in the run's script ([0016](decisions/0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)).
- **The `/hunt/` page** gains "Wrong-side failures": each lie with its baseline run (what milestone 4's interlocking did) and the same plan on the fixed code, each limit with a run that hit it, the planted bugs, and the counts.
- **PostHog** gets `lie_made`, with its kind, never where.

### The write-up

A section on the how-it-works page, "When the railway lies", for a reader who has never seen a signal box: what a wrong-side failure is, why railways design against any single one, each cross-check and the real practice it stands for, and each limit with what real railways do about it. Clapham Junction in 1988, where a wiring fault let a signal show proceed with a train standing beyond it, is the story that made this practice what it is. Every fact about real railways is checked against its source when it's written, and the section cites it.

## Tasks

Do these in order. Each one ends with passing tests.

| Task | Status | Commit |
| --- | --- | --- |
| T1. Axle counters in the layout, the plant and the field | Done | e9cea67 |
| T2. Lies and obstructions in the plant, and the `lies` mix | Done | 3089d55 |
| T3. What the invariants say about lies, and the baseline | Done | c1b9d74 |
| T4. Cross-checks on occupancy | Done | 5893662 |
| T5. Cross-checks on points | Done | ddb8678 |
| T6. The emergency stop | Done | e39e8fa |
| T7. Planted bugs | Done | 3f320b2 |
| T8. The hunt | Done | 42bf5bc |
| T9. The panel, the site and the write-up | Done | 6a97947 |

### T1. Axle counters in the layout, the plant and the field

- `src/layout/schema.ts`: `axleCounter` on a section, and a check that refuses one on a crossing's section. `npm run schema`
- `layouts/network.json`: axle counters on SL1's and SL2's sections
- `src/plant/`: counting trains in and out, the count kept through anything that happens to the control system, and the reset control
- `src/field/`: the `axleCounter` indication and `resetAxleCounter`
- `src/interlocking/`: a section reads occupied if either detector does, and nothing more yet
- Decision record 0024, Proposed

**Done when** tests cover:

- [x] A train running through a section with an axle counter is counted in by its head and out by its tail, and the section reads occupied by both detectors for the same ticks, give or take a joint's length.
- [x] An area that restarts while a train stands in a section with an axle counter finds it occupied from the field's first full report.
- [x] An obstruction placed by hand on a section with an axle counter reads occupied on its track circuit only.
- [x] A layout with an axle counter on a crossing's section is refused at load, naming the section.
- [x] Every existing test passes unchanged, the site's e2e suite among them, and the hunt's `--seeds 1..100` on every mix gives the same summaries as before, since nothing yet lies.

**As built:**

- Every section of SL1 and SL2 has a counter, the junction's J_T2 to J_T5 and the terminus's T_T15 and T_T16 among them, since both lines run into those areas. The junction's and the terminus's other sections keep track circuits alone.
- The area keeps a counted section's two readings beside its one belief, `occupied`, which every rule still reads. Its snapshot version went from 4 to 5.
- A count out at zero, as after a reset with a train inside, disturbs the counter until it's reset. The plant records `axleCount` on every change and every reset.
- One test changed with the layout. Release's T8 case hand-writes a single-line history, and its helper now reports each counted section's counter beside its track circuit, as the field does. Without the counter's reading, the section stays unknown, as 0010 says it should.
- The short hunt gives the same summaries on nine of its ten mixes and modes. On contract `heavy`, one seed fewer has an `expected` violation: seed 43's late-braking overrun no longer happens. A train entered a counted section whose track circuit had failed, so the counter's reading changed alone, and the area journaled it. That one extra append moved the run's timing. The area's belief of every section was the same throughout, and no seed fails on any mix. 0024 gives the table.
- Milestone 4's recorded runs never heard a counter. `replayOf` folds a history with no counter reading on the layout without counters, so the site draws them as before (0024).

### T2. Lies and obstructions in the plant, and the `lies` mix

- `src/plant/`: each kind in the table as a recorded plant input, `obstructionStruck`, and the struck train stopped
- `src/rehearsal/`: each kind's `draw`, `lastingMs` and weight, and the `lies` mix and `heavy`'s change
- Measure what a run of `lies` costs, how often each kind lands on something it can hide, and how often `detectionBypassed` meets `pointsStuck`. Set the weights and the hunt's size from them

**Done when** tests cover:

- [x] Each kind, put in a plan by hand, does what the table says while it lasts, and stops when it ends, with each beginning and end in the plant's notes, and the truth untouched.
- [x] A disturbed axle counter reads occupied after its fault ends, until a reset.
- [x] A train that runs into an obstruction is stopped, and `obstructionStruck` is recorded once.
- [x] A lie on a train or points that aren't there, or on a section with no axle counter for the axle counter's kinds, is refused by the plant at once, or never drawn.

**As built:**

- **What a lie hides is the plant's to say.** The plant records `hiding { fault, hiding }` when a lie starts or stops hiding something, judged on the truth each tick: a track circuit reading clear with anything on its section, an axle counter reading clear with a train on its section, points detected where they don't lie. `liesOf` in `src/rehearsal/lies.ts` reads each lie's stretches back from the notes, for T3's `liesNoticed`. `src/plant/sensors.ts` is the one place that says how each fault changes a reading, for the field's reports and for that judgement.
- **A lie reports what it says,** whatever else is wrong with the sensor: `trackCircuitClear` reads clear over a failed track circuit, and the detection lies win over `pointsUndetected`. Of two lies on one set of points, the first begun is reported. A `trackCircuitClear` on a crossing's section makes both read clear, since they share one track circuit. `trackCircuitFailed` stays as milestone 4 had it, on the one section.
- **An obstruction lies at a point,** `offset` metres from the section's first end, drawn in whole metres from 1 m to 1 m short of the far end. A train is struck when its extent comes to cover it, or covers it as it appears, once for each obstruction. It stops for good, as a collision does, with `stopped: 'obstruction'`. `noCollision` doesn't judge `obstructionStruck` until T3.
- **A lost count.** `axleCounterDisturbed` disturbs the counter as it begins, recorded as an `axleCount` with cause `disturbed`. A reset while the fault lasts is recorded and doesn't take. After the fault ends, the counter stays disturbed until a reset.
- **Bypassed detection** reports a copy of the points taken as it begins, thrown as the points are thrown, on the run length the real points drew, so on working points it reads exactly what they do and the points' draws don't move. On stuck points it draws a run length of its own.
- **Weights, as `npm run measure:lies` measured them** (300 seeds of `lies` a mode, [`data/0026-t2/`](decisions/data/0026-t2/)). At weight 1, each kind is drawn about 1.8 times a seed. Hiding something, per 10,000 seeds: `trackCircuitClear` 2,783, `axleCounterClear` 3,767, `detectionStuck` 8,783, `detectionBypassed` 0. Counted the same way: `axleCounterDisturbed`, a train entering its section before the reset, 2,667; `obstruction`, a train running onto it, 1,800, nearly all struck. Every one is far above a few hundred, and Troupe's weights go no lower than 1, so all stay at 1, as milestone 4's did.
- **`detectionBypassed` met `pointsStuck`** on the same points 24 times in 600 seeds, 400 per 10,000, and hid nothing in any of them: it needs a throw while both are under way. So `bypassedAndStuck` will be rare in the hunt. T5 shows it on a plan made by hand, and if T8 wants it drawn, raising `detectionBypassed`'s weight is open question 8's.
- **The hunt's size.** A run of `lies` takes 2.42 s on average, and one of `all` 2.36 s, run one at a time on the same machine. So a round stays 10,000 seeds of every mix in both modes, 120,000 runs.
- **`heavy`** now draws about 1.4 times as many faults as `all`, down from 1.7. It still draws twice the rate three at once, but the lies last about a minute and hold those three places longer. `mixes.test.ts` says so.
- **The short hunt.** On `all`, `nodes`, `network` and `railway`, seeds 1 to 100 give T1's summaries exactly, in both modes. On milestone 4's interlocking, `heavy` fails 60 and 73 seeds of 100 in contract and chaos mode, and `lies` 63 in each. Most fail `timetableRecovers`; some fail `noRoutesLeftLocked` (8 to 17 a mix and mode), `noUnsafeAuthority` (3 to 7) and, in contract `heavy`, `noPointsUnderTrain` (1). CI runs both mixes with `--known` set to these summaries, in `data/0026-t2/short-hunt/`, until T8's last round passes, as milestone 4 did.
- No `flickers` option yet (open question 6): T4 adds one if the sequence check needs it.

### T3. What the invariants say about lies, and the baseline

- `noCollision` over obstructions, `liesNoticed`, and `beyond.ts`, with milestone 4's late braking moved into it
- `noticeMs`, measured
- The baseline: 1,000 seeds of `lies` in each mode on the interlocking as it stands, each class shrunk, its line in `test/rehearsal/baseline.ts`, its run recorded
- Decision record 0022, Proposed. Update 0019

**Done when** tests cover:

- [x] Each limit, on a hand-written history, is marked `expected` with its name, and each near miss isn't: the same lie with the train heard, with an axle counter on the section, with the area up throughout, with the obstruction further than the train's braking distance.
- [x] `liesNoticed` finds an unnoticed lie at the right time, passes one noticed within `noticeMs`, and skips one that hid nothing.
- [x] Every test history of milestones 1 to 4 that passed every invariant still does.
- [x] The baseline finds at least one violation that isn't `expected` for each lie that can hide something, or says why it can't on this network, and each class's run is recorded.

**As built:**

- **`src/rehearsal/beyond.ts`** holds the limits, each a function of its own, and `withLimits`, which wraps each safety invariant and `liesNoticed`. A violation that hits a limit carries `expected`, the why in words, and `limit`, its name. `lateBraking` moved there from `noOverrun` unchanged. The liveness invariants keep their own markings. What each limit reads, and why each is narrow, is in 0022.
- **"Heard" and "seen".** `unseenUnheard` needs the area's journal to hold no authority for the train, and the plant's record to show its radio cut or its cab held, from the lie hiding it on. It also needs the area never to have believed the section occupied since the train came onto it, and to have started or lost the section's indications in that time.
- **`insideBraking` covers obstructions only,** on the train's service rate. As an obstruction begins, the plant records each train heading for it, with its distance, speed and braking rate (`approaching` on the `fault` entry), since the record has no positions otherwise. T6 moves it to the emergency rate, and adds a lie noticed too late, judged from the emergency stop.
- **A limit the spec didn't foresee, `onMovingPoints`:** an obstruction that falls on points already moving, with no train there. All three `noPointsUnderTrain` seeds of the baseline were this.
- **`liesNoticed`** is in `src/rehearsal/lies.ts`, on timelines of each area's beliefs folded from its journal (`areas.ts`). Before T4 and T5, noticed means the other detector reads occupied, or the points read undetected. `unknown` doesn't count. A restart starts the clock again. An area with no journal in the history isn't judged, and `liesNoticed` isn't one of `safetyInvariants`, so the check on every test's plant doesn't run it.
- **`noCollision` over obstructions** reports `obstructionStruck`, and works out for itself a train whose head ran on out of a section an obstruction lay on since before its head came onto it. It doesn't count a train merely on the obstruction's section, which T6's stop short of it would break.
- **`noticeMs` is six field cycles,** 3 s on the site's timings and 9 s on tight ones (`noticeMsOf`). On the rush with no faults, the field took at most 147 ms, the radio 1,380 ms there and back, and the two detectors changed on the same tick (`test/rehearsal/notice.test.ts`).
- **A replay runs on `heavy`,** in the hunt and on the site, since `railway` doesn't declare the lies and no line with one could replay (ca88704).
- **The baseline,** 1,000 seeds of `lies` in each mode at 9748a03, failed 871 in each. 0022 gives the table. Four classes were shrunk and recorded, into `data/0022-baseline/runs/`, with their lines in `test/rehearsal/baseline.ts`:
  - `track-circuit-clear-unnoticed`: `trackCircuitClear`, `liesNoticed`
  - `detection-stuck-unnoticed`: `detectionStuck`, `liesNoticed`
  - `detection-stuck-authority`: `detectionStuck`, `noUnsafeAuthority`
  - `obstruction-struck`: an obstruction, `noCollision`
  
  `axleCounterClear` found nothing unmarked, since the track circuit beside it overrules it. `detectionBypassed` found nothing at all. No two trains met in 2,000 runs. T9 serves the runs on the site.
- **CI's short hunt** knows `lies` and `heavy`'s failures in seeds 1 to 100 at T3 (`data/0026-t3/short-hunt/`). `liesNoticed` and the obstructions struck take them from T2's 60 and 73 failing seeds to 94 and 97 for `heavy`, and from 63 to 81 in each mode for `lies`. `all`, `nodes`, `network` and `railway` still fail none.
- **Left for the hunt to settle,** in 0022's consequences:
  - The clock starts as a lie begins to hide, so radio delays may make a report-based notice late through no fault of the interlocking.
  - A killed area's journal doesn't show that it's down, so `liesNoticed` counts that time against it.

### T4. Cross-checks on occupancy

- `src/interlocking/suspicion.ts`: what explains a section clearing, what makes it suspect, what clears suspicion; `sectionSuspect` and `suspicionCleared`; the last train seen to enter each section
- `started` keeps suspicion. Update 0009
- Detectors that disagree, and resets only with agreement
- Every rule that reads occupancy reads "known clear and not suspect", and each of milestone 4's rules in "Milestone 4's rules that trust a reading of clear" judged against a lie
- Decision record 0023, Proposed. Update 0010

**Done when** tests cover:

- [x] A track circuit lying under a standing train, a running one, one the area hears and one it doesn't, is made suspect, with its why, and no route is set over it. Each case is also run with the lie beginning before the train enters.
- [x] A train that vanishes makes the sections it could have reached suspect, no further than its authority, or the next signal for a train the area doesn't know.
- [x] A repaired `trackCircuitFailed` over clear track leaves nothing suspect.
- [x] An area restarted over a suspect section still holds it suspect, and one restarted over a section a train entered before it went down doesn't trust it clear unexplained.
- [x] For each of milestone 4's rules that trusted clear, a plan with a lie where it reads clear releases nothing ahead of a train and gives no train authority over another, and `found.test.ts` still passes.
- [x] `baseline.test.ts` passes for every occupancy lie: no violation, or only `expected` ones, each naming its limit.

**As built:**

- **`src/interlocking/suspicion.ts`** holds the rules, each a function of its own: what explains a section going clear (`explanation`: the other detector, the sequence, a report, or nothing having come in), what makes a section suspect, on the field's reports (`clearingEvents`, `detectorsDisagree`) and on a train's (`reportedEvents`), what clears it, and when a disturbed counter may be reset (`resetsAgreed`). The area journals `sectionSuspect` and `suspicionCleared` in the same append as the report that caused them, before the releases they allow. 0023 tells each rule.
- **What came in is folded, not an event of its own.** `entered` in the area's state is folded from the indications the area journals already: the train that held authority over the section as it went occupied, the neighbours a train could have come from, whether nothing could have, and whether its train was seen to move on. `started` keeps it, and every suspicion. `AREA_SNAPSHOT_VERSION` is 6.
- **Suspect counts as occupied in `occupancy()`,** so every rule that reads occupancy reads "known clear and not suspect" without changing. The few that need proof a train is somewhere, such as an occupied section ahead of a route's front, read the raw `reads()`: a suspicion proves nothing.
- **Milestone 4's six rules that trusted clear,** in `test/interlocking/trusted-clear.test.ts`, each on a plan with a lie where it read clear. Each now releases nothing ahead of the train and keeps its route locked until the train's report proves the track clear. Two needed more than "not suspect" to keep their liveness: a report that clears a suspicion releases what that allows, so `release-after-restart` and `platform-held` still release once the train has gone by. And a train the area suspects a section of isn't counted as having left, by `ranOnPast` or otherwise, until its reports clear it, since once it's gone nothing it says reaches the area. `found.test.ts` still passes.
- **Reports come late.** Tracing the hunt, reports reached their area 2 s to 7 s after they were sent in contract mode, longer than `staleAfterMs`. So a report clears a section only if the train's extent, over any joint, was off it when it reported, and it couldn't have run onto it since along its authority. It never clears what's ahead of a train.
- **The train reports as its head comes into a section** ([0012](decisions/0012-a-trains-computer-keeps-nothing.md)), and the head's own section is suspect if it reads clear, however far in. On renewals alone the baseline's `track-circuit-clear-unnoticed` was still unnoticed after `noticeMs`. The extra reports moved one planted bug's run, `no-single-line-claim`, whose line was printed again and its run recorded again.
- **The two halves of a crossing** share one track circuit, so one half's clearing explained explains the other's.
- **The fringe.** Only an area's own sections are suspected. A train running out over a boundary leaves its last section suspect until its report puts it past, since the area can't see the neighbour's track. Open question 10 is what's left.
- **Two detectors.** They disagree after two field cycles, and a disturbed counter doesn't disagree, since it has lost its count. A reset is asked for once the track circuit has read clear for a cycle and the section isn't suspect, at most once each `staleAfterMs`, and isn't journaled ([0024](decisions/0024-axle-counters-sit-beside-track-circuits.md)).
- **The invariants.** `liesNoticed` counts a lie noticed once its area suspects the section, and `unseenUnheard` doesn't mark a violation over a section the area suspected ([0022](decisions/0022-any-one-lie-and-what-is-beyond.md)). `timetableRecovers` marks a standstill `expected` while an area still suspects a section it suspected before the faults ended, and names it (open question 3).
- **The baseline.** `track-circuit-clear-unnoticed`, the one occupancy lie with a class, now runs with no violation. `axleCounterClear` had none to begin with.
- **CI's short hunt** knows `lies` and `heavy`'s failures in seeds 1 to 100 at T4 (`data/0026-t4/short-hunt/`, with every mix's summary). `heavy` fails 77 seeds in contract mode and 82 in chaos, down from T3's 94 and 97, and `lies` 62 in each, down from 81. Of `lies`' 62 in contract mode, one has an occupancy lie unnoticed, seed 82's, a track circuit lying clear over an obstruction: an obstruction is something that came in from nothing, which explains its going clear, as it does a repaired failure. T6's emergency stop is the answer to obstructions. The other 61 are points lies (T5), obstructions struck (T6), and 7 seeds standing still after the faults end, all of which failed at T3 too: seed 43's, looked at, had nothing suspect, and stuck points. `timetableRecovers` failed 58 `lies` seeds at T3. `all`, `nodes`, `network` and `railway` still fail none, and every tenth seed repeated its history.

### T5. Cross-checks on points

- `src/interlocking/correspondence.ts`: the last throw journaled, correspondence, and seen to move
- An area that comes back trusts only detection in the position it last threw to

**Done when** tests cover:

- [x] `detectionStuck`, beginning before a throw, during one and after one, leaves the points undetected to the area until thrown again and seen to move, and no signal clears over them.
- [x] `pointsStuck` with `detectionStuck` is caught, and `pointsStuck` with `detectionBypassed` is marked `bypassedAndStuck`.
- [x] Points thrown and detected as they should be clear their routes as fast as before, give or take a field cycle.
- [x] `baseline.test.ts` passes for every points lie.

**As built:**

- **`src/interlocking/correspondence.ts`** holds the rules, each a function of its own. A set of points' belief keeps where the field last detected them, where the area last threw them, and whether their detection has followed: `thrown` (waiting for the drop-out), `away` (thrown while the area was away, so it trusts them detected where sent), `droppedOut`, `corresponds`, and `lost`, out of correspondence until thrown again. `detection()` is what every rule reads: where they're detected only while they correspond, else undetected. `canSet`, `routeIsClear`, the throws, the walks over points and registering on an approach read it, and so does `status`, as it reads suspect sections as occupied. 0010 tells each rule.
- **The last throw is folded, not journaled,** as T4's `entered` is. After each event, the fold takes the throws its new state calls for, as `outputsOf` commands them, so it can't lag the command. Before its first throw, the area takes every set of points as thrown normal while it was away, where the plant starts them, so a lie in place before the first throw isn't trusted either.
- **Seen to move.** Detected in the new position with no drop-out first is `lost`. Back in the old position after the drop-out is `thrown` again, not `lost`: a cycle's report sent before the drop-out may come after it in chaos mode. A throw to where the points are detected already can't be seen to move, so it stays `lost`.
- **Throws read the belief.** A set of points is commanded under what might be a train only if the area believes it lies there already, so a detector lying where a route needs the points can't get them thrown under a train.
- **`started` says the area checks correspondence,** `{ type: 'started', correspondence: true }`, and keeps every last throw and doubt. A journal whose `started` doesn't say so, from before T5 or written by hand in milestones 1 to 4's tests, is folded as the area then believed its points, wherever detected. So the baseline's recorded runs still show milestone 4's interlocking failing, on the site and in `baseline.test.ts`, and every earlier hand-written history means what it did. `AREA_SNAPSHOT_VERSION` is 7.
- **Out of correspondence until a route throws the points the other way.** A route waiting on them holds them where they are, so the railway may stand until a signaller swings them, which Signal Box doesn't do. `timetableRecovers` marks such a standstill `expected` and names the points, as T4 does for suspicion. On the hand-made plan of `pointsStuck` and `detectionStuck` on L_P3, the rush stood for the rest of the run (`test/rehearsal/correspondence.test.ts`). T8 counts how often (open question 11).
- **A limit the spec didn't foresee, `stuckMidThrow`.** The baseline's `detection-stuck-authority` was a lie begun mid-throw, in the position the points were going to: L_P3 thrown reverse at 10.1 s on a 5.0 s throw, its detection stuck reverse at 14.3 s, 0.8 s before they lay there. The area had seen the drop-out, and detection came where it sent them within the motor's time, as working points give it. No correspondence can tell, so `beyond.ts` marks it, narrowly: stuck where the points came from, begun before the throw, or on points that never got there isn't it. T3's account of that run said the points lay normal, and is corrected in `baseline.ts` and 0022.
- **`liesNoticed`** counts points out of correspondence as noticed, since `areas.ts` folds what the area believes. The baseline's `detection-stuck-unnoticed` now runs with no violation. The short hunt found it judging an area before it had ever run: in seeds 14 and 59 of `lies`, detection stuck before the area's first `started`, and the area believed the points undetected from its first report. A lie begun before an area's first start is now judged from that start (0022).
- **As fast as before.** On seed 1 of the rush with no faults, each of the 33 routes cleared exactly as long after it was set as at 5893662 (`data/clearing-5893662.json`), within the test's bound of a field cycle: a route over working points clears on the report that detects them thrown.
- **CI's short hunt** knows `lies` and `heavy`'s failures in seeds 1 to 100 at T5 (`data/0026-t5/short-hunt/`, with every mix's summary). `heavy` fails 20 seeds in contract mode and 13 in chaos, down from T4's 77 and 82, and `lies` 13 in each, down from 62, with no seed failing that didn't at T4. Every `lies` failure is an obstruction struck, T6's. Of `heavy`'s, besides obstructions:
  - **Points lies unnoticed** in contract seeds 51, 86 and 89 and chaos seed 69. Seed 51's, traced, began while the single line was down, and the area held L_P1 out of correspondence from its first report on starting again: 0022's consequence that a killed area's journal doesn't show it's down, left for T8. The other three weren't traced.
  - **Chaos seed 71's authority across moving T_P2,** as at T4. Detection was bypassed while the motor was stuck, and the bypass followed a throw the stuck motor ignored. Then the motor was freed and the points moved, so the bypass reported them home 0.5 s before they lay there. That is `bypassedAndStuck`, but its hiding began just after the stuck stretch ended, so the limit doesn't reach it. The plant doesn't record a throw a stuck motor ignores, so T8 decides whether to record one and widen the limit to a bypass following such a throw.
  - **Occupancy lies unnoticed** in 3 seeds in contract mode, one a track circuit lying over an obstruction, and 2 in chaos, 4 standstills, and 2 routes left locked, all in seeds failing at T4 too.

  `all`, `nodes`, `network` and `railway` give T4's summaries exactly, in both modes, and every tenth seed repeated its history.

### T6. The emergency stop

- `src/field/`: `emergencyStop` on the radio, and `emergencyBraking` in a train's characteristics and in `drive`
- `src/interlocking/`: when to send one, journaled, and the routes over it `releasing`
- `src/train/`: the computer brakes at its emergency rate, stands, and takes up a new authority
- The timetables' trains get an emergency rate
- Measure what the emergency stop costs the rush with milestone 4's faults, and set `withinMs` again
- Decision record 0025, Proposed. Update 0011

**Done when** tests cover:

- [x] An obstruction ahead of a train, further than it needs to stop at its emergency rate, stops it short with no incident. One inside that distance is struck, and marked `insideBraking`.
- [x] A train that can't stop short of an emergency stop still brakes, and the area doesn't take the stop back.
- [x] A train stopped by an emergency stop runs on once the cause has gone, and `timetableRecovers` passes.
- [x] Milestone 3's case, a track circuit failing to occupied ahead of a running train, now stops the train, and the site's e2e suite says so.

**As built:**

- **`src/interlocking/emergency.ts`** holds the rules (0025). A cause is a section of the train's authority ahead of its head going occupied, unknown or suspect, or points of its routes on its way going undetected or out of correspondence. Unknown counts only once the area has had its first full report of its run. A suspicion of the train itself isn't one, and in the head's own section only points at the joint ahead count.
- **What the area doesn't know about a train it can't see.** A section counts only beyond the train's reach since its last report: 10 m, and as far as it could have run since the report was sent, plus `staleAfterMs`, accelerating at `fastestAcceleration`, a new option (1 m/s², above every timetable's 0.8), never faster than the faster of its speed and line speed. The first build tried a grace timer on the section next ahead, and stopped trains whose computers had gone quiet as they rolled into it, in `test/train/computer.test.ts` and `test/interlocking/authority.test.ts`. The reach replaced it. Reports carry `holds`, and a new `sentAt`, the computer's clock as it sent them: the area times the reach from it, or from when the report came if sooner. Without it, the network example's failover at 20 minutes had single judge 1T03 by a report from before node-2 died, which Troupe's remoting had held, and stop it for L_T2, its own section: it stood there for good, and `test/example-network.test.ts` failed.
- **The stop is journaled,** as `emergencyStopped { train, version, at, cause }`, a new version of the authority with `emergency` set, its routes and steps kept, so its routes stay locked while the train may not stop short. Its routes go `releasing` as their signals drop. Grants skip a stopped train, and its answer is `emergencyStop` for as long as it lasts, which nothing can refuse. `emergencyLifted { train, version }` gives back the authority under a new version once a report shows the train standing, holding the stop's version, with every route over a section beyond its head's locked for its setting and everything ahead clear. The first build wanted every route of the authority, and a route released behind the train held the stop for good: the found bugs `late-drive-hold` and `gap-behind` replayed into standstills, u2 stopped short of L_T11 with L_S8-L_S2 released behind it. The second wanted every route over a step from the head on, and the short hunt's contract `all` seeds 27, 49, 88 and 89 stood still: u2, stopped at L_S2, had released L_S8-L_S2 by standing at its end. A standing report under a stop also clears what the area suspected of the train ahead of it. `AREA_SNAPSHOT_VERSION` is 8.
- **A stop is renewed while the area hears the train,** as an authority is, by each `emergencyStop` the area answers. The first build let it lapse a lease after the stop: the train registered again on the approach it stood on and was handed on, and in the short hunt's contract `lies` seed 93, b2, stopped for J_T13 and braked into it, ran into the obstruction 62 m on. Now a stop lapses only once the area doesn't hear the train. The site's e2e test sees 1T01 stand where it stopped for the minute L_T3 is failed, and `test/rehearsal/emergency.test.ts` sees u1 do it for 5 minutes, then run on.
- **Never lifted for the section the train stands in.** A section that went occupied ahead of a train, and that the train braked into, reads occupied for as long as the train is there, so its cause is never seen to go. One that was unknown or suspect has gone once the area knows it again and suspects nothing of it but the train. `timetableRecovers` marks a standstill under such a stop `expected`, from before the faults ended, as it marks one under a suspicion, only while the plant has the train's head in the stop's section. `test/rehearsal/emergency.test.ts` puts an obstruction 150 m into L_T4 as u1 enters L_T3: u1 stops short, in L_T4, and stands.
- **A train the plant stopped for good,** struck, collided or derailed, makes a standstill `expected`: the plant never moves it again, and the incident is the safety invariants' to judge. In contract `heavy` seed 54, an obstruction fell under u2 standing in T_T15.
- **`alreadyOccupied`, a new limit** (0022). An obstruction falling ahead of a train in the section its head is already in, or lying in a section a train is placed into, is beyond any interlocking. So is one in the next section as the train runs into it within `noticeMs`, which read as the train's own occupation: chaos `heavy` seed 82, b2 running into J_T13 2.2 s after an obstruction fell there. The plant records `headIn` with each train heading for an obstruction whose head is in its section. At the service rate, `insideBraking` had covered the short hunt's one case, `lies` seed 95: b2 246 m short of an obstruction in J_T8, inside the 310 m it needs at its service rate but not the 227 m at its emergency rate.
- **The computer** brakes at once on a stop: `drive` to 0, nothing displayed, `emergency: true`, and reports holding the stop. It ignores an authority from that area no newer than the stop, and a `noAuthority` answering a later report lets the stop go.
- **The plant** brakes a cab driven with `emergency` at the train's `emergencyBraking`, recorded as `cabEmergency`, and a cab braking so with nothing displayed is no overrun. Late braking lowers the emergency rate by the same extra distance from line speed. A train's emergency rate defaults to its service rate, and `placeTrain` refuses one below it. The site's plant record says so.
- **The emergency rate is 1.2 m/s²** for every timetabled train, about 12% g, the standard for new multiple units in RSSB's review of TPWS, cited in 0025 (open question 7). `emergencyBraking` is required in a timetable and refused below `braking`, and the JSON Schemas are written again.
- **`insideBraking` judges at the emergency rate,** as the plant records it with each train heading for an obstruction. A record from before T6, with none, is judged at the service rate. So the baseline's `obstruction-struck`, 348 m ahead of u2 at 20 m/s, is now further than the 227 m u2 needs, and its line runs with no violation: `baseline.test.ts` counts obstructions among the answered lies. A lie noticed too late isn't given `insideBraking`, since `liesNoticed` judges the noticing (0022).
- **Planted `clears-on-occupied`'s line no longer broke anything,** as the stop caught it. Its hunt found it again at seed 34 of `railway`, but with the bug that run stood still from 178 s, before b1's cab showed an unsafe authority, and the site stops a run at its first violation. Hunted on from seed 35, it was found at seed 93, shrunk to 2 spells of radio loss, ending at 124.6 s, and that's the line in `test/rehearsal/planted.ts` now, which says a planted bug's seed must break nothing before its invariant. Its run is recorded again for the site and its hunt page. The others replay as before.
- **On the site,** a train's authority line no longer takes clicks meant for the track under it, which hid the failing of L_T3 under 1T01's line in the new e2e test.

- **What the stop costs** (open question 4), by `npm run measure:stops`, on seeds 1 to 100 of `all` in contract mode, in `docs/decisions/data/0026-t6/stops.json`, with every run in `stops-runs.json`:
  - **247 stops in 85 seeds:** 171 for points undetected, 45 for a section unknown, 28 occupied and 3 suspect. 236 were lifted and 2 lapsed as the area stopped hearing the train. 9 never ended, all but one for a section occupied. The median stop lasted 17 s, and 9 in 10 under 89 s.
  - **5 seeds end with a train standing for good** under a stop for the section it braked into, after a section went occupied just ahead of it at speed. `timetableRecovers` marks each `expected` (0025), as nothing but a signaller could lift it: a move on sight, milestone 4's open question 3, which this milestone doesn't plan. T8 counts it again, and the write-up says so.
  - **`withinMs` stays at 420 s**, and the quiet tail stays as it is. No seed fails, and in the 73 seeds with no standstill marked, the longest the railway stood still was 402 s. That's counted from when the timetable started, not from when the faults ended, which is what the bound judges.
- **The short hunt,** seeds 1 to 100 of every mix in both modes, as CI runs it, is in `docs/decisions/data/0026-t6/short-hunt/`. `all`, `nodes`, `network` and `railway` fail no seed in either mode, as at T5. `heavy` fails 7 in each mode, against 20 and 13 at T5, and `lies` 1 in each, against 13. Every tenth seed repeated its history. CI's short hunt now knows T6's failures, from these summaries.
- **The failures T6 didn't have at T5** are all T8's: none is the stop's doing.
  - **Lies not noticed:** contract `heavy` 68, chaos `heavy` 73 and 86, and `lies` 78 in both modes. Seed 78 is a `trackCircuitClear` on J_T10, the last section of b1's route to the edge, taken as b1 leaving. In chaos 73 the lie led on to a strike. The stop changed the timing, not the cross-checks.
  - **Routes left `releasing`:** contract `heavy` 79 and chaos `heavy` 84. A train left the railway with a section behind it suspected or failed, and its route never released. In seed 79, a junction restart under a partition, then b1's late report after it had gone, left J_T10 suspect. In seed 84, b2 left at J_J7 with J_S6-J_S7 still locked over J_T13. These are T4's sequence checks. An earlier run of T6 had contract `heavy` seed 6 the same way, J_T9 failing as b1 ran into J_T10 and off the edge; it passes now, but the gap is the same.
- **Expected marks:** the mixes without lies have a few more seeds with a violation marked `expected` than at T5 (27 against 24 in contract `all`). Before reports carried `sentAt`, 52 did: 22 seeds of `all` ended with a train standing for good under a stop made on a report held through a failover, for the section it was in all along.

### T7. Planted bugs

- The planted names, in the folders they live in, reachable only through `planted`
- Each found by `npm run hunt -- --planted <bug>`, its line in `test/rehearsal/planted.ts`, its run recorded
- The narrowness check in the hunt script

**Done when:**

- [x] Every planted bug is found from random seeds by an invariant it lists, shrunk, and its line replays in `planted.test.ts`, or is shown harmless, with the test that shows why.
- [x] No violation any planted bug's hunt finds is marked `expected`.
- [x] The site still can't plant a bug, as milestone 4's T6 checks.

**As built:**

- **Eight new bugs,** each where its cross-check lives, and each reachable only through the scenario's `planted` option. `no-sequence-check` and `ignores-reports` are in `explanation` and `reportedEvents` (`suspicion.ts`). `resets-without-agreement` is in `resetsAgreed`. `trusts-either-detector` is in both `believed` (`fold.ts`) and `detectorsDisagree`. Planted in `believed` alone, the disagreement check would make the section suspect two cycles later, and the bug would do nothing. `forgets-suspicion` is in `restarted`. `no-correspondence` is in `started`, so the area never checks correspondence, as on a journal from before T5. `clears-before-detection` is in `routeIsClear`. `emergency-refusable` is in the train's computer, which refuses a stop it can't stop short of at its service rate, as it refuses a shortening, and runs on with what it held. The area never sees a stop refused, so a bug on its side alone would never fire. `test/interlocking/planted-cross-checks.test.ts` and `test/train/computer.test.ts` show each one firing.
- **A run's journals are read back with the rules its area kept, bug included.** Each invariant used to fold an area's journal with a sound model. With a bug in the fold, such as `forgets-suspicion`, that read back what a sound area would have believed, not what the bugged one did, and `liesNoticed` would have counted a lie as noticed when it wasn't. `InvariantOptions` now takes `planted`, and `areaBeliefs`, `noConflictingRoutes`, `noRoutesLeftLocked`, `timetableRecovers`, `liesNoticed` and `withLimits` fold each journal with `plantedAreaModel` (0019).
- **The hunt goes on past a seed whose shrunk line fails without the bug too.** The first build stopped at the first seed that counted. `no-sequence-check`'s seed 22 broke `liesNoticed` with the bug and passed without it, but its shrunk line broke `liesNoticed` without the bug too: one of the unnoticed lies T8 still has to fix. The hunt reported the bug not found. It now hunts in rounds. With a bug planted, a round stops at the first seed that counts and shrinks it, and if that shrunk line breaks the same invariant without the bug, the hunt goes on from the next seed. `forgets-suspicion`'s hunt on `heavy` did this at seed 108 and found the bug at 165.
- **The narrowness check** (`excusedBy` in `scripts/hunt-args.ts`):
  - With a bug planted, each seed whose run marks a violation `expected` also runs without the bug, as does the shrunk line. A mark the bug's run makes that the run without it doesn't is excused, counted by invariant and limit. The summary lists the excused marks, and the hunt exits 1 if there are any.
  - The two runs part ways in time, so only what a bug could bring about counts: a mark on an invariant on the bug's row, with no limit (a liveness rule's own, as for a dispatcher's bug) or with one of `LIMITS_ON_THE_AREA`, `unseenUnheard` and `resetOverTrain`. Those are the limits whose conditions include what an area believed or did (`beyond.ts`). Every other limit is judged on the plant's record alone, whatever the area did.
  - The rule was narrowed twice by what the hunts flagged. `trusts-either-detector`'s seeds 6 and 12 were marked `timetableRecovers`: a train the bug had struck stood for good, and the strike was the violation it was found by. `forgets-suspicion`'s seed 810 was marked `lateBraking` on `noOverrun`: another train braked late in the bug's run and not in the other. `resets-without-agreement`'s seed 907 on `heavy` was marked `insideBraking`: its counter was reset over a train at 83.8 s, and at 471.5 s an obstruction fell on L_T9 inside u1's braking distance, where the bug's timing had put it.
  - `planted.test.ts` checks every found line the same way, milestone 4's included.
- **What the hunts found,** each with `npm run hunt -- --planted <bug> --seeds 1..1000 --memory 8` in contract mode, stopping at its first find. Summaries are in `docs/decisions/data/0022-planted/hunts/`, runs recorded beside them, and lines in `test/rehearsal/planted.ts`:

  | Bug | Mix | Seed | Invariant | Shrunk to |
  | --- | --- | --- | --- | --- |
  | `no-sequence-check` | `lies` | 506 | `liesNoticed`: T_T3's track circuit read clear over u2 | 3 |
  | `ignores-reports` | `lies` | 1 | `liesNoticed`: L_T5's track circuit read clear over u4 | 1 |
  | `trusts-either-detector` | `lies` | 6 | `noCollision`: u4 struck an obstruction on T_T16, which only the track circuit saw | 1 |
  | `forgets-suspicion` | `heavy` | 89 | `liesNoticed`: J_T1's track circuit read clear over b1 after the area restarted | 7 |
  | `no-correspondence` | `lies` | 3 | `liesNoticed`: T_P4 read detected reverse where it didn't lie | 1 |
  | `clears-before-detection` | `railway` | 2 | `noUnsafeAuthority`: u1's cab shows authority to L_S6 across L_P2, still moving | 0 |
  | `emergency-refusable` | `lies` | 19 | `noCollision`: b2 struck an obstruction on J_T13 | 1 |

  - **Each passes the narrowness check** on every seed its hunt ran, and on its shrunk line.
  - **`no-sequence-check`** was found at seed 91 at first, shrunk to 1 fault. T8's `found-standing` fix left that line clean with the bug, since b2's report now holds J_T13 by its reach, bug or no bug, so it was hunted again on that fix: seed 506, in 517 seeds, shrunk to 3 faults. The first try of that hunt found the bug excused at seeds 137 and 165, past the 91 seeds T7 ran: `unseenUnheard` marked a lie over an obstruction the area had already seen occupied, which 80ea3c5 narrowed.
  - **`forgets-suspicion`** was found at seed 165 at first, shrunk to 2 faults. T8's `unknown-unheeded` fix left that line clean with the bug, since u2's report suspected L_T11 again after the restart, so it was hunted again at dfdfd8b: seed 89, in 98 seeds, shrunk to 6 faults. A second shrink with 3,000 runs found none fewer: two are early, and time the rush so b1 stands under the lie as its area restarts. `planted.test.ts` allowed 5 at most, and then 6. T8's `waking-report` fix left that line clean with the bug too, so it was hunted again on that fix: seed 89 still, in 99 seeds, shrunk to 7 faults, a kill of node-1 at 487.6 s now among them. A second shrink of 620 runs found none fewer, and `planted.test.ts` allows 7. `stop-before-write`'s and `old-reading`'s fixes moved it again, each hunted on the fix: seed 89 still, in 97 and 99 seeds, 7 faults each time.
  - **`clears-before-detection` and milestone 4's `clears-on-occupied`** moved with T8's `approaching-unstopped` fix, which gives a train coming in from a neighbour every step of its authority ahead of it, so a stop now catches what the bugs did on their old lines. Hunted again on that fix, `clears-before-detection` was found at seed 2 of `railway`, in 12 seeds, with no faults, and `clears-on-occupied` at seed 34, in 47 seeds, shrunk to 2 radio cuts. Nothing either broke was excused. But with the bug, seed 34's run stood still from 178.4 s, before b1's cab showed its unsafe authority, as milestone 4 had found, and the site stops a run at its first violation, so e2e failed from 7030edf. Hunted on from seed 35 with T8's `unwritten-stop` fix, it was found at seed 178, shrunk to one radio cut, breaking nothing before `noUnsafeAuthority`. It wasn't found in 1,000 seeds of `lies`. It needs a train standing under a lie, in an area that restarts while the lie lasts: a train that's running leaves the lying section within seconds. `heavy`, with three faults at once, found it.
  - **`clears-before-detection` is caught by `noUnsafeAuthority` too,** which the spec's candidates left out. The bug clears a signal over points still moving, which a cab authority across them breaks with no fault at all: with the bug, `noUnsafeAuthority` broke 366 of the first 378 seeds of `railway`. Its row now lists `noPointsUnderTrain`, `noRunThrough`, then `noUnsafeAuthority`, and its line is seed 1, shrunk to no faults. It also gives `noPointsUnderTrain` its first planted bug, which milestone 4's open question 11 asked for: hunted on `lies` and `railway` with the first two alone, it was found at seeds 131 and 368, a train onto points still moving under it. Those lines shrank to 10 and 11 faults, past the 5 a planted line keeps, even with 3,000 runs to shrink seed 131 in. Both summaries are in `hunts/`. `noRunThrough` still has no planted bug found.
- **`resets-without-agreement` is tolerated:** not found in 1,000 seeds of `lies` or `heavy` in contract mode, or of `lies` in chaos mode. A counter reset over a train still has the track circuit beside it reading the train, so the section reads occupied, and once the train counts out past zero the counter is disturbed again. Only a track circuit lying at the same moment could hide the train: `resetOverTrain`, two failures. `test/rehearsal/tolerated.test.ts` disturbs every counted section's counter in turn through the rush, three times over, and sees counters reset with trains on them and nothing broken.
- **Milestone 4's tolerated four were hunted again** with the narrowness check, 1,000 seeds each on the mixes they were hunted on (`trusts-old-occupancy` on `all` and `nodes`), and stay tolerated, with nothing excused. Milestone 4's found lines replay as before, on `heavy`, which the test now replays on, as the hunt's `--replay` does, since `railway` declares none of the lies.
- **The runs are recorded in `docs/decisions/data/0022-planted/`,** with their index, for T9's "Wrong-side failures". The site serves only milestone 4's folder until then. `test/worker/recorded.test.ts` checks each run against its row, and finds its violation with the rules its area kept: the worker reads journals with the sound rules, which T9 has to change for the three bugs in the area's fold (open question 12).
- **The site still can't plant a bug:** `planted.test.ts`'s checks are unchanged and pass. The worker and the site name none, and the app's entry exports none of the bug lists.

### T8. The hunt

- Rounds across every mix and both modes to the size T2 set, each failure shrunk, recorded, fixed and kept in `test/rehearsal/found.ts`
- Raise with Troupe whatever the hunt finds that's Troupe's
- Decision record 0026, with the table of bugs, the counts of lies noticed and beyond by kind and limit, and the raw data in `docs/decisions/data/`

**Done when:**

- [x] The last round passes on every mix and mode with no violation that isn't `expected`, and every tenth thousand seed checked for determinism.
- [x] Every bug found is in 0026, with its seed, what went wrong, its fix and its recorded run.
- [x] 0026 gives, for each lie, how many it drew, how many hid something, how many were noticed and how many were beyond, by limit.

**As built:**

- **Twenty-three bugs,** twenty-one in the interlocking and two in the train's computer, each fixed in its own commit, `T8: fix <bug>`, with a test that fails on the code before it, and kept in `test/rehearsal/found.ts` with its run recorded in `docs/decisions/data/0026-runs/`. 0026 has the table. None was two trains meeting: each was a train the area lost under a lie, a stop it didn't give or the train didn't hear, or a standstill.
- **Rounds of 1,000 seeds of every mix and mode,** five of them, a side round on tight timings three times, and the last round twice, 5,000 seeds a mix and mode, every thousandth seed run twice. The first last round, at baf12b6, failed 51 runs: eight bugs, the judge's mistakes, and seed 2886. The second, at cd36918, failed only 2886. Raw summaries are in `docs/decisions/data/0026-t8/`.
- **The last round is 5,000 seeds, not 10,000.** In the pool the memory budget allows, a run takes 3.76 s of a worker's time, so 120,000 runs would take about 15.7 hours. 60,000 took 7.8.
- **The judge was corrected where a run showed it wrong,** each correction its own commit with a test of the case and its near miss beside it (3701e4b, 88ca1e3, 2365581, 54b90d1, fd6c366), and 0019 and 0022 updated with it. The planted bugs were hunted again on the fixed code, 1,000 seeds each, and the narrowness check excused nothing: seven were found again and `resets-without-agreement` stays tolerated.
- **Seed 2886 of `heavy` in contract mode failed Troupe's `oneLiveInstance`** on Troupe 1.8.0, an overlap of 6 ms past the lease's margin that Troupe excused only in a run that checks client reads. Signal Box has none, so this was open question 13, raised with Troupe. Troupe 1.9.0 (its 0059) excuses it in a run with no client operations whose journal has no gaps, which `acknowledgedWritesKept`, now among the railway's invariants, checks (0019). On 1.9.0, `heavy` in contract mode ran again over seeds 1 to 5,000 with nothing failing. The other mixes and modes weren't run again: the only new check is the journal's gaps, and seeds draw the same plans. CI's short hunt runs every one of them on seeds 1 to 100. The hunt counts the overlap as `oneLiveInstance: pastTheMargin`.
- **CI's short hunt knows no failures.** `--known` is gone from it, and its check job has 30 minutes, not 20 (44ca008): every found bug replayed with every invariant took it past 20.
- **A signaller is needed after all.** At least a quarter of the seeds of `heavy` and `lies` end with something only a signaller can clear (open questions 3, 4 and 11). Each is safe and named by `timetableRecovers`. A signaller's workload, milestone 4's open question 3, comes back for a later milestone.

### T9. The panel, the site and the write-up

- `src/worker/`: suspicion, axle counters, correspondence and obstructions in the view, and the lies as commands
- `site/src/panel/`: drawing them, the log's lines, and the faults to make them
- `/hunt/`'s "Wrong-side failures", the how-it-works section, the README, and `lie_made`
- Deploy
- Records 0022 to 0026 move to Accepted with their evidence

**Done when:**

- [x] On `signalbox.kylewillett.com`, the demo at the end works as written: a lie on the single line is caught and held at danger, and the same lie on the junction, the train unheard and its node killed, isn't, and the panel draws both.
- [x] Every entry on `/hunt/`'s new section plays its recorded run on the panel and stops where it should.
- [x] The how-it-works section cites a source for every fact about a real railway.
- [x] The README's commands work as written, the `lies` mix among them.

**As built:**

- **The panel** (050e4c6) draws a suspect section broken violet, a hidden lie with a pink glow, a train it can't see faint, an axle counter's bars, an obstruction as a red cross and an emergency stop as a red `!`, with a log line for each, and a section's or points' menu makes each lie. `e2e/lies.spec.ts` plays the demo: a lie on the single line caught and held at danger, and the same lie on the junction, the train unheard and its node killed, missed, as `unseenUnheard`. Making a lie sends `lie_made`.
- **A recorded run is read with the rules its areas kept,** its bug's (open question 12, 8fc42ea), **and judged on the timings its line was found on** (0613857): `stood-still`, found on tight timings, played to its end with no violation until then (0020).
- **`/hunt/`'s "Wrong-side failures"** has 48 runs: the baseline's four lies before and after their fix, the 23 bugs grouped by what they broke, the seven planted bugs found, and a run for each of milestone 5's ten limits, from a 5,000-seed hunt of `heavy` at 8fc42ea that failed none (0022). `bothDetectors` was made by hand, and says so. `axleCounterClear` and `detectionBypassed` have no run before the fix, and the page says why. `e2e/hunt.spec.ts` plays all 80 of the page's runs, milestone 4's among them.
- **How it works gains "When the railway lies",** from Clapham in 1988 to each cross-check and each limit. Every fact about a real railway was checked against the source it cites: the Hidden report, the 2006 safety regulations, RAIB reports 27/2006 and 19/2018 and safety digest 06/2026, RSSB, the Rule Book's TS11 and the ERA's ETCS glossary and driver's handbook. Three were corrected on the way: Clapham's injured are nearly 500, not 500 seriously, Hidden set no limit on hours itself, and an ETCS train that loses its radio reacts as its network decides, not always by braking. That axle counters don't depend on the wheels touching the rail isn't said: no source found states it. `test/site/how-it-works.test.ts` checks that every paragraph cites something, and the real railway's sources are primary.
- **Deployed and checked live** (2026-12-20): `npm run test:e2e:live` passed, 116 tests, the demo and every `/hunt/` run among them. The README's commands ran as written: the examples, the replay line, the schema, both servers, and 1,000 seeds of `all` and of `lies` in contract mode, neither failing a seed. In `lies`, every lie that hid something was noticed, but three beyond `unseenUnheard`.
- **The replay budget is measured alone,** after every other test, as the frame budget is: on CI, beside the hunt page's replays, it measured 10.4 s twice, where alone it takes 2 to 3 s.

## Definition of done

- [x] T1 to T9 are complete.
- [x] `npm run lint`, `typecheck`, `test`, `coverage`, `build` and `test:e2e` all pass, locally and in CI, with the short hunt.
- [x] Line coverage is at least 90% for `src/`.
- [x] `src/` builds with no Node or DOM types, imports no Node built-ins, and reads no time or chance except through what it's handed.
- [x] `plant/` and the control system's folders never import each other, or `src/rehearsal/`.
- [x] The hunt has run its full size on the fixed code, with no violation that isn't `expected`, and every planted bug found or tolerated.
- [x] Records 0022 to 0026 are written and Accepted.

## Decision records

| Record | Proved by |
| --- | --- |
| 0022. Signal Box defends against any one lie it has evidence against, and names each limit beyond the interlocking, marked `expected` by narrow rules | T3 and T7 |
| 0023. A section is believed clear only when its clearing is explained; suspicion is journaled, and survives a restart | T4 |
| 0024. Axle counters sit beside track circuits on chosen sections; either reading occupied counts, and a reset needs the other to agree | T1 and T4 |
| 0025. An occupation the area didn't expect inside a train's authority stops the train, and an emergency stop can't be refused | T6 |
| 0026. The hunt for lies: what it found, and how many lies were noticed and how many were beyond | T8 |

Updates: 0009 (`started` keeps suspicion), 0010 (unknown and suspect both count as occupied; a failed track circuit is no longer the only thing the interlocking can't tell from a train), 0011 (the emergency stop beside the shortening; the authority bounds where an unseen train can be), 0019 (one place for `expected`, and `liesNoticed` reading both the plant and the journals).

## Open questions

1. **A train's extent from its report.** A report gives the head and the length, and the tail lies behind along the track the train ran over. The area knows that track only as its authority's steps and the points as detected, and a points lie could make it wrong. T4 decides whether a report can explain a section the train's steps don't cover, and if it can't, says what that costs. **Settled in T4:** a report puts the tail along the track behind the head, as the points lie, not along the steps, since a section released behind a train drops out of its authority while the tail may still be in it. Where the way back crosses points that aren't detected, the walk stops, and nothing past them is explained or suspected by the report. A report also clears nothing a late report could be wrong about: nothing the train's extent touched over any joint, and nothing ahead of it on its authority (0023). What that costs is counted under question 3.
2. **Chaos mode and the sequence.** Chaos mode reorders frames within a connection (milestone 4's open question 4), so a field report of the section ahead going occupied could arrive after the one of the section behind going clear. That would make a train look as if it vanished: a false suspicion, safe but costly. It can't make an unexplained clearing look explained, since that needs an occupation that really happened. If the hunt finds false suspicion common in chaos mode, the fix is a sequence number on field reports, which 0010 would record. **Measured in T4:** a neighbour counts as where a train came from only if it read occupied before the report and after it, so a reordered pair of reports doesn't look like a vanishing, and chaos mode fails none of milestone 4's mixes in seeds 1 to 100. No sequence number yet.
3. **Suspicion only a signaller can clear.** A train that vanished and is never heard again, with no detector to say it's gone, leaves its sections suspect. Signal Box has no signaller in the hunt. T4 counts how often a suspicion outlasts the faults, and if it's often, either finds other proof or brings back milestone 4's open question 3, a signaller's workload. **Counted in T4:** in seeds 1 to 100 in contract mode, an area still suspected a section from before the faults ended, as the railway stood still, in 2 of `railway`'s (14 and 46, each a track circuit failed before the area first started, so found occupied with no train it knew) and 13 of `lies`'. `timetableRecovers` marks those `expected` and names the sections. Not often enough on milestone 4's mixes to bring a signaller back, but T8 should count it on `heavy` and `lies` over 1,000 seeds. **Counted in T8:** in the last round, a suspicion outlasted the faults in about one in five seeds of `heavy` and `lies`, and two to four in a hundred of milestone 4's mixes (0026). That's often, and no other proof can say a lost train is gone, so a signaller's workload comes back, for a later milestone.
4. **What the emergency stop costs.** Milestone 4's `trackCircuitFailed` is drawn often, and every one ahead of a train now stops it. That's what real railways do, but it may stretch `timetableRecovers`'s `withinMs` past what a run's quiet tail can see. If it does, T6 lengthens the tail before it loosens the bound. **Settled in T6:** it doesn't. On seeds 1 to 100 of `all`, no seed fails with `withinMs` at 420 s, and the longest standstill not marked `expected` is 402 s counted from the timetable's start. 5 seeds end with a train standing for good under a stop for the section it braked into, marked `expected` (0025): that's a signaller's move on sight, for T8 to count. **Counted in T8:** in the last round, a train stood for good under its stop in 388 and 389 of `heavy`'s 5,000 seeds and 267 and 268 of `lies`', and none of milestone 4's mixes (0026). Each is a signaller's to send on.
5. **Axle counters on a crossing.** J_X1's two sections share one track circuit. Counting heads at a diamond are possible but fiddly, and nothing on the demo network needs them. Refused for now.
6. **Lies that flicker.** A real loss of shunt is often intermittent: the track circuit reads clear for moments as a train runs over rusty rail. `trackCircuitClear` lies for seconds or minutes at a stretch. If the cross-checks pass that but a flicker of a tick or two would beat the sequence check, a `flickers` option on the kind is worth adding in T2.
7. **The emergency rate.** No timetable has one yet. Real trains' emergency braking is well above their service rate. T6 picks a figure for each kind of train, from a source the write-up cites, and checks the overlap still covers late braking at the service rate. **Settled in T6:** 1.2 m/s², about 12% g, for every timetabled train, the figure for new multiple units in RSSB's review of TPWS, cited in 0025. The overlap check is unchanged: a computer still brakes toward its end of authority at the service rate, and only an emergency stop uses the emergency rate, so late braking is judged against the overlap as before.
8. **Weights against milestone 4's mixes.** The lies are kept out of `all`, `nodes`, `network` and `railway` so those still rehearse what milestone 4 did. If T8's hunt finds the lies rarely meet node faults in `lies` and `heavy`, a mix of lies with every kind at milestone 4's rate is worth a round. **Settled in T8:** not needed. In the last round a lie hid something while a node was down, paused or cut off in 7,307 of 10,000 seeds of `heavy` and 3,399 of `lies` (0026).
9. **Lies this milestone leaves out.** A train's odometry that drifts through wheel slip, and radio messages corrupted in transit, are both wrong-side failures of the control system's own inputs. Real in-cab signalling corrects odometry from fixed beacons in the track, and wraps the radio in a safety layer of its own. Both are worth a sentence in the write-up, and neither is modelled.
10. **Suspicion at the fringe.** An area suspects only its own sections (0023). The overlap past a boundary signal lies in the neighbour's track, and the neighbour suspects it as its own, but it holds the overlap locked when asked without asking whether the overlap is suspect, and the asking area clears its signal into it. A section the neighbour suspects is occupied to the neighbour, so it can't set a route over it, but the train it suspects of being there could be met by one sent into the overlap. If T8's hunt finds one, the neighbour withholds the overlap lock while any section of the overlap is suspect. **Counted in T8:** a neighbour held an overlap locked over a section it suspected in 37 and 34 of seeds 1 to 300 of `heavy` and `lies`, and no seed of the hunt failed on it, so the neighbour still doesn't withhold the lock (0026).
11. **Points only a signaller can prove.** Points out of correspondence stay so until a route throws them the other way (0010). If the route waiting on them needs them where they're detected already, nothing throws them, and the railway can stand still for good, as it did on T5's hand-made plan of `pointsStuck` and `detectionStuck` on L_P3. `timetableRecovers` marks it `expected` and names the points. A signaller would swing them, over and back, to see them move. T8 counts how often it happens on `heavy` and `lies`, and if it's often, either the area swings points out of correspondence whose section is clear and held by no train's authority, or milestone 4's open question 3, a signaller's workload, comes back. **Counted in T8:** in the last round, points stayed out of correspondence for good in a quarter of the seeds of `heavy` and `lies`, and none of milestone 4's mixes (0026). No seed failed on it, and swinging points on the area's own initiative risks moving them under a train it lost, so they're left for the signaller of question 3.
12. **Drawing a planted bug's run as its area believed.** The worker reads an area's journal with the sound rules, in `replayOf` and `violationsOf`. Milestone 4's recorded planted bugs were outside the area's fold, so that drew what each area believed. Three of T7's are inside it: `forgets-suspicion`, `no-correspondence` and `trusts-either-detector`. Read with the sound rules, their runs would show suspicion the area had forgotten, points out of correspondence it never checked, and sections occupied that it believed clear, and the worker wouldn't find `forgets-suspicion`'s or `no-correspondence`'s violation. The invariants fold with the run's bug (0019), and `test/worker/recorded.test.ts` finds each violation that way. Before T9 puts these runs on `/hunt/`, the worker has to fold a recorded run's journals with the bug the run names. That needs a narrower rule than milestone 4's "the worker and the site never name a planted bug": the worker may read a recorded run with its bug's rules, but still can't run one. **Settled in T9:** `rulesOf` in `src/worker/replay.ts` takes the bug a recorded run's file names, if it's one there is, and `replayOf` and `violationsOf` fold each area's journal with `plantedAreaModel` and judge with `railwayInvariants(plan, { planted })`. A live run and a pasted line pass none, and a name that isn't a bug's is read with the sound rules. Nothing the site runs has a bug in it: the bug changes only how a recording's journals are read back. `planted.test.ts` now lets `replay.ts` alone in the worker name a bug, and checks it runs no scenario; `recorded.test.ts` shows `forgets-suspicion`'s violation found with its rules and missed with the sound ones, and its view drawing J_T1 as the bugged junction believed; `replay-run.test.ts` plays the recording with its violation, and its line, pasted, with none. 0020 is updated.
13. **An overlap past the lease's margin, in an app with no clients.** Seed 2886 of `heavy` in contract mode fails Troupe's `oneLiveInstance` at cd36918, as it did at baf12b6: u2's computer ran on node-1 and node-2 for 6 ms at 472.3 s, as node-1 woke from a 5.1 s pause, after clock jumps of 1,328 ms and 1,697 ms on it within 4.6 s, more than the lease's 2,000 ms margin. Troupe marks such an overlap `expected` (its 0029 and 0043), but only in a run that also checks `acknowledgedWritesKept` and `noStaleReads`, and both pass, since then the journal held. `noStaleReads` judges clients' reads against their writes, and Signal Box has no clients, so naming it would check nothing. Raised with Troupe in T8: a run with no client operations needs another way to show the journal held, such as `acknowledgedWritesKept` alone. **Settled in Troupe 1.9.0:** its 0059 counts the journal as held, in a run with no client operation, when `acknowledgedWritesKept` is checked and passes. With no options it checks every journal stream for gaps, a real check of Signal Box's journals, and `railwayInvariants` lists it (0019). Seed 2886 now passes, its overlap `expected`.
