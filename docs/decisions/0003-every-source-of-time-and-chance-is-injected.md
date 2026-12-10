# 0003. Every source of time and chance is injected

- **Status:** Proposed
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

Milestone 4 runs thousands of seeded simulations through Troupe's Rehearsal, and any failure must replay exactly from one line. That only works if nothing reads the real clock or draws real randomness. Troupe made the same rule for its own milestone 5, and retrofitting it is far harder than starting with it.

## Decision

From milestone 1, the plant, the field and the interlocking read time only from the scheduler they're handed, or from `ctx.now()` and actor timers, which run on the same scheduler. They draw chance only from a seeded `() => number` they're handed. Nothing in `src/` calls `Date.now()`, `new Date()`, `performance.now()`, `setTimeout`, `setInterval`, `setImmediate`, `queueMicrotask` or `Math.random()`. A lint rule bans them.

The plant steps on a fixed tick from its scheduler, and each step is a function of the last state, the controls and the random stream.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Use real time now, inject it in milestone 4 | Every timer and every reading would need finding and rewriting, and tests in milestones 1 to 3 would be slow and flaky. |
| A variable timestep, from the time since the last frame | Smoother on a real clock, but the same seed would give different runs on different machines. |

## Evidence

Proposed. Milestone 1 proves it:

- **T0 (2026-12-09):** `eslint/fences.js` bans the time and chance globals above in `src/`, and `test/lint-fences.test.ts` sees each one fail.
- **T3 (2026-12-09):** points' throw times are drawn from the plant's random stream, and the same seed gives the same record, in `test/plant/points.test.ts`. The plant steps on a timer from the scheduler it's handed, and each step is a pure function in `src/plant/step.ts`.
- **T6 to T8:** every interlocking test runs on Troupe's testkit, on virtual time.

## Consequences

- Tests run on virtual time: a two-minute approach-locking timer passes instantly.
- The dev view and the demo scale time with a scheduler that wraps the real one.
- Milestone 4 wires the plant into Rehearsal's simulated clock without rewriting it.
