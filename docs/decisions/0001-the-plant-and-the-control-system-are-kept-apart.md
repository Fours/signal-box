# 0001. The plant and the control system are kept apart, and meet only at the field

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

Signal Box's claim is that no two trains ever meet. That claim means nothing if it's checked against what the interlocking believes, since a bug in the interlocking would corrupt the evidence too. A real interlocking only knows the railway through track circuits and detection, and only changes it through points motors and lamps. Milestone 4 needs to break exactly that link: drop messages, fail sensors, kill the nodes that hold the interlocking while trains keep rolling.

## Decision

The plant is the railway itself: where each train really is, which way the points really lie, what each lamp shows. The control system (the interlocking, and from milestone 2 the trains' on-board computers and the dispatcher) knows only what the plant's sensors report, and changes it only through the plant's controls. The two meet only through the field's messages, in `src/field/`, which both sides import and neither owns. `src/interlocking/` and `src/plant/` never import each other, and a lint rule enforces it.

Safety is judged on the plant's own record of what happened, never on the control system's state. From milestone 4 that record is noted into each Rehearsal run's history, and the invariants in `src/rehearsal/` judge it there ([0019](0019-safety-is-judged-on-the-plants-record.md)). They read the plant and the control system side by side, as judges, not participants: nothing in the plant or the control system imports them.

## Alternatives considered

| Option | Why not |
| --- | --- |
| One model of the railway, shared by the interlocking and the simulation | Simpler, but a sensor can't lie and a message can't be lost, so milestones 4 and 5 would have nothing to attack. And an invariant checked against shared state can't catch the interlocking believing something false. |
| Keep them apart by convention only | Convention erodes: one helpful import of the plant's truth into the interlocking, for a test or a shortcut, and the separation is gone without anyone noticing. A lint rule makes it a failing check. |
| The interlocking calls the plant's controls directly, as functions | Works in one process, but milestone 2 puts areas on other nodes, and milestone 4 drops and delays what passes between them. Messages work in all three. |

## Evidence

Accepted. Milestone 1 proved it: lint keeps the two apart, the field is the only way between them, and every run is judged on the plant's record.

- **T0 (2026-12-09):** `eslint/fences.js` lets `src/interlocking/` and `src/plant/` import only `src/layout/` and `src/field/`. `test/lint-fences.test.ts` lints planted imports each way and sees them fail, and sees the allowed imports pass.
- **T5 (2026-12-10):** `fieldActor(plant)` in `src/plant/field-actor.ts` is the only way between them: it works the plant's controls on `throw` and `aspect`, and reports each area's indications to its subscriber. `test/plant/field-actor.test.ts` checks every message delivered in a run, to the field actor, its forwarders and the subscribers, is a JSON value once its refs are taken out.
- **T6 to T8:** every test that runs a train ends by checking the plant's record has no incident.
- **T9 (2026-12-10):** `npm run example` judges its run on the plant's record alone, and exits 1 on any incident. CI runs it with and without a restart mid-run. The dev view shows both views side by side: sections are coloured by the plant's truth where a train is, and by the area's locks elsewhere. `dev/` and `examples/` reach `src/` only through the app's entry, `signal-box`, which a fence in `eslint/fences.js` enforces.
- **Milestone 2, T6 (2026-12-11):** the train's on-board computer, in `src/train/`, is control: it imports only `src/layout/` and `src/field/`, learns where its train is from the cab's odometry, and moves it through the cab's controls. It reaches the areas only over the radio, which the plant carries, so `src/train/` and `src/interlocking/` don't import each other either. `test/lint-fences.test.ts` plants imports each way between `train/` and `plant/`, and between `train/` and `interlocking/`, and sees them fail.
- **Milestone 4, T3 (2026-12-14):** the safety invariants judge on the plant's notes alone, except `noConflictingRoutes`, which checks what the areas decided in their journals ([0019](0019-safety-is-judged-on-the-plants-record.md)). `noCollision` and `noPointsUnderTrain` work out their fact from where the trains are and from occupancy, so a bug in how the plant judges an incident can't hide one. `eslint/fences.js` lets only `src/worker/` import `src/rehearsal/`, so the plant and the control system can't. Every plant any test makes is judged by them when its test ends (`test/setup/every-plant.ts`).

- **Milestone 7, T3 (2026-12-23):** the plant is a process of its own on a real cluster, `cluster/plant.ts`, and the control system runs in others, `cluster/node.ts` ([0031](0031-the-railway-runs-as-processes.md)). They share no memory, so they can only meet through the field's messages, now over TCP. The facts of the run that a node can't ask the plant for are in a row in the database: the timetable, its time 0, and how long a cab holds. None is about where a train is or how anything lies. `cluster/judge.ts` judges a real run by the same invariants, on the record the plant's process wrote. A fence lets `cluster/` reach `src/` only as `signal-box`, and bars `pg` from `src/`.

## Consequences

- The interlocking can be wrong, and the tests will see it, since they read the truth.
- Every fact the interlocking acts on crossed the field, so milestone 4 can delay, drop or falsify any of them.
- There are two views of every object, the truth and the belief, and code must be clear which it's reading. Only tests, the plant's record and the dev view read the truth.
