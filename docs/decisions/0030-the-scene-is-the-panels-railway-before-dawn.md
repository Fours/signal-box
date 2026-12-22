# 0030. The scene is the panel's railway before dawn: Little Railway's assets in the panel's palette, where only signalling and life beside the line give light, with modern multiple units

- **Status:** Accepted
- **Date:** 2026-12-20
- **Milestone:** 6

## Context

The roadmap keeps Little Railway's style for the close-up: a warm, sunlit toy with steam engines. Beside the panel that's two looks on one page. The panel is a dark desk where colour means something, white for locked, red for occupied, amber for unknown, and steam is out of period for trains that run on in-cab authority, whose emergency rate is the figure for new multiple units ([0025](0025-the-emergency-stop.md)).

## Decision

The scene keeps Little Railway's procedural scenery, its post-processing and its way of building things in code, and changes the light, the palette and, from T5, the trains.

- **The blue hour before dawn,** fixed, whatever the railway's clock says. The timetable starts at 07:00, before sunrise in a British winter. A low, cool sky light over a dark ground, a faint moon for the key, so there's still a shadow to read the board by, and a rim of sky behind.
- **The world is the panel's greys.** Every colour the scene uses is a token from `site/src/tokens.css`, or derived from one in `render/palette.ts`, the one file in `render/` that names a colour, which reads the tokens as text. Ground, trees and buildings take blue-greys from `--bg`, `--desk`, `--rule`, `--track` and `--muted`, a little lighter so form still reads in the dark, with the faintest tint of `--proceed` in what grows and `--unknown` in what's harvested. Nothing in the scenery is saturated.
- **Light is signalling, and a little life.** What glows is what the railway says: signals' lamps, units' lights, an emergency stop's sparks (T3 and T5). The one warm note is life beside the line, `--life`, a token added for lit windows and lamps, dim beside a signal's lamp. Lamps are emissive and bloomed, at no cost per lamp. Only four real lights light the ground, the lamps and units' headlights nearest the camera, moved to them each frame, and always four in the scene, unlit when there's nothing to light, so a change in how many are wanted never recompiles a shader (T5).
- **Modern multiple units** (T5). Every train is a unit of 23 m cars, as many as fill its length, built in code in Little Railway's way: a driving car at each end, its cab's windscreen in a sloped nose or a flatter one with a gangway door, plain cars between, with doors and bogies. Its livery is the panel's `--train`, with a band of `--authority` along the windows, so a train in the scene is the box on the panel, and its headcode is in the destination display over each windscreen. Its windows are lit dimly from inside, two white headlights at its head and two red tail lights at its tail, which change ends when it turns round. Its wheels turn by how far it has rolled, so a paused train's are still, and stop turning at 16× and above, where they'd strobe. Under an emergency stop, sparks fly from its wheels while the railway moves.
- **A unit is the same every time** (T5). Its cars and their details, its nose, its window bays, its doors and what's on its roofs, are picked from its id with a seed (`site/src/scene/model/unit.ts`), so it looks the same in every area and every replay. A unit has no front, and the view says only which way it runs, never which end led last, so each car's details mirror the car at the other end, and a unit that turns round looks just as it did, with nothing remembered.
- **Bloom and the grade are retuned** for the dark: bloom catches only what's brighter than the scenery ever is, and the grade's highlights and shadows lean to the sky's blue, a touch desaturated.
- **The camera leans over the board** (T6). It opens on the whole board from a corner, walks a quarter of the way round at a press, or freely by a drag, and comes in to an eighth of the way off. It goes no further off than the whole board, so the dark board stays large in the frame. It comes to the next area over the portal that joins it to the last, and follows a train from close by. With reduced motion asked for, it cuts, and the trees, the animals and its own sway hold still, while the railway still moves.
- **The overlay lies between the rails** (T6), flat and unlit, in the panel's own tokens, under the bloom's threshold, so belief is the only colour on the ground, and reads as laid over the model, not part of it.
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
- **The units (milestone 6, T5, 2026-12-21).**
  - ![A unit on the junction's board, drawn on an Apple M5 Pro at full quality](data/0030-t5/units-on-the-board.jpg)
  - The picture: `npm run shot:scene` draws the junction's board, paused with a unit on it, on this machine's GPU, and writes [units-on-the-board.jpg](data/0030-t5/units-on-the-board.jpg). The unit is the panel's blue, its windows a dim warm line along it, its headlights white with one of the four real lights on the track ahead, and the signals' lamps beside it read red and green across the board, unwashed by bloom.
  - `test/scene/unit.test.ts`, in Node: a train has a car for each 23 m of its length, five for 120 m and seven for 160 m, the adapter's count, with a driving car at each end. Its unit is mirrored, the same for the same id every time, and differs between ids. Over an hour of network-hour live, and ten minutes of network-rush live and replayed by the worker from a Rehearsal line, every train's unit is the same in every view and every area, a train across a fringe on two boards at once included. Its wheels turn as it rolls and never back, stop at 16×, and paused, ten seconds of frames are each the same as the first, wheels and all.
  - `site/src/scene/render/trains.test.ts`: a seven-car unit draws at most 5,124 triangles, cars, wheelsets, displays and lamps together, in any design, a tenth of the spec's 50,000 and a fiftieth of one of Little Railway's steam trains.
  - `e2e/scene.spec.ts`, in Chromium: as the railway runs at 64×, each area's board in turn, again and again, and dropped and built again, draws each train's unit as its id says, the same every time, with its headcode in its display. Paused, the scene draws on and draws the same railway, its wheels still. Some board has more lamps than real lights, and none lights more than four.
- **Close in, with the overlay on (milestone 6, T6, 2026-12-21).**
  - ![1T01 on the junction, which believes the track under it clear, drawn on an Apple M5 Pro at full quality](data/0030-t6/a-train-the-interlocking-cant-see.jpg)
  - The picture: `npm run shot:scene` makes milestone 5's uncaught lie on the junction, follows the train it hides, and writes [a-train-the-interlocking-cant-see.jpg](data/0030-t6/a-train-the-interlocking-cant-see.jpg). The train stands on white track, with the lie's line down each side, and the panel above says the same.
  - `site/src/scene/render/palette.test.ts` checks the overlay's tints are the panel's tokens, unmixed.
- **A collision (milestone 6, T7, 2026-12-22).**
  - ![2W00 stopped at a tree across the junction's track, drawn on an Apple M5 Pro at full quality](data/0030-t7/a-train-at-what-it-struck.jpg)
  - The picture: `npm run shot:scene` plays `obstruction-struck` from `/hunt/` to its violation and writes [a-train-at-what-it-struck.jpg](data/0030-t7/a-train-at-what-it-struck.jpg). The scene opened there by itself. The tree is Little Railway's, in the palette's bark and leaves, so nothing new glows: what stands out is the train stopped at it.

## Consequences

- A change to the panel's palette moves the scene's with it, and a colour can't be added to the scene without a token, which the test catches.
- Bloom is tuned as T2 left it. With signals and units on, a signal's lamp and a unit's lights read from across the board without washing out (T5's screenshot), so T5 kept it.
- The board is dark, so the camera keeps it large in the frame, and never zooms out past the whole board.
