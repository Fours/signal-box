# 0008. The simulation runs in a Web Worker

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

The demo runs everything in the browser, with no server: the cluster, the plant and the dispatcher. On the page's main thread they'd compete with the panel and the 3D scene for every frame, and a busy moment in the simulation would stutter the view.

## Decision

From milestone 3, the cluster, the plant and the dispatcher run in a Web Worker. The page sends it commands and faults, and it sends back a view of the railway after each pace that moved anything ([0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). Milestone 1's dev view runs on the main thread, since it's for development only.

Backstage's inspector protocol crosses the same boundary (milestone 3, T8). Its frames are JSON already (Troupe's 0021), so they cross as they are:

- **In the worker,** a `backstage(system)` source is attached only to the system the page is inspecting, since a source turns message events on (Troupe's 0020). Its frames are gathered and posted once each pace, thinned by Troupe's `coalesceFrames()` to each actor's last few messages and its deepest, with a count of the rest (Troupe's 0058, since 1.8.0), and its requests come back and are answered by it.
- **On the page,** each system the visitor picks gets a `BackstageClient` over the worker, and Backstage's UI is mounted on it with `mountBackstage` (Troupe's 0045). The UI is loaded only once Backstage is first opened.
- **A connection follows its system by name.** When the node is killed, the worker closes the source and tells the page it's dead, and Backstage shows it as it last was. When the node starts again, or a fresh run begins, the worker attaches to the new system, and the connection gets a new `hello`, which is how Backstage starts over.
- **Backstage only watches,** so inspecting isn't a command and isn't in the run's script ([0016](0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)).

The network is wide and short, so with Backstage open the panel keeps the full width, and Backstage sits under it, beside the nodes and the log.

The 3D close-up (milestone 6) draws on the page's main thread, beside the panel, from the views the worker already sends, and adds nothing to the run. Its frame is bound by the GPU, not the main thread ([0007](0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)), so a worker of its own, on an `OffscreenCanvas`, would keep its frames off the panel's thread without making them faster. It's kept to a budget, measured locally with `npm run measure:scene`, since CI has no GPU: in the space under the panel, at full quality, with the panel drawing at 4×, 50 fps or more and no animation frame of 50 ms or more, and at 256× the worker still keeps the speed asked.

To keep this open, `src/` builds with no Node or DOM types and imports no Node built-ins, from milestone 1.

## Alternatives considered

| Option | Why not |
| --- | --- |
| The main thread, as Troupe's and Steadfast's demos run | Fine for their small demos, but a railway with a dozen trains and a 3D scene needs the frame time. |
| A server | The demo must run with no backend, as Troupe's and Steadfast's do. |

## Evidence

Accepted in milestone 3, T8. T0's build config (no Node or DOM types) and lint rules (no Node built-ins or globals in `src/`) keep `src/` able to run in a worker. Milestone 3's spec first checks that Troupe's core runs in a worker unchanged, then proves this decision with the demo.

- **Milestone 3, T1 (2026-12-12):** the plant, three nodes, network-hour and the dispatcher run in a worker in Chromium, from `src/` unchanged, built by Vite from `site/`. `e2e/live.spec.ts` (since T4, `e2e/panel.spec.ts`) drives the built page, and `e2e/bundle.spec.ts` checks the page's main chunk holds no Troupe core, no Zod and nothing from `src/`. The worker keeps up with about 600× to 825× real time on an Apple M5 Pro ([0016](0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)). T8's frame budget, with Backstage open, is what moves this to Accepted.
- **Milestone 3, T8 (2026-12-13): Backstage over the boundary.**
  - `site/src/panel/backstage-client.test.ts`, in Node: the page's client over the protocol gives the same frames and answers, after a JSON round trip, as a source the test attaches to the same node at the same moment (since Troupe 1.8.0, its frames coalesced a pace at a time, as the worker does), over 90 s of railway time at 64×, for `state`, `timeline`, `stateAt` and a path with no actor. A killed node's client says it's dead, once, and answers `ClosedError`. Started again, the node sends a second `hello` with a new uid, and a fresh run a third. Each area's and train's actor is found on the node that holds it, and on no other.
  - Backstage only watches: in the same file, a run with Backstage connected throughout, switching between the three nodes and the plant's member, asking for the state of every actor and the journal of every persistent one, gives the same plant record as the same seed and script uninspected, through a node killed and started again.
  - `e2e/backstage.spec.ts`, in Chromium: Backstage's UI isn't requested until it's opened, and only once after that. It shows each node's tree and the plant's member's, says a killed node is dead and starts over with a new uid when it's started again. Clicking an area's name on the panel picks the node that holds it and selects its entity, and selecting a train's entity in Backstage marks the train. `e2e/bundle.spec.ts` checks Backstage's UI is a chunk of its own, not in the page's main chunk.
- **Milestone 3, T8 (2026-12-13): the frame budget.** `e2e/frames.spec.ts` opens the page at 256×, the top speed, waits ten minutes of railway time, opens Backstage, and selects the junction's interlocking, so the tree, its details and its journal all draw as the railway runs. Then it watches Chromium's long-animation-frame entries for 15 s of real time, as Troupe's `e2e/frames.spec.ts` does.
  - **Setup:** Apple M5 Pro, Chromium 159.0.8154.6 under Playwright 1.65.1, `npm run site:build && npx playwright test e2e/frames.spec.ts`
  - **Results:** three runs.

    | Run | Railway time (s) | Real time (s) | Lowest second (×) | Median second (×) | Frames of 50 ms or more |
    | --- | --- | --- | --- | --- | --- |
    | 1 | 3,856 | 15.1 | 255.1 | 256 | 0 |
    | 2 | 3,865 | 15.1 | 254.9 | 256 | 0 |
    | 3 | 3,863 | 15.1 | 255.8 | 256 | 0 |

  With Backstage attached the worker still keeps up with 256×, and the page never drops a frame past the budget.
- **GitHub's runner (2026-12-13).** CI failed the frame test twice on commits that drew nothing new, with 6 frames of 50 to 65 ms and then one of 59 ms, and the worker at a median of 127× to 242×. The load is Backstage's: with it closed, the page has no long frame even with its main thread slowed 10×, and open at 256× it takes in about 1,100 of the node's events each pace and redraws each frame. Those are short tasks, never one long one, so it fails at a cliff: on the M5, with the main thread slowed by Chromium's CPU throttling, three runs each gave no long frame at 4.5×, 3 to 6 in 15 s at 5×, and about 50 at 6×. The runner sits near that edge, so the test now allows at most 1 frame in 100 to reach 50 ms, and none to reach 100 ms, which on the M5 fails at 5× and 6× as the rule of none did, and it runs alone, after the rest of the suite ([milestone 3](../milestone-3.md), T8). The budget a visitor gets is unchanged: on the M5, still no frame of 50 ms or more.
- **Troupe 1.8.0 (2026-12-14): coalesced frames.** Asked by Signal Box, Troupe's 0058 added `coalesceFrames()`, and the worker's bridge calls it on each pace's frames. At 256× a pace now carries about 94 frames to the page instead of about 1,100, which take it 0.07 ms on the M5 instead of 0.9. With Chromium's CPU throttling, three runs each gave no long frame at 6×, 0 to 1 at 8×, 3 to 13 at 9× and 5 to 11 at 10×, so the edge moved from 5× to about 9×, and the runner has room under it.

- **Milestone 6, T5 (2026-12-21): the close-up's frame budget.** `npm run measure:scene` (`e2e/measure-scene.spec.ts`, in its own Playwright project) opens the built page at full quality, at 4×, and once the railway is past 07:15 builds each area's board in turn, timing the build, then watches 15 s of frames on it. Once all three are built it moves back to each twice, watching the frames as it does. Then it opens the page at 256× and samples the rate the worker keeps for 15 s with the busiest board drawing.
  - **Setup:** Apple M5 Pro, Chromium 159.0.8154.6 under Playwright 1.65.1, headless with `--use-angle=metal --enable-gpu --ignore-gpu-blocklist --disable-gpu-vsync --disable-frame-rate-limit`, as milestone 6's T1 measured, so the frame rate shows the room left, not the display's 120 Hz. The page reports `ANGLE Metal Renderer: Apple M5 Pro`. The viewport is 1600 × 1100 CSS px at a device scale of 2, and the scene's canvas, under the panel, is 1566 × 560 CSS px, 3132 × 1120 drawn.
  - **Results:** three runs, [`data/0008-t5/`](data/0008-t5/). Triangles and draw calls are per frame, across the shadow map, the screen and the ambient occlusion's normals. A board's own count is one pass, counted over its meshes, units included.

    | Board | Built in (ms) | fps (three runs) | Mean frame (ms) | Worst p99 (ms) | Frames of 50 ms or more | Triangles a frame | Draw calls | Board's triangles, casting shadows | Units on it | Real lights | Shadow camera (units) |
    | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
    | Junction | 327 to 339 | 104.6 / 105.4 / 105.9 | 9.5 | 11.2 | 0 / 0 / 0 | 7.9M | 947 | 2.10M, 1.86M | 2 | 4 | 152 × 92 |
    | Single line | 338 to 348 | 99.3 / 99.9 / 100.5 | 10.0 | 11.5 | 0 / 0 / 0 | 8.8M | 901 | 2.31M, 2.07M | 1 | 4 | 174 × 101 |
    | Terminus | 320 to 328 | 113.0 / 114.1 / 115.0 | 8.8 | 10.5 | 0 / 0 / 0 | 7.4M | 905 | 1.96M, 1.73M | 0 | 4 | 124 × 79 |

  - **What it says:**
    - **The budget holds, with room.** Every board draws at about 100 fps or more beside the panel at 4×, twice the budget, with no frame of 50 ms or more in 135 s of watching. The units cost next to nothing: a seven-car unit is about 5,100 triangles ([0030](0030-the-scene-is-the-panels-railway-before-dawn.md)), and network-hour never has more than two on a board at once (`test/scene/unit.test.ts`).
    - **Each board is within Little Railway's table:** 2.0 to 2.3 million triangles a pass and 1.7 to 2.1 million casting shadows, against its 3.1 and 2.6 million, with room for eight units at the 50,000 the spec allows each (`e2e/scene.spec.ts` checks this on CI too, by count, with no GPU).
    - **The shadow camera is fitted to the view:** 124 × 79 to 174 × 101 units, against squares of 187, 212 and 157 units a side round each whole board before. The camera frames the whole board until T6 gives it controls, so the saving grows as it moves in.
    - **Building a board** takes 320 to 350 ms, and its first frame, which compiles what it hasn't drawn yet, 366 to 401 ms. That's one long frame, once an area, since every board is kept once built: the three keep about 137, 148 and 132 MB of geometry and textures between them. **Moving back to a kept board** builds nothing and took no frame of 50 ms or more, at most 28.3 ms, in 18 moves.
    - **At 256×** the worker kept 254 to 256 with the junction drawing: medians of 255.2, 255.6 and 255.9, lowest seconds of 247.7, 254.1 and 254.3, the scene at 102 to 107 fps.
    - **But at 256× there is one frame of about 95 ms in 15 s.** It comes in every run at the same moment, and at moments of the timetable through the hour, about four in 30 s of real time. It's the scene's own frame, blocked in its render call, with no shader compiled by Three.js, no geometry new to the board (warming every car a unit can be built with into the board's first frame changed nothing), no texture added, and no drop in the JS heap across it. T4's scene, with trains as boxes, had one in the same 30 s too. At 4× the same moments come 64 times less often in real time, and none fell in the watches. T6 puts the scene under the panel to stay, and finds it first.

## Consequences

- Everything that crosses to the page must be structured-cloneable, which the field's JSON messages already are.
- Debugging in a worker is harder, so the dev view stays on the main thread.
- Backstage shows one system at a time, as festival night's page does. Seeing the cluster as one would be an ask of Troupe (the milestone 3 spec's open question 1).
- Backstage's UI brings its own React, about 60 KB gzipped beside the page's (Troupe's 0045), which a visitor downloads only if they open it.
