# 0020. A run is drawn from its history by the panel's own view function, so a replay line and a recorded run play on the panel

- **Status:** Accepted
- **Date:** 2026-12-15
- **Milestone:** 4

## Context

Rehearsal names a failing run by its replay line, and keeps everything that happened in it in its history. A line is short and exact, but reading one means reading a history: tens of thousands of entries of notes, events and database calls. The point of the milestone is that a visitor can watch what each safety rule is there to stop, so a line has to play on the panel. The panel draws a `PanelView`, built by one function from what the railway recorded, so that live and past views can't drift apart ([0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). A Rehearsal history records the same things in another form. And the site has to stay what it was: no Troupe, no Zod and no simulation in the page's bundle (milestone 3, T1), and no planted bug in its code.

## Decision

- **A replayed run is drawn by `buildView`, the live panel's own function.** `replayOf(history, plan)` in `src/worker/replay.ts` reads a history once into the parts milestone 3's live view builds from, and its `viewAt(t)` hands them to `buildView` for any moment of the run:
  - **The plant** from its notes (`plantRecords`), folded into a `PlantPicture` from a checkpoint kept every 64 records. **The trains** come from the `sample`s either side of the moment, placed between them (below).
  - **Each area and the dispatcher** from the history's `journal` entry. Each event is timed by the `db` append that stored it, folded with the area's own `onEvent` and drawn with `statusOf`, as the live view does.
  - **Which node holds each area and train** from each node's own `shardAcquired` and `shardReleased` events, and the `spawned` events that say which shard each entity is on, counted only from a node's current start. A `stop` drops every lease that node held. Database entries can't say this: Rehearsal records `shards.acquire` but not `renewAll`, and an acquire answers `ok` whether or not it got the lease.
  - **Railway time** is the run's time less the timetable's start, as the live panel counts it. A view is read only, at rate 0 and speed 0.
- **Samples are opt-in world notes.** With `samples: true`, the railway's world notes a `sample` of every train after the plant's tick on each whole second: where it is, its speed, its cab's display and which way it faces. They're for drawing only. No invariant reads them, and a history with samples, less its sample notes, is byte for byte the history without them. The hunt runs without them. A replay and a recording turn them on.
- **A train is placed between samples from what the plant recorded** (milestone 6, T7, `src/worker/between.ts`), so the panel and the scene both draw it moving, and draw an incident where it happened:
  - It's on the sections the record's `trainEntered` and `trainLeft` have it on by then, as far along them as its share of the way between the two samples. At a sampled second it's exactly the sample.
  - One stopped for good, by a collision, an obstruction, or points it ran through or was derailed by, stands from that tick where the next sample has it.
  - A run can end before its next sample. Past its last one, a train runs on at the speed it had, up to what stopped it, and the plant's record is drawn to the end of the run.
  - A run recorded before milestone 6 has no train's length in its samples, so it's the timetable's.
- **The worker says where the first violation happened** (T7, `src/worker/where.ts`), as a section and how far along it, for the scene to open on: its points, else its train's head, else its section or signal, else only its area.
- **Where a violation is drawn** comes from running Signal Box's invariants on the history again. They're pure, so this is cheap, and each violation returns the sections, points, signals, trains and areas it is about, beside the message it gives Rehearsal. The panel marks those objects and nothing else.
- **The worker replays, and the page plays.** A line, pasted into "Replay a line" or in the link's fragment (`#replay=<line>`, so it never reaches CloudFront's logs), goes to the worker. The worker loads `signal-box/replay`, and Rehearsal with it, as a chunk of its own the first time a run is replayed. It stands the live run still, replays the line with Rehearsal's `replay` on the railway scenario with samples on, and posts progress every 10 s of the run's time. Once the run has ended, it posts what the page needs to play it: the span, the plan's fault marks and the violations. The page then plays the run, asking the worker for `viewAt` once a frame. It stops at the first violation, drawn where it happened, with the invariant's message in the log. A scrub goes on past it, to the end. Anything else the page asks of the railway, such as a speed, a command or back to live, leaves the replay, and the live run goes on from where it stood.
- **Recorded runs are trimmed histories.** `npm run hunt -- --replay '<line>' --record <file>` replays a line with samples on and writes its history less the `delivered` and `processed` events, which nothing drawn reads. Each run goes to `docs/decisions/data/0021-runs-<date>/` with its line, the commit it ran on, the bug it was found with and whether it reproduced, plus an index. The site's build serves the newest folder at `runs/` and fails on a run that is missing or malformed. A link plays one as `#recorded=<name>`. The planted bugs stay in `src/`, where the site never sets them: the site plays what they did, never the code that did it, as Troupe's Rehearsal page does (Troupe's 0044).
- **A recorded run is read with the rules its areas kept** (milestone 5, T9). A bug planted in the area's fold, such as `forgets-suspicion`, changes what its journal means: read with the sound rules, it shows what a sound area would have believed, and its violation goes. So a recorded run whose file names a bug there is has each area's journal folded with that bug's rules, and its violations found with them, by `rulesOf` in `src/worker/replay.ts`. That is the one place the worker names a bug. It runs nothing with one: a live run and a pasted line are read with the sound rules, and the site still never sets a bug in any code it runs.
- **A run is judged on the timings its line was found on** (milestone 5, T9), as it's run on them: a run found on tight timings, such as `stood-still`, is held to a lie being noticed within their 9 s, not the site's 3 s, as the hunt held it.
- **A recorded run shows what failed then.** Its own violation, the one it was recorded for, is a violation on the panel even where the site's invariants have since come to expect it, and the log says so. Its span runs on to its last violation, past its last sample if need be (T9).
- **A line from another commit** plays, with a notice that it may not reproduce. If the line's violation doesn't happen, the log says so at the end of the run. A shrunk line ends soon after its violation.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Replay the line on the live run, and draw it as milestone 3 draws a live run | The live run isn't Rehearsal's scenario. It has none of Rehearsal's faults (partitions, lost messages, disk and clock faults) and doesn't draw from the same random streams, so a line wouldn't reproduce on it. |
| A view function of its own for histories | Live, past and replayed views would drift apart, and a test that compares them would be comparing two programs. One function makes that test mean something ([0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). |
| Record views, frame by frame, instead of histories | Larger, and fixed to the `PanelView` of the commit that recorded them. A history still carries the run's faults and violations, which the timeline needs. |
| Holders from the history's `shards.acquire` entries | An acquire answers `ok` even when the lease was taken, and renewals aren't recorded, so the entries can't say who held a lease. The nodes' own events can (below). |
| Samples always on | Every hunt run's history would grow, and so would the cost of the determinism digest. Opt-in keeps the hunt's histories as T5 measured them, and the test above shows samples change nothing else. |
| Play views as they come, while the replay runs | Only needed if a replay takes long. A whole twenty-minute run replays in 2.3 s in Chromium, a quarter of the budget the spec set (below). Waiting for the end lets the timeline span the whole run from the start. |
| Every tick's trains, not every second's | Ten times the notes, and every recorded run made again. Placed from the plant's record, a train is within a metre of where the plant had it at every tick (T7). |

## Evidence

- **One function for all three views.** `test/worker/replay-view.test.ts` runs the railway scenario with an observer in the world, which reads the plant and the nodes' shard events as they happen, and builds a view from those live objects at every sampled second. Each equals the replay's view then. It runs two plans to 480 s each: one with no faults, and one that kills every node in turn. The checks rule out an empty comparison: most samples have every area held, routes set and trains with nodes, and every killed node is seen dead.
- **Samples change nothing else.** In `test/rehearsal/samples.test.ts`, seed 3 of the `all` mix, to 300 s, with and without samples, gives the same history less its sample notes. There is a sample at every whole second.
- **A trimmed history draws the same.** In `test/worker/recorded.test.ts`, the first two found bugs' runs, trimmed, draw the same view at every second as the whole history, and find the same violations. Each recorded file is a found bug, is in the index, and replays from its line to its violation.
- **On the panel.** `e2e/replay.spec.ts` covers four cases in Chromium:
  - a line from a link plays to its end, with a mark as each of its plan's three faults begins and ends;
  - `no-conflict-check`'s recorded run stops at its first violation, with area single and signals L_S1 and L_S8 drawn as broken and the message in the log, and a scrub goes on to the end;
  - a pasted line plays, and back to the live railway resumes the live run, whose own past draws again;
  - a line that isn't one says so.
- **The bundle.** `e2e/bundle.spec.ts` checks that the page's main chunk still holds no Troupe, no Zod and no simulation. It also checks that Rehearsal is in the worker's lazy `replay` chunk only, and not in the worker's entry chunk.
- **What a replay costs.**
  - **Setup:** Apple M5 Pro, Node 26.12.1, Playwright 1.65.1 with its Chromium, at T7's changes on 24dec80. Run with `npm run site:build && npx playwright test e2e/replay.spec.ts -g "twenty-minute"`.
  - **Results:** seed 7 in contract mode, with a kill, a partition and a radio cut, to the end of the rush.

    | Where | Run | Wall time to the panel (ms) |
    | --- | --- | --- |
    | Chromium, the built site's worker | 20 min, samples on | 2,320, 2,321, 2,321 |
    | Node, `replay` on the scenario | 20 min, samples on | about 2,400 |

    The e2e test fails over 10 s.
  - **Recorded runs** (`docs/decisions/data/0021-runs-2026-12-15/`), each the shrunk line of a planted bug from T6:

    | Run | Invariant | Entries | Size (KB) | Gzipped (KB) |
    | --- | --- | --- | --- | --- |
    | `no-conflict-check` | `noConflictingRoutes` | 969 | 289 | 20 |
    | `clears-on-occupied` | `noUnsafeAuthority` | 2,652 | 864 | 39 |
    | `no-single-line-claim` | `timetableRecovers` | 5,334 | 1,247 | 79 |
    | `keeps-leftover-routes` | `noRoutesLeftLocked` | 7,626 | 1,677 | 111 |

    A whole twenty-minute history is about 93 MB, 92 MB of it `delivered` events.

- **Every recorded run (T9, 2026-12-17).** `e2e/hunt.spec.ts` follows each of the 32 "Watch it" links on `/hunt/`, 28 found bugs and 4 planted ones, plays each run at 256× and checks that it stops at its violation with what it's about drawn as broken, locally and against the deployed site. Doing so found two gaps, now closed:
  - **A violation after the last sample.** A shrunk run ends soon after its violation, and in six of the 32, the violation fell after the run's last sample, a second apart. The span ended at that sample, so the panel stopped short and drew nothing broken. The span now runs on to the last violation (`test/worker/replay-run.test.ts`). It was drawn as the last sample had it until milestone 6's T7, which draws the trains where they were by then.
  - **A recorded violation the invariants now expect.** Three runs were recorded before T8 taught `timetableRecovers` and `noRoutesLeftLocked` that a train that overran waits for a signaller, and each has such a train, so today's invariants mark their violations expected, and the panel had nothing to stop at. A recorded run's own violation now stays a violation, keeping the invariants' why, and the log says the site's invariants now expect it. A line run on today's code is judged by today's invariants alone.
- **Between samples (milestone 6, T7, 2026-12-22).** `test/worker/between.test.ts` drives trains by hand on the real plant into a head-on collision, a rear-end one, points moved under one and points run through, and keeps every train at every tick. At each, the replay has every train on the sections the plant had it on, within a metre along them, and stopped from the tick it was stopped.

## Consequences

- A line or a recorded run plays on the same panel a visitor already knows. A change to the view, an area's events or its fold changes the replay with it, since there's one function and one fold.
- **Holders are pieced together from the nodes' own events.** A node cut off by a partition draws as holding its shards until it says its lease ran out, by its own clock. By then the store may have given the lease to another node, whose acquire then draws over it. The panel is honest about what each node believed, and may lag the store by up to a lease. The ask of Troupe is in the spec's open question 12: record `shards.renewAll` in the history, and export `shardOf` or `entityOf`, so a history alone says who held what.
- A recorded run is a history, not a line. It plays as it was recorded, whatever the code does now. `recorded.test.ts` replays each one's line at the current commit and checks that it still reaches its violation, so a recording that has drifted from the code fails a test and gets recorded again.
- A recording reads the plant's notes and the journals' events as they were written. A change to their shape needs the recordings made again, and `RECORDED_FORMAT` changed when that happens.
- Replaying stands the live run still in the same worker. A visitor who goes back to the live railway finds it where they left it.
