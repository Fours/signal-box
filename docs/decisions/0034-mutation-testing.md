# 0034. Mutation testing asks whether the tests notice a broken rule, and whether the invariants would have without them

- **Status:** Accepted
- **Date:** 2026-12-24
- **Milestone:** 7

## Context

The hunt's last round passed 100,000 runs ([0026](0026-the-hunt-for-wrong-side-failures.md)), which is worth as much as the invariants that judged them. Milestone 5 planted bugs to test those by hand ([0022](0022-any-one-lie-and-what-is-beyond.md)), but only for the rules their author thought of. Mutation testing breaks the code one small way at a time, a thousand ways nobody chose, and asks whether anything notices.

There are two things that could notice. The unit tests know the rules. The invariants know only what must never happen on the railway.

## Decision

**Three targets, run on demand.** Stryker is set up as Troupe's 0047 has it, with its Vitest runner and TypeScript checker.

| Target | What it breaks | What must notice | Command |
| --- | --- | --- | --- |
| `rules` | The interlocking's eight files of pure rules | `test/interlocking/` | `npm run mutate -- --target rules` |
| `invariants` | The eight files a run is judged by, in `src/rehearsal/` | The rehearsal tests on histories built by hand | `npm run mutate -- --target invariants` |
| `railway` | 300 of the broken rules a unit test noticed, drawn from a seed | Only the invariants, over 20 rehearsed runs | `npm run mutate:railway` |

- **A floor for each of the first two:** 95 and 88, their recorded scores rounded down. `npm run mutate` fails below it, and a floor only goes up.
- **Survivors are read wrong side first.** In `rules`, one that lets something happen a rule forbids. In `invariants`, one that passes a run it should fail, or marks more `expected`. Each gets a test, or is shown to be equivalent. The rest are counted by class.
- **`railway` is a script of its own,** `scripts/mutate-railway.ts`. Its runs are seeds 1 to 5 of `all` and of `lies`, in each mode, all of which the sound code passes. A mutant stops at its first violation.
- **Each of the 300 has one outcome.** *Caught*: an invariant failed a run. *Stopped*: a run threw, hung or ran out of memory, which anyone hunting would see but no invariant said. *Missed*: neither, and it's read and given a verdict: *safe* if the railway is only slower or more careful, *unreached* if the rule matters but no run brought it to do harm, or a *gap* if harm showed and nothing said so.
- **A missed run is judged again by the unbroken invariants,** since the broken rules fold the journals too, and could blind their own judge. None did.
- **A doubt excuses a railway standing still only if something began it.** That's the change to the judge this led to, below.

## Alternatives considered

| Option | Why not |
| --- | --- |
| `railway` as a third Stryker target | Stryker can't be told to try exactly the mutants a seed drew, and says only that one was killed, not which invariant did it |
| Count a crash or a hang as caught | It would credit the invariants with what they never said |
| Run it on every push | The two targets take 20 minutes on 18 cores, more than the rest of CI together. The Mutation workflow runs them by hand |
| Kill every survivor | Most of what's left does nothing, or only makes the railway more careful. A test for each would pin the code down, not the rule |
| Mutate `interlocking.ts` too, which decides when the rules run | Its mutants need the slower tests, and many would only change timing. It's still the first thing to add |

## Evidence

Accepted. The milestone's last round (T8) passed, on the code as T8's fixes left it, and both targets were run again on it, at the end of this section.

**Setup:** Apple M5 Pro (18 cores, 24 GiB), macOS (Darwin 25.4.0), Node 26.12.1, Stryker 10.2.0, Vitest 4.1.12, on commit `e1992fa` with T7's own changes. The first runs of the two targets were recorded before any test was added. Every run is from 2026-12-24, and the last of each is a full one, since Stryker's incremental mode keeps an old verdict on code that runs as a module loads.

**Raw data,** in `data/`: `0034-rules-first`, `0034-rules-last`, `0034-invariants-first` and `0034-invariants-last`, each with its survivors; `0034-railway-first` and `0034-railway-last`, with every outcome; and `0034-railway-verdicts`, with why each missed mutant got its verdict. All end in `-2026-12-24.json`.

### Do the tests notice?

| `rules` | First | Last | Survivors | | `invariants` | First | Last | Survivors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `authority` | 75.77 | 98.75 | 156 → 8 | | `areas` | 79.05 | 94.71 | 49 → 12 |
| `correspondence` | 92.59 | 92.59 | 4 → 4 | | `beyond` | 66.36 | 85.34 | 490 → 213 |
| `emergency` | 83.62 | 94.82 | 38 → 12 | | `causes` | new | 92.97 | 13 |
| `fold` | 82.64 | 95.06 | 130 → 37 | | `journal` | 82.66 | 92.00 | 13 → 6 |
| `fringe` | 64.42 | 96.15 | 37 → 4 | | `lies` | 78.68 | 87.97 | 39 → 22 |
| `release` | 83.38 | 91.18 | 49 → 26 | | `liveness` | 68.43 | 89.80 | 178 → 58 |
| `suspicion` | 75.66 | 94.22 | 156 → 37 | | `notes` | 72.72 | 92.72 | 15 → 4 |
| `trains` | 83.33 | 92.85 | 28 → 12 | | `safety` | 82.46 | 91.94 | 37 → 17 |
| **All** | **79.28** | **95.15** | **598 → 140** | | **All** | **70.45** | **88.33** | **821 → 345** |

That's of 2,887 and 2,958 mutants that compiled. The last runs took 11.5 and 8 minutes.

**What's left was read, and none is known to be wrong-side.** By class:

| Class | `rules` | `invariants` | An example |
| --- | --- | --- | --- |
| No different | 65 | 98 | `trains.ts:367`: a new object where nothing changed |
| A default nothing reads | 35 | 42 | `release.ts:134`: what stands in for a section a route always has |
| A rule made stricter | 26 | 38 | `release.ts:252`: a section that came clear from unknown is never taken as left |
| The edge of an instant, `<` for `<=` | 5 | 128 | `beyond.ts:195`: a fault that began on the very millisecond |
| A planted bug's own code | 5 | | `release.ts:267`: part of `releases-at-head` |
| The order of a list | 2 | 14 | `suspicion.ts:796`: which train's report is asked first |
| A message's words | 2 | 25 | `safety.ts:96`: the "and" between two trains |

The reading was done by hand. "No different" is an argument from the code, such as a condition another line already guarantees, and not a proof.

### Would the hunt have noticed?

| | First judge | Last judge |
| --- | --- | --- |
| **Caught** | 58 | **89** |
| `timetableRecovers` | 48 | 63 |
| `noRoutesLeftLocked` | 4 | 21 |
| `noOverrun` | 2 | 2 |
| `noUnsafeAuthority` | 2 | 1 |
| `noRunThrough` | 1 | 1 |
| `liesNoticed` | 1 | 1 |
| **Stopped** | 8 | **8** |
| **Missed** | 234 | **203** |
| Safe | | 41 |
| Unreached | | 162 |
| Gaps left | | 0 |

A mutant counts for the first invariant that failed it, so one moved from one row to another as the judge changed. The draw is from 2,289, by seed 1. The last run took 35 minutes on 12 workers.

- **The invariants caught 30 in 100 broken rules, and 40 in 100 of those that changed anything.** In 75 of the 162 unreached, every run's journals and plant record were the same as without the bug. 20 runs seldom bring a rule for one rare fault into play, where the hunt gives it thousands.
- **A broken rule mostly stops the railway.** 84 of the 89 were caught by the two liveness invariants, and 5 by a safety invariant or `liesNoticed`. The rules overlap, so with one gone another usually still keeps the trains apart, and what shows is a train that never moves again.
- **Some rules were off altogether and nothing met the harm.** With `suspicion.ts:612` broken, no area suspects a vanished train at all. In 20 runs, 10 of them with lies, no two trains met for it.
- **The 20 runs aren't all different.** Seeds 1, 2 and 4 of `lies` came to the same in both modes.

### What it found

**Nothing in the interlocking's rules.** Every wrong-side survivor there was a rule that was right and untested, such as `authority.ts:149`, `release.ts:102` and `fringe.ts:69`.

**Three faults in the judge,** each fixed with a test that failed first:

1. **A doubt excused a standstill whatever began it.** `timetableRecovers` and `noRoutesLeftLocked` mark a railway that stands still `expected` when an area still doubts something from before the faults ended, since only a signaller could clear it. With rules broken so that areas doubted, or stopped trains, for nothing at all, the railway stood for good, and every time was marked `expected`. Now the record must show what could have begun the doubt ([0019](0019-safety-is-judged-on-the-plants-record.md)). `src/rehearsal/causes.ts` decides that. 30 more mutants were caught.
2. **Nor was any fault nearby enough.** With `suspicion.ts:619` broken, an area took every section for one a train had vanished from, at each report. Some fault was always near one of them, and 14 of the 20 runs were excused. A section a train vanished from must now have gone clear just then. That caught the last gap.
3. **Two trains meeting could be excused as `lateBraking`.** 0022 excuses one train striking an obstruction where its own overrun took it. The code didn't check that it was one train, so a collision of two there, with an obstruction lying there too, would have been marked `expected`. No run is known to have hit it: of 3,150, one used that excuse, for a single train.

Some of the tests had holes too. Some in `lies.test.ts` passed on a history that proved nothing, and nearly every one on `beyond.ts` used the layout's first section, so a rule that looked at the wrong one passed.

**The sound code still passes.** 3,150 runs over every mix, 400 of them on Little Railway, had no violation after the first two fixes, and the one run the third could touch still passes. So does every run the hunt has found a bug in (`test/rehearsal/found.ts`).

**The stricter judge then found bugs the old one had excused** (T8, 2026-12-25). The last round, run on T7's code, failed 13 of the network's 60,000 seeds. Ten were three real bugs, in the interlocking and the dispatcher, and three were causes `causes.ts` didn't know ([0026](0026-the-hunt-for-wrong-side-failures.md)). One bug needed a single failed track circuit to stop the railway for good. At milestone 5's last round, seeds 630 and 1303, which show it, and 1723, which shows another, had stood still in the same way, and each was marked `expected`, as a train that couldn't register until a signaller moved it.

### Again, on the code the last round passed

T8 fixed six bugs and changed what the judge excuses, so all three ran again (2026-12-25 and 26). The rules are as at 97b4144, and the judge as at 78cf50a, where the round passed.

| Target | T7 | T8 | Survivors | Lowest |
| --- | --- | --- | --- | --- |
| `rules` | 95.15 | 95.16 | 141 of 2,916 | `release`, 91.18 |
| `invariants` | 88.33 | 88.46 | 354 of 3,068 | `beyond`, 85.57 |

**`railway` caught 69 of 300, not 89,** on a new draw (`data/0034-railway-t8-last-2026-12-26.json`): 43 by `timetableRecovers`, 23 by `noRoutesLeftLocked` and 3 by `liesNoticed`. 3 stopped and 228 were missed, 110 of them with every journal and plant record the same. None blinded its judge.

- **The draw is harder, not the judge blinder.** T7 drew from the 2,289 mutants the tests noticed before it added any. This draws from 2,775, which adds those only T7's and T8's tests notice. Of the 97 mutants T7 caught or stopped, run again at 74b88b9, 88 were caught, 8 stopped and 1 was missed (`data/0034-railway-t8-t7s-draw-2026-12-25.json`). The one, `trains.ts:351`, had done its harm through `behind-the-next-train`, which was fixed by then.
- **T8's changes to the judge cost nothing here.** The same draw came out the same, mutant by mutant, before 78cf50a's wider limit and after it. The draw before those, at 74b88b9, is in `data/0034-railway-t8-2026-12-25.json`.
- **The 228 weren't read one by one,** as T7's 203 were.

## Consequences

- **What 100,000 passing runs are worth:** they say no fault drawn so far has beaten the rules as they stand. They'd find most bugs that stop the railway, and a bug in one of several overlapping rules only if some seed defeats the others as well. The unit tests are what hold each rule on its own.
- **A standstill with a real cause is still excused,** even where the sound rules would have got the railway moving. Three or more extra runs of the 20 were excused that way for 11 of the missed mutants. An invariant sees one run, and can't know what another version of the code would have done.
- **`expected` is where a judge goes blind,** and all three faults were there. A new excuse must name what on the record began it, and needs a near miss.
- **AGENTS.md says when to run it:** the target a change touches, before the commit, and `railway` when an invariant or a limit changes what it excuses, or before a milestone closes.
- A sample of 300 says little about any one file. `correspondence.ts` had 9 in it.
