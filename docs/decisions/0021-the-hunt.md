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
| `radio-storm` | `timetableRecovers` | 87, `all`, contract | 43 to 9 | A computer started again while its train stood inside the 20 m it stops short of a signal counted less than no room to the authority it was registered with, and refused it, though standing. The area answered with the same version, and the computer refused and reported again at once, up to 6,145 answers in ten seconds, for good. | A standing train takes up any authority, and a version already refused is refused again without a report. | |

**Costs.** With the storm fixed, a run of the `all` mix takes 5.2 s of a worker's time, down from T5's 10.4 s (`npm run hunt -- --seeds 1..300 --mix all`, Apple M5 Pro, Node 26.12.1, 14 workers).

## Consequences

- Every bug the hunt finds is watched failing on the site, from its recorded run, whatever the code does now.
- A fix that brings a bug back fails `found.test.ts`, with the line of the run that found it.
- Runs recorded before a fix are as big as their histories trimmed: the storm's is 1.6 MB.
