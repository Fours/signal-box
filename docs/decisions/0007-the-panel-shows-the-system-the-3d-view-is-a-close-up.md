# 0007. The panel shows the system; the 3D view is a close-up

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

Signal Box has two ways to show the railway: a 2D signalling panel (milestone 3) and a 3D scene in the style of Little Railway from `tiny-trains` (milestone 6). Little Railway's style simulates smoke per puff on the CPU and renders a small table, so it won't scale to the whole demo network with a dozen trains.

## Decision

The 2D panel draws the whole network, in SVG, and is how a visitor understands the system: routes, locks, occupancy and faults. The 3D view renders one area at a time, as a close-up beside the panel, while the plant simulates them all. Its size is one area's, so Little Railway's style can stay. Milestone 1's rough SVG view is for development only, and isn't the panel.

## Alternatives considered

| Option | Why not |
| --- | --- |
| One 3D view of the whole network as the centrepiece | Needs a new low-poly art direction with instanced trains and no per-train smoke, and would compete with the panel for the job of showing the system. |
| 3D only | A signalling panel is how the interlocking's state is read. Locks and route states don't read in 3D. |

## Evidence

Accepted for the panel. Milestone 3's T4 draws the whole demo network on the site's panel, in SVG, from the layout's grid: 47 sections, 13 sets of points and 25 signals across three areas, with every train running the timetable. `e2e/panel.spec.ts` checks in Chromium that every part of the layout is drawn and that trains move on it, and `site/src/panel/Panel.test.tsx` draws each state a section, points, signal, train and area can be in. How the panel is lit is [0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md).

Milestone 6 proves the close-up. Its T1 first measured how much room Little Railway's rendering has.

- **Milestone 6, T1 (2026-12-20): how much room Little Railway's rendering has.** Measured in a scratch copy of `tiny-trains` at `f420b93`, with Three.js 0.187.0, never committed there. The copy's switches, from the page's query:
  - `trains`: two, four or eight of Little Railway's two consists, spread evenly round its loops at line speed, with the crossing's interlocking off, since it changes nothing drawn. Smoke is off, both its particles and the chimneys' and fires' puffs, since the units have none. The first two trains keep Little Railway's headlamp light, and the rest add none.
  - `board=2`: the baked table cloned beside itself, so there's twice the area, twice the scenery and four loops, about the 470 units of track an area's board needs. The shadow camera is fitted over both tables in the sun's view (99 × 79 units, against Little Railway's 88 × 72), still at 4096².
  - `light=night`: the rough night. The sun is swapped for a dim, cool key at a sixth of its strength, the sky light and environment are dimmed, two dozen warm emissive lamps go on each table, white headlights and red tail lights go on each train, all above bloom's threshold, and four real point lights replace the scene's own.
  - `off`: one of the shadow map, the ambient occlusion, the tilt-shift, the bloom or the grade turned off, to time each part by its absence.

  The adaptive resolution is off, so every number is taken at a pixel ratio of 2. [`data/0007-t1/tiny-trains.patch`](data/0007-t1/tiny-trains.patch) is the whole change, harness included.
  - **Setup:** Apple M5 Pro, Chromium 159.0.8154.6 under Playwright 1.65.1, headless with `--use-angle=metal --enable-gpu --ignore-gpu-blocklist --disable-gpu-vsync --disable-frame-rate-limit`, so the frame rate shows the room left, not the display's 120 Hz. The page reports `ANGLE Metal Renderer: Apple M5 Pro`. The viewport is 1600 × 900 CSS px at a device scale of 2, 3200 × 1800 drawn. With the patch applied to a copy of `tiny-trains`: `npx vite build`, then `node measure/run.mjs --runs 3 --seconds 15 > matrix.json`. Each run loads the page fresh, waits for the first 30 frames and 5 s more, then records every frame's interval for 15 s. Each part's cost is the mean frame time of the three runs, less that of one run with the part off.
  - **Results:** [`data/0007-t1/matrix.json`](data/0007-t1/matrix.json). Triangles and draw calls are per frame, so they include the scene drawn three times: into the shadow map, to the screen, and again into the ambient occlusion's normals. Real lights are point lights. On the twice-sized board by day they're Little Railway's five with the table's three cloned.

    | Board | Light | Trains | fps (three runs) | Mean frame (ms) | Worst p99 (ms) | Frames of 50 ms or more | Draw calls | Triangles | Real lights |
    | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
    | Little Railway's | Day | 2 | 49.5 / 49.4 / 49.3 | 20.2 | 21.8 | 0 / 0 / 0 | 3,405 | 11.3M | 5 |
    | Little Railway's | Day | 4 | 44.1 / 44.2 / 44.2 | 22.6 | 24.7 | 0 / 0 / 0 | 4,849 | 13.5M | 5 |
    | Little Railway's | Day | 8 | 36.1 / 36.0 / 36.1 | 27.7 | 30.1 | 0 / 0 / 0 | 7,735 | 17.7M | 5 |
    | Little Railway's | Rough night | 2 | 50.4 / 50.2 / 50.3 | 19.9 | 21.1 | 0 / 0 / 0 | 3,441 | 11.3M | 4 |
    | Little Railway's | Rough night | 4 | 44.8 / 44.8 / 44.9 | 22.3 | 24.4 | 0 / 0 / 0 | 4,917 | 13.5M | 4 |
    | Little Railway's | Rough night | 8 | 36.6 / 36.6 / 36.5 | 27.4 | 29.8 | 0 / 0 / 0 | 7,867 | 17.8M | 4 |
    | Twice its area | Day | 2 | 33.6 / 33.6 / 33.6 | 29.8 | 31.9 | 0 / 0 / 0 | 5,247 | 20.4M | 8 |
    | Twice its area | Day | 4 | 30.7 / 30.8 / 30.8 | 32.5 | 35.4 | 1 / 0 / 0 | 6,791 | 22.6M | 8 |
    | Twice its area | Day | 8 | 27.9 / 27.9 / 27.8 | 35.9 | 53.9 | 112 / 104 / 115 | 9,673 | 26.9M | 8 |
    | Twice its area | Rough night | 2 | 36.7 / 36.7 / 36.6 | 27.3 | 29.3 | 0 / 0 / 0 | 5,287 | 20.4M | 4 |
    | Twice its area | Rough night | 4 | 33.4 / 33.4 / 33.3 | 30.0 | 32.3 | 0 / 0 / 0 | 6,863 | 22.7M | 4 |
    | Twice its area | Rough night | 8 | 30.0 / 30.0 / 29.9 | 33.4 | 49.9 | 0 / 1 / 4 | 9,809 | 27.0M | 4 |

    What each part of the frame costs, in ms. The scene's own pass is what's left: drawing it to the screen, with MSAA.

    | Board | Light | Trains | Frame | Shadow map | Ambient occlusion | Tilt-shift | Bloom | Grade |
    | --- | --- | --- | --- | --- | --- | --- | --- | --- |
    | Little Railway's | Day | 2 | 20.2 | 5.8 | 5.2 | 0.7 | 0.4 | 0.1 |
    | Little Railway's | Day | 4 | 22.6 | 5.6 | 4.4 | 0.7 | 0.4 | 0.1 |
    | Little Railway's | Day | 8 | 27.7 | 7.7 | 6.0 | 0.4 | 0.1 | 0.1 |
    | Little Railway's | Rough night | 2 | 19.9 | 5.8 | 5.3 | 0.8 | 0.5 | 0.0 |
    | Little Railway's | Rough night | 4 | 22.3 | 5.7 | 4.5 | 0.7 | 0.5 | 0.2 |
    | Little Railway's | Rough night | 8 | 27.4 | 7.8 | 5.9 | 0.5 | 0.0 | 0.0 |
    | Twice its area | Day | 2 | 29.8 | 7.9 | 4.5 | 0.6 | 0.4 | 0.1 |
    | Twice its area | Day | 4 | 32.5 | 9.1 | 5.5 | 0.7 | 0.4 | 0.1 |
    | Twice its area | Day | 8 | 35.9 | 9.6 | 5.7 | 0.5 | 0.1 | 0.1 |
    | Twice its area | Rough night | 2 | 27.3 | 7.6 | 4.9 | 0.6 | 0.4 | 0.1 |
    | Twice its area | Rough night | 4 | 30.0 | 9.0 | 5.4 | 0.7 | 0.4 | 0.1 |
    | Twice its area | Rough night | 8 | 33.4 | 9.5 | 5.8 | 0.2 | 0.0 | 0.0 |

  - **What bounds the frame:** [`data/0007-t1/diagnostics/`](data/0007-t1/diagnostics/), one run of 10 s each, with the same command and `--noparts`, plus the flags named.

    | Case | Flags | fps | Mean frame (ms) |
    | --- | --- | --- | --- |
    | Little Railway's board, day, 2 trains | `--throttle 2` (the main thread slowed 2×) | 49.4 | 20.2 |
    | Twice its area, night, 4 trains | `--throttle 2` | 33.4 | 29.9 |
    | Little Railway's board, day, 2 trains | `--dpr 1` (1600 × 900 drawn) | 68.8 | 14.5 |
    | Little Railway's board, day, 2 trains | `--width 320 --height 180` | 89.0 | 11.2 |
    | Twice its area, night, 4 trains | `--width 320 --height 180` | 56.6 | 17.7 |
    | Little Railway's board, day, 2 trains | `--width 1600 --height 560`, about the space under the panel | 60.0 | 16.7 |
    | Twice its area, night, 4 trains | `--width 1600 --height 560` | 40.0 | 25.0 |
    | Twice its area, night, 8 trains | `--width 1600 --height 560` | 33.8 | 29.6 |
    | Little Railway's board, day, 2 trains | `--headed --vsync`, in a window, at the display's rate | 49.1 | 20.4 |
    | Twice its area, night, 4 trains | `--headed --vsync` | 33.3 | 30.0 |

  - **What it says:**
    - **The frame is bound by the GPU's geometry, not by pixels or the main thread.** Slowing the main thread 2× changes nothing. Shrinking the drawing to 320 × 180 still leaves 11 ms on Little Railway's board and 18 ms on one twice its area. Little Railway's table is 3.1 million triangles, 2.6 million of them casting shadows and 1.7 million of them the trees' instanced leaves, and every frame draws them three times. Pixels cost about 9 ms at 3200 × 1800, 20.2 ms against 11.2 at 320 × 180, and the space under the panel has under two thirds of them.
    - **Little Railway as it is has no room to spare.** On its own board, with its two trains, it runs at 49.5 fps, just short of T5's 50, and at 60 fps in the space under the panel.
    - **A board twice the area with twice the scenery doesn't fit.** It costs 9.5 ms more with the same two trains, 33.6 fps by day, and 40 fps under the panel with four trains at night.
    - **Trains cost their geometry.** Each of Little Railway's steam trains is about 185 meshes and 267,000 triangles, for valve gear, rods and detail, and adds about 1.25 ms. A unit built plainly, a few meshes a car once baked, costs a small part of that.
    - **The night costs nothing more.** From 32 lamps bloomed to 80, they cost what bloom costs anyway, about 0.4 ms, and grading another 0.1 ms. The rough night runs a little faster than the day, because it has fewer real lights.
    - **Real lights aren't free.** Each point light shades every pixel of every lit material. On the twice-sized board, day's eight account for most of the 2.5 ms between the day and the night, which has four.
    - **The shadow map is the largest part,** 6 to 10 ms, because it draws every shadow caster again. It grows with the board, since a bigger shadow camera takes in more of it. The ambient occlusion is next, about 5 ms, much of it drawing the scene again for its normals. Tilt-shift, bloom and the grade together are under 1.5 ms. Under eight steam trains their cost hides behind the geometry, which is why it reads near zero there.
    - Headless and headed agree, with vsync on or off, to within 0.5 fps, and a second pass of the whole matrix, one run a case, repeated every case to within 0.3 fps ([`diagnostics/repeat-matrix.json`](data/0007-t1/diagnostics/repeat-matrix.json)).

  So the room is set by triangles, not by trains, lights or the night, and what milestone 6's spec takes from it is in its "Changes from the roadmap".
- **Milestone 6, T5 (2026-12-21): the close-up within that room.** Each area's board draws 2.0 to 2.3 million triangles at full quality, under the table's 3.1 million, and casts shadows from 1.7 to 2.1 million, under its 2.6 million, and a seven-car unit is about 5,100 triangles, a fiftieth of a steam train. Network-hour never has more than two units on a board at once. The frame budget it gives, beside the panel, is in [0008](0008-the-simulation-runs-in-a-web-worker.md).
- **Milestone 6, T9 (2026-12-22): the close-up proved, on the deployed site.** On `signalbox.kylewillett.com`, built from 7f02233, `npm run test:e2e:live` passes, 139 tests, with the scene drawn in Chromium's software WebGL. An area picked on the panel comes into view, a train held at a red signal is held in both views, a followed train goes from one board to the next, a train that a lie hides from the interlocking is drawn where it stands, and replays stop in both. The panel still draws the whole network and is where the railway is worked: the scene sends the worker nothing ([0027](0027-the-scenes-code-lives-here.md)). Every board, Little Railway's among them, holds about twice the 50 fps budget on an Apple M5 Pro ([0008](0008-the-simulation-runs-in-a-web-worker.md)).

## Consequences

- The panel's SVG scales to the network with no extra work.
- The 3D scene needs an adapter from the plant's state, and only for the area in view.
