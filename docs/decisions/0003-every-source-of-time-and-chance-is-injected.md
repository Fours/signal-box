# 0003. Every source of time and chance is injected

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

Milestone 4 runs thousands of seeded simulations through Troupe's Rehearsal, and any failure must replay exactly from one line. That only works if nothing reads the real clock or draws real randomness. Troupe made the same rule for its own milestone 5, and retrofitting it is far harder than starting with it.

## Decision

From milestone 1, the plant, the field and the interlocking read time only from the scheduler they're handed, or from `ctx.now()` and actor timers, which run on the same scheduler. They draw chance only from a seeded `() => number` they're handed. Nothing in `src/` calls `Date.now()`, `new Date()`, `performance.now()`, `setTimeout`, `setInterval`, `setImmediate`, `queueMicrotask` or `Math.random()`. A lint rule bans them.

The plant steps on a fixed tick from its scheduler, and each step is a function of the last state, the controls and the random stream.

**Every process's scheduler reads one epoch** (milestone 7, T2). Troupe's scheduler says only differences between readings matter, and its real one counts from when the process started. Signal Box compares readings taken by different members, so on a real cluster every process runs on `clusterScheduler` in `cluster/clock.ts`: `performance.timeOrigin + performance.now()`, the wall clock as the process started and monotonic from then on. It's handed to the actor system, the plant and the journal alike. Each process checks its clock against the database's as it starts and every minute, and exits, saying why, if it's more than 250 ms out ([0025](0025-the-emergency-stop.md) says why 250).

**The readings that cross from one member to another,** from every message in `src/field/`, `src/interlocking/protocol.ts`, `src/train/` and `src/dispatcher/protocol.ts`, and what each journal keeps:

| Reading | Taken on | Compared with | If the clocks disagree |
| --- | --- | --- | --- |
| `odometry.at` | The plant's clock | The computer's clock, and the earlier of the two is the report's `sentAt` | The report's age is out |
| `RadioUplink.sentAt` | The plant's clock or the computer's, whichever read earlier | The area's clock, for how old the report is | The area's clock ahead: the report looks old, and an obstruction ahead of the train may be taken for the train, which is the wrong side. Behind: an old report looks new, and a train may be stopped for itself |
| `RadioUplink.seq` | The computer's clock, kept rising within one run of it | The last run's, on another node, by the dispatcher, which takes a train's report with the highest from any area; and by the computer, in matching an answer to its report | A computer moved to a node whose clock is behind may reuse a number, or have its older report taken as the latest |
| The timetable's `startsAt` | The plant's clock | The dispatcher's clock | The timetable runs early, or late |
| `called.at`, in the dispatcher's journal | The clock of the node the dispatcher was on | The clock of the node it's on now, for how long a train has stood | A train is let go early, or late |

These look as if they cross, and don't:

- `drive.basedOn` is the plant's own `odometry.at`, back again.
- `ttlMs` is a duration. The train counts it from when it sent the report on its own clock, and the area from when it answered on its own, so no two clocks are compared ([0011](0011-movement-authority-is-a-lease.md)).
- `inReplyTo` is the report's `seq`, returned to the computer that sent it.
- Shard leases are timed by the database's clock, and each holder's margin by its own (Troupe's 0029).
- An area's journal holds no reading at all: what it times, it times again from each start.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Use real time now, inject it in milestone 4 | Every timer and every reading would need finding and rewriting, and tests in milestones 1 to 3 would be slow and flaky. |
| A variable timestep, from the time since the last frame | Smoother on a real clock, but the same seed would give different runs on different machines. |

## Evidence

Accepted. Milestone 1 proved it: nothing in `src/` reads the clock or draws chance on its own, lint fails if it does, and every test and the example run on virtual time.

- **T0 (2026-12-09):** `eslint/fences.js` bans the time and chance globals above in `src/`, and `test/lint-fences.test.ts` sees each one fail.
- **T3 (2026-12-09):** points' throw times are drawn from the plant's random stream, and the same seed gives the same record, in `test/plant/points.test.ts`. The plant steps on a timer from the scheduler it's handed, and each step is a pure function in `src/plant/step.ts`.
- **Milestone 7, T2 (2026-12-23):** `test/sim/clocks.test.ts` gives each member of the in-process network a clock of its own. With each counting from its own start, as processes' do by default, a computer 45 s behind its area has u1 run into something it's stopped for on one clock, and an area 45 s behind stops u1 for itself on delayed reports. In `test/cluster/clock.test.ts`, two real processes started 5 s apart read clocks within 50 ms of each other, and one whose clock is 2 s from the database's, either way, exits 1 and says so. The database there is a stand-in: T3 tests it on Postgres.
- **T6 to T8:** every interlocking test runs on Troupe's testkit, on virtual time.
- **T9 (2026-12-10):** `scaledScheduler(base, speed)` in `src/sim/` runs time faster than the scheduler it wraps, reading time only from it, and the dev view runs the sim on it over the real clock at 1× to 20×. Its tests run it over a `ManualScheduler`, as does the dev view's smoke test. `npm run example` runs the outcome on virtual time from one seed, so it narrates the same run every time.

## Consequences

- Tests run on virtual time: a two-minute approach-locking timer passes instantly.
- The dev view and the demo scale time with a scheduler that wraps the real one.
- A process that reads any other clock is a wrong-side fault, which is why each one checks. The process's clock doesn't follow the wall clock once started, so if the wall clock is stepped, the process exits, and starts again on the new one.
- Milestone 4 wires the plant into Rehearsal's simulated clock without rewriting it.
