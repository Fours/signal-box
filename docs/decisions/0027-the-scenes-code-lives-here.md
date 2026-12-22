# 0027. The scene's code lives here, moved from `tiny-trains` without its simulation, its steam or its smoke, and the scene only watches

- **Status:** Accepted
- **Date:** 2026-12-20
- **Milestone:** 6

## Context

Milestone 6 draws one area of the railway up close in 3D, with Little Railway's look (`tiny-trains`). `tiny-trains` is an app, not a library: it has no exports and no tests, its trains are driven by a simulation of its own with an interlocking of its own at the diamond, and its scene hangs registries and dev hooks on module globals and `window`. Signal Box needs its renderer, its post-processing and its procedural scenery, driven from the plant's views, built and dropped each time the area changes, and passing this repo's lint, Prettier and strict TypeScript.

## Decision

The pieces Signal Box needs move into `site/src/scene/render/`, rewritten, and `tiny-trains` stays as it is, with its own scene.

- **What moves:** the renderer's setup, the post-processing chain (MSAA, ambient occlusion, tilt-shift, bloom and the grade), the ground and its hills, the trees and their leaf shader, the buildings, the animals and the sparks. **What's left behind:** Little Railway's `Train`, its track loops and its interlocking, its steam locomotives and rolling stock, its smoke, and the balloon, kite, motes, bunting, campfire and tent, which say "summer's day", not "before dawn" ([0030](0030-the-scene-is-the-panels-railway-before-dawn.md)). Chimneys stay, with no smoke. The station and the signal box moved in T3, beside the track they belong to, and the water tower stays behind with the steam ([0028](0028-the-scene-is-a-board-per-area-laid-out-as-data.md)).
- **No globals.** Each board has a `Kit` that owns its random stream, its materials, its textures and its animations, so building one board never changes another, and dropping a board disposes everything it made: geometries, materials, the textures on them and in shader uniforms, and lights. The renderer, its lights, camera and post-processing are made once, in `mountScene`, and disposed with the scene.
- **Scenery from a seed.** Everything on a board is placed by its own seeded stream, onto an occupancy grid that belongs to the board, never by hand ([0005](0005-layouts-are-data.md)). Each area's board, its size and its seed come from the layout's scene block (T3), and its track goes down first and keeps the scenery off it.
- **Three layers, fenced.** `scene/model/` is plain values with no Three.js and runs in Node. `scene/render/` is Three.js, reaches nothing of the page but `tokens.css`, and draws what `model/` says. `Scene.tsx` is the shell, and loads `render/` with `import()` after the panel's first render, so the page's main chunk holds no Three.js. `eslint/fences.js` enforces each, `src/` included, with a planted import for each in `test/lint-fences.test.ts`.
- **The scene only watches.** Nothing in it changes the run. The panel is where the railway is worked, and what a visitor does in the scene, moving the camera, following a train, switching the overlay or picking out a train, stays on the page, and never reaches the worker (T6).
- **It draws only when it's seen,** on screen and with the page visible, so a visitor reading the panel pays nothing for it. Without WebGL it says so in its place, and the panel works as before.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Depend on `tiny-trains` as a package | It has no exports, its scene is welded to its own simulation and its globals, and making it a library would change an app that's finished |
| A shared package both use | Two users with different looks, and `tiny-trains` has no tests to hold it. Moving the code costs one rewrite; sharing it costs keeping two apps in step |
| Start the scene from nothing | Little Railway's scenery, leaf shader and post-processing are most of what makes it look like a model, and T1 measured exactly that code ([0007](0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)) |
| Load Three.js with the page | 181 kB gzipped before the panel can draw, for a view under it the visitor may never scroll to |

## Evidence

- **The code:** `site/src/scene/render/` passes `npm run lint` and the site's strict `tsc`, with no `Math.random` (a fence bans it) and no module state.
- **The chunks** (`npm run site:build`): the scene's chunk is `assets/scene-*.js`, 702.69 kB, 181.36 kB gzipped, holding Three.js, `render/` and `tokens.css` as text, and no other chunk holds any of them. `e2e/bundle.spec.ts` checks it.
- **The panel first:** `e2e/scene.spec.ts` holds the scene's chunk and checks the panel is drawn when the page asks for it, then lets it go and checks the scene draws a board of over 200,000 triangles.
- **Nothing left behind:** building and dropping a board ten times leaves the renderer's geometries, textures and programs where they were with no board, by `renderer.info`. On this Mac at full quality: 191 geometries and 51 textures with seed 7's board, 1 and 26 without.
- **Beside the panel (milestone 6, T6, 2026-12-21),** in Chromium (`e2e/beside.spec.ts`): a click on an area's name on the panel brings its board into view. Four minutes of seed 1 with the same script are run twice, once with the scene's chunk never loaded, and once with it open and moved about all the while, over every area, by keys, drags and clicks, with the overlay on and a train followed. The plant's record is the same at every second, and moving about sends the worker nothing. Without WebGL (`e2e/panel.spec.ts`), the page says so under the panel, the panel offers no close-up, and a route sets by hand.

## Consequences

- `tiny-trains` and Signal Box's scene will drift apart. That's intended: they're two apps.
- The scene is code Signal Box owns, so it's held to its rules: its tests, its fences, injected chance. The leaf shader and the post-processing keep their shape, so a fix in one is easy to carry to the other by hand.
- A board is built on the main thread, about 0.4 s for the default board on this Mac. T5 measures it with trains on and keeps boards built if memory allows.
