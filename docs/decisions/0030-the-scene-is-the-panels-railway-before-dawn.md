# 0030. The scene is the panel's railway before dawn: Little Railway's assets in the panel's palette, where only signalling and life beside the line give light, with modern multiple units

- **Status:** Proposed
- **Date:** 2026-12-20
- **Milestone:** 6

## Context

The roadmap keeps Little Railway's style for the close-up: a warm, sunlit toy with steam engines. Beside the panel that's two looks on one page. The panel is a dark desk where colour means something, white for locked, red for occupied, amber for unknown, and steam is out of period for trains that run on in-cab authority, whose emergency rate is the figure for new multiple units ([0025](0025-the-emergency-stop.md)).

## Decision

The scene keeps Little Railway's procedural scenery, its post-processing and its way of building things in code, and changes the light, the palette and, from T5, the trains.

- **The blue hour before dawn,** fixed, whatever the railway's clock says. The timetable starts at 07:00, before sunrise in a British winter. A low, cool sky light over a dark ground, a faint moon for the key, so there's still a shadow to read the board by, and a rim of sky behind.
- **The world is the panel's greys.** Every colour the scene uses is a token from `site/src/tokens.css`, or derived from one in `render/palette.ts`, the one file in `render/` that names a colour, which reads the tokens as text. Ground, trees and buildings take blue-greys from `--bg`, `--desk`, `--rule`, `--track` and `--muted`, a little lighter so form still reads in the dark, with the faintest tint of `--proceed` in what grows and `--unknown` in what's harvested. Nothing in the scenery is saturated.
- **Light is signalling, and a little life.** What glows is what the railway says: signals' lamps, units' lights, an emergency stop's sparks (T3 and T5). The one warm note is life beside the line, `--life`, a token added for lit windows and lamps, dim beside a signal's lamp. Lamps are emissive and bloomed; on the board without track, two lamp posts are real lights, at full quality only.
- **Bloom and the grade are retuned** for the dark: bloom catches only what's brighter than the scenery ever is, and the grade's highlights and shadows lean to the sky's blue, a touch desaturated.
- **The tilt-shift and the ambient occlusion stay,** so the board still looks like a model you could lean over. At `?scene-quality=low`, for software WebGL as on CI, the scene drops them, draws at a device scale of 1 and thins what grows.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Little Railway's sunlit style, as the roadmap has it | Two looks on one page, and the panel's colours would mean nothing in the scene |
| Day, in the panel's greys | Lit windows and lamps don't read by day, so the only colour left is the overlay, and a grey board in daylight looks unfinished |
| Night proper | Too little light to tell a field from a wood, and shadows go with the moon |
| The railway's clock drives the light | Its timetable runs an hour, all of it before sunrise, and a sky that changes as the replay scrubs would distract from the railway |

## Evidence

![The board beside the panel, seed 7, drawn on an Apple M5 Pro at full quality](data/0030-t2/board-beside-panel.jpg)

- **The picture:** `npm run shot:scene` draws the built page at 1600 × 1100 CSS px at a device scale of 2, on this machine's GPU, with the timetable running, and writes [board-beside-panel.jpg](data/0030-t2/board-beside-panel.jpg). The board's buildings, its woods of broadleaves and firs, its fields, crops pale and ploughed dark, the farm's pasture with its cows and sheep, the pond and the windmill can each be told apart, and the village's windows are the one warm light on it.
- **The palette:** `site/src/scene/render/palette.test.ts` reads every file in `render/` and finds no colour named in any but `palette.ts`, and in it none but by its token, each declared in `tokens.css`.
- **The cost:** seed 7's board draws 7.1 million triangles a frame at full quality, across the shadow map, the screen and the ambient occlusion's normals, about 2.4 million each, under the 3.1 million a pass that T1 measured for Little Railway's table ([0007](0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)), with units still to add. T5 holds that cap, with `measure:scene`.
- **The same picture twice:** `e2e/scene.spec.ts` draws seed 7 with the scene's time held, drops it, draws it again, and gets the same pixels; seed 8 gets others.
- **What will prove it:** T5, with signals and units lit on the board, and the frame budget met with the look as it is.

## Consequences

- A change to the panel's palette moves the scene's with it, and a colour can't be added to the scene without a token, which the test catches.
- Bloom is tuned for lamps that aren't on the board yet. T5 retunes it with signals and units on, so a signal's lamp reads from across the board without washing out.
- The board is dark, so the camera keeps it large in the frame, and T6's controls should not let it zoom out far.
