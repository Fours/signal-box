# 0005. Layouts are data, checked by a schema, with routes derived where possible

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

Signal Box needs several layouts, each built for a scenario, and milestone 2 joins them into one network. Each must be drawn by the dev view, the panel and, in part, the 3D view, and its routes and conflicts must be right, since every safety check rests on them. Hand-listing every route of every layout is where mistakes hide.

## Decision

A layout is a JSON file in `layouts/`: joints, sections, points, crossings, signals, areas and drawing coordinates. A Zod schema checks its shape, and a JSON Schema generated from it lets editors check it as it's written. Semantic checks go further: references resolve, points' legs meet, routes stay inside their entrance signal's area ([0013](0013-areas-meet-at-the-fringe.md)).

Routes, overlaps and approaches are derived from the track graph when a layout loads. Where derivation can't decide, such as an overlap through facing points, it stops with an error, and the layout lists that route by hand. Each layout's conflicting route pairs are listed by hand in a test fixture, and checked against the derived table both ways.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Layouts in TypeScript | Type-checked for free, but a layout becomes code that can do anything, and the panel and the 3D view can't load one without running it. |
| Every route listed by hand | The way real interlockings are specified, but long and easy to get wrong. Deriving them, and checking the conflicts by hand, puts the human check where it matters most. |
| Only derived conflicts, no hand-checked list | A bug in derivation would change the conflicts silently, and every invariant would agree with it. |

## Evidence

Accepted. Milestone 1's T1 proves the schema and checks, and T2 the derivation and the hand-checked conflict tables for all three built-in layouts.

- T1: `src/layout/` checks a layout's shape with Zod and its meaning with the checks in the milestone 1 spec, reporting every problem at once with the object it's about (`test/layout/checks.test.ts`, one case per rule). `layouts/layout.schema.json` is generated from the Zod schema, and a test checks the committed file matches. `layouts/double-junction.json` loads.
- T2: `src/layout/routes.ts` derives every route, overlap and approach of the double junction, the passing loop and the terminus from their track, and each matches a list written by hand from the drawings in `test/fixtures/routes/`. The conflict table matches the hand-checked pairs in `test/fixtures/conflicts/` both ways, and breaking either fixture fails the test (`test/layout/routes.test.ts`). An overlap through facing points stops derivation with an error naming the route, and listing the route by hand fixes it; a listed route that isn't a real path through the track is rejected. No built-in layout needed a route listed by hand.
- Milestone 2's T2: `layouts/network.json` joins the three built-in layouts into one railway of 47 sections in three areas, with optional `singleLines` listed by hand, since derivation can't tell a single line from a siding. Two of its routes, `L_S7-L_S1` and `L_S8-L_S2`, are listed by hand, since their overlaps run into the loop through facing points. Its routes, fringes and conflicts match lists written by hand, both ways (`test/layout/routes.test.ts`), and the format grew only by an optional field.
- Milestone 2's T8: **timetables are data too.** A timetable is a JSON file in `timetables/`, checked by a Zod schema in `src/timetable/`, with `timetables/timetable.schema.json` generated from it and checked against it by a test. It is then checked against its layout: routes are real and chain, starts and ends fit the track, calls are on the path, and each train runs one working at a time. Every problem is reported at once, naming the working or train it's about (`test/timetable/load.test.ts`, one case per check).

- Milestone 3's T2: **timetables may repeat.** `"repeatsEvery": 3600`, in seconds, runs the timetable again every hour, for ever. Cycle 1 is the file as written. Cycle `k` from 2 on runs each train as `<id>_<k>`, since a train that has left never comes back, and keys each working `<headcode>@<k>`, with every time in it `(k − 1) × repeatsEvery` later. Headcodes repeat, so the plant still shows `1T01`. A train whose first working stands at a signal appears there once its cycle has begun and its section is clear. Two new checks name the working or train they're about: every working starts before the next cycle does, and no train's id already ends in `_` and a number (`test/timetable/load.test.ts`). The check that a cycle leaves nothing behind was already there, since every train's last working must leave at an edge. `network-hour.json` repeats. It runs three cycles in one process, with every call kept and no incident, and a first cycle held ten minutes late doesn't stop the second (`test/dispatcher/repeat.test.ts`).
- The late cycle found a mistake in `network.json`: `SL1` stopped at `L_T15`, but down trains leave it over the junction's own track, `J_T5` to `J_T2`, which up trains run on too. An up train stood on `J_T4` waiting for its route while a down train stood at `J_S10` waiting for the same track. `SL1` now runs from `J_T2` to `L_T3`, which is the whole single line from the junction's points to the loop.
- Milestone 6's T3: **a layout may lay out its 3D track.** An optional `scene` block gives the scene's scale, and for each area its board, a seed for its scenery, where each joint sits on the board and the track's heading there, and any section's corners, so a train in the scene is drawn the length it is ([0028](0028-the-scene-is-a-board-per-area-laid-out-as-data.md)). It's checked after the layout's own checks, every problem at once, each naming the section or joint (`test/layout/scene.test.ts`, one case per check), and a layout with no scene block loads as before. `network.json` has one for each of its three areas, and the format grew only by an optional field again.
- Milestone 6's T8: **a timetable's trains may lap.** `layouts/little-railway.json` is two loops with no edge, so a train on it never leaves, which a repeating timetable needs. `"laps": true` on a working says its routes run round to where they start, and it runs them for ever: each lap's calls are made again, at no set time, and it never ends. It's refused with `forms`, in a timetable that repeats, over a single line, and where the last route doesn't lead to the first (`test/timetable/load.test.ts`). The dispatcher journals `callsRenewed` as a lap's last call is left, and needs nothing else to go round ([0014](0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). Its layout is one area of 12 sections, its routes and its one conflict, S1-S2 with S3-S4 over the diamond, matched against lists written by hand. A crossing now counts as joining its two sections when a layout is checked to be one railway, since a diamond is all that joins the two loops. Its two trains run six hours of railway time with no incident, calling at the station on every lap, and a dispatcher started again in the middle of a lap carries on with it (`test/dispatcher/laps.test.ts`).

## Consequences

- A new layout is a JSON file and a conflict fixture, with no code.
- Derivation has to handle every built-in layout's shape, and hand-listed routes cover the rest.
- The format grows only by adding fields, so milestone 2's joined network and milestone 6's 3D view can extend it.
- A layout with a scene block can't change a section's length without relaying its board, since the scene's checks hold the two together.
- A new timetable is a JSON file too. It names its layout, and loading it against another throws.
- A repeating timetable never empties the railway. Anything that waits for the timetable to end, such as milestone 2's outcome and its example, runs it once with `onceThrough`.
- A timetable whose trains lap never ends either, and has no cycles: what waits for progress on one counts its laps, as `timetableRecovers` does.
- A single line is listed by hand, so one listed too short is a layout bug that no check catches. It shows up only as a deadlock, which milestone 4's liveness invariants are for.
