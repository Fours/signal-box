# 0028. The scene is a board per area, laid out as data in the layout, checked against the sections' lengths, with portals at the fringe

- **Status:** Accepted
- **Date:** 2026-12-21
- **Milestone:** 6

## Context

The scene draws one area of the railway up close ([0007](0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)), and it has to put a train's cars on the track where the plant has them. The schematic can't be that track. Its grid is for drawing, and on the demo network one grid unit is anywhere from 33 m to 150 m of track, so a train drawn on it would stretch and squash from section to section. The single line's area is 35 grid units long and 2 deep. Little Railway's track was code: two loops built in `tracks.ts`. Signal Box's layouts are data ([0005](0005-layouts-are-data.md)), and are sized for the signalling, not for a renderer ([0006](0006-layouts-are-sized-for-the-signalling.md)).

## Decision

Each area is a board of its own, as a model railway's are. A layout's optional `scene` block lays out each area's track on its board. The worker lays the track and samples it, and sends it to the page in `ready`, and the page draws it.

- **The block:** `metresPerUnit`, the scene's scale, and for each area its `board` (width and depth in units), a `seed` for its scenery, where each of its `joints` sits on the board and the track's `heading` there, and for any section that bends, its `via` corners, `[x, y, radius]`. Headings are compass bearings in degrees: 0 toward the top of the board, 90 to the east. A heading names a line, so a section may leave a joint along it or the opposite way.
- **A section's path** runs from its first joint to its second, through its corners, each rounded with a tangent arc of its radius. With no corners, it's a straight if its joints' headings agree, or else one arc, symmetric about the chord, that turns by their difference. It's sampled every half unit at most. Each signal stands 0.8 units back from its joint and 1.7 out, on the driver's side.
- **Checked at load,** in `src/layout/scene.ts`, after the layout's own checks, every problem at once, each naming the section, joint, points, crossing or area it's about:
  - with a scene block, every area has a board, and nothing that isn't an area has one
  - every joint an area's sections meet is placed on its board, and nothing else is
  - a section's corners are on the board of its own area, and every corner's arc fits between its neighbours
  - at a plain joint, both sections leave along the heading, within 1°, and the opposite ways
  - at points, the toe and the normal leg leave within 1°, the toe the opposite way to both legs, the reverse leg within the turnout's 12°, and the normal leg runs straight for the turnout's 5 units
  - each section's length on the board is within 15% of its metres at the scale
  - the track stays on the board, and no two sections come within a track's width, 2 units, of each other, except where they meet at a joint or cross at a crossing, and the crossing's two sections do cross
  - a joint with one section is buffers or a portal. A portal sits on the board's edge, its track square to the edge within 1°. A fringe joint is a portal on both its areas' boards, each leading to the other
- **The page draws what it's sent.** It imports only types from `signal-box`, so the curve maths stays in the worker. `render/track.ts` sweeps ballast and rails along the samples and instances the sleepers, as Little Railway did along its loops, and adds each turnout's blades, swung by the scene's values from T4 ([0029](0029-the-scene-draws-the-plant-from-the-views.md)), and its frog, the diamond's deck, buffer stops, portals and signals, their lamps lit as the plant has them from T4. A station stands beside each platform the timetable calls at, where there's room beside the line, and a signal box by each area's points. The water tower stays behind with the steam. The board's scenery keeps clear of the track, its hills too.
- **A layout with no scene block** has no close-up, and the page says so where the scene would be, without loading Three.js.
- **Boards are laid out by hand,** with the dev view's plan of each board beside the schematic, which lays the track as far as it can and lists every problem the checks find.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Derive the 3D track from the schematic | The grid's scale varies by 4.5× across the network, so trains would stretch and squash. A board needs the track folded, which the schematic's straight lines don't say |
| One 3D world for the whole network, the camera moving across it | The roadmap and 0007 rule it out: the close-up is of one area. A board per area also builds and drops one at a time, within T1's budget |
| Lay the track in code, as Little Railway does | Layouts are data (0005), and the panel, the dev view and the scene all read the same file |
| Lengths free, scaled to fit | A train's cars are placed by fraction along each section, so a section drawn 40% short would crush them. 15% is what couplings that give a little can hide |
| A tool that proposes a board from the schematic | The spec's open question 1. The three boards were laid out with a scratch helper of straights and turns, not committed, and the dev view's plan, so it wasn't needed |

## Evidence

Accepted in milestone 6, T9. T3 proves the format, the checks and the drawing, and T4 to T6 put trains on the boards.

- `test/layout/scene.test.ts`: each check refuses a layout that breaks it, one case per check, with the message naming what broke, and the track's ends, sides and signals are laid where the rules say. A layout with no scene block loads as before, and `sceneTrack` gives null for it.
- `test/layout/network-scene.test.ts`: every section of the network's three areas has a path within 15% of its metres at 8.5 m a unit, every joint is met at its heading, each fringe joint is a portal on the edge of both its boards, leading to the other, and every signal stands on a board.
- `test/worker/close-up.test.ts`: `ready` carries the three boards and the platforms network-hour calls at, as plain values, and null for a layout with no scene. `site/src/scene/Scene.test.tsx`: the page says there's no close-up for such a layout.
- `e2e/scene.spec.ts`, in Chromium: each area's board draws every one of its sections, its points and its signals, and building and dropping boards with track leaves nothing behind on the GPU.

The network's boards, at 8.5 m a unit:

| Area | Board (units) | Track (units) | Track (m) | Shortest and longest section, against its metres |
| --- | --- | --- | --- | --- |
| Junction | 168 × 61 | 500 | 4,200 | 0.89 to 1.13 |
| Single line | 191 × 72 | 483 | 4,100 | 0.99 to 1.01 |
| Terminus | 142.6 × 43 | 459 | 3,900 | 0.89 to 1.11 |

The boards came out larger than the spec's 110 × 70, from two to five times Little Railway's table, since the areas' track is long and mostly straight. The single line folds back on itself in a hook: its approach is shorter than its loop, so they can't lie side by side. The terminus folds twice, round a U-turn of 11 units' radius outside one of 6.5, the tightest the inner line's 300 m allows. Its three platforms are 3.2 units apart, too close for a platform between them, so each takes the stretch beyond the next one's buffers, as a real terminus's staggered platforms do. Drawn at full quality on an Apple M5 Pro, in Chromium at 1440 × 900, each board with its track draws 7.5 to 8.5 million triangles a frame over all three passes, by the renderer's own count, under Little Railway's table's 9.3 million. T5 measures the frame rate.

With trains on them (T4 to T6):

- `test/scene/adapter.test.ts`, in Node: over 25 minutes of network-hour at five speeds, every car is on a section its train is on, and a head moves on monotonically over a fringe, from one board to the next ([0029](0029-the-scene-draws-the-plant-from-the-views.md)).
- `e2e/beside.spec.ts`, in Chromium: a followed train leaves one board through its portal, and is picked up on the next.
- Every board holds the frame budget with its trains on it, about 98 to 114 fps beside the panel at 4× ([0008](0008-the-simulation-runs-in-a-web-worker.md)).
- Milestone 6's T8: **one section may bridge another.** A `via` corner takes an optional fourth number, its height in units over the board. The track rises from 0 at the section's joints to each corner's height at the middle of its arc, eased so that it's level at both, and is sampled with the rest. The checks refuse a slope over 0.4, two sections closer than a track's width with less than 3 units between them, and any height at a crossing, where both tracks are on the flat (`test/layout/scene.test.ts`). `little-railway.json` lays its loops, its station and its bridge where Little Railway had them, on a 58 × 45 board, with BT3 3.6 units over AT6.

## Consequences

- A layout's 3D track is part of the layout, checked when it loads, so a layout that loads always draws.
- Changing a section's length means relaying its board: the length check refuses the old one. `test/layout/routes.test.ts`, which lengthens a section to test derivation, drops the scene block first.
- The boards' size is set by the track, not the other way round. T5 fits the camera and the shadow camera to them, and keeps the scenery within the triangle budget, which a bigger board shares out more thinly.
- Heights are for bridges. Joints stay on the board, so a board can't have hills, and a section that climbs has to come down before it ends.
