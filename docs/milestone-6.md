# Milestone 6: A 3D close-up of one area

Source: [roadmap](roadmap.md), Milestones → 6.

## Outcome

The panel shows the whole railway as the interlocking sees it. This milestone adds the railway as it really is, up close: a 3D scene of one area at a time, built from Little Railway's assets in `tiny-trains`, under the panel on the demo site. It's set in the blue hour before dawn, in the panel's own palette, so the two read as one instrument: a dark railway where the signals' lamps, the trains' lights and the lit windows glow. It's drawn from the same views the panel draws ([0017](decisions/0017-the-panel-is-drawn-from-what-the-railway-recorded.md)), so it can't disagree with the panel about where a train is. A visitor:

- watches an area's trains run as the plant moves them, modern multiple units with their headlights ahead and tail lights behind, slowing for a red signal and standing at it, held in both views, and turning round in a platform with their lights changing ends
- watches points throw, their blades moving as the plant's motor drives them, before a route's signal clears, and a signal's lamp change as the interlocking clears it and drop to danger behind the train
- clicks an area's name on the panel and the camera moves to that area, or follows a train from the panel, through the portal at the end of one area's board and out of the next
- makes a lie from the panel and sees what's really there, a train on a section the interlocking believes clear, and, with the overlay on, the track tinted by what the interlocking believes, so the gap shows
- pastes a replay line, or plays a run from `/hunt/`, and watches it in both views up to the moment it went wrong: two trains meeting in a section, points moving under a train. **As it turned out (T7):** no recorded run has either. Those that end in a collision end with a train at something it struck on the line, and the other two are drawn from histories made on the real plant with trains driven by hand ("Changes from the roadmap")
- runs Little Railway's own two loops and diamond, as a layout of Signal Box's, with two trains kept apart by a real interlocking instead of the scene's own

**Demo at the end:** on `signalbox.kylewillett.com`, the scene sits under the panel, on the junction by default, and the rest of the outcome works there. `/little-railway/` runs Little Railway's layout. Locally, `npm run site` serves both.

## Scope

In scope:

- Measuring how much room Little Railway's rendering has, with eight trains, a larger board and the night's lighting, before anything is built on it
- The scene's code, moved into this repo from `tiny-trains`, with Little Railway's own simulation, its steam locomotives and its smoke taken out
- The look: the blue hour before dawn, in the panel's palette, with Little Railway's scenery recoloured for it and lit from within
- Modern multiple units, built in code in Little Railway's way, with no models or texture files
- The 3D track as data: an optional `scene` block in a layout, for each area its board and its track's 3D path, checked at load against the sections' lengths
- Turnouts, with rails, blades and a frog, that throw; the diamond crossing; signals; buffer stops; and portals where the track leaves an area's board
- An adapter from a view to what the scene draws, as a pure function, tested in Node: each train's cars, interpolated between the plant's ticks and never ahead of the plant; each set of points' blades; each lamp; each obstruction and incident
- Trains: a unit's cars from a train's length, its lights from its direction, wheels from its speed, an emergency stop's sparks
- Keeping the frame rate as trains are added: lights that glow without lighting, shadows kept sharp over a larger board, and the cost of building each area's scene
- The scene on the site: under the panel, an area picked from the panel, following a train, the belief overlay, hovering, and the scene loaded only after the panel's first render
- Replays, the timeline and recorded runs in both views, incidents drawn in the scene
- Little Railway's layout and its timetable
- Decision records 0027 to 0030, and updates to 0005, 0007, 0008, 0017 and 0020

No ask of Troupe is foreseen. The scene reads the views the worker already builds, and adds nothing to the run.

Out of scope (later milestones):

| Item | Milestone |
| --- | --- |
| Working the railway from the scene: setting routes or making faults by clicking in 3D | Not planned: the panel is where the railway is worked, and the scene only watches (0027) |
| One 3D view of the whole network | Not planned (the roadmap, and [0007](decisions/0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)) |
| The scene on phones and tablets | Not planned (open question 6). The small-screen notice stays |
| The scene in a worker of its own, on an `OffscreenCanvas` | Only if T5's frame budget fails on the main thread (open question 3) |
| Gradients, bridges and tunnels inside an area, beyond Little Railway's own bridge | Not planned |
| Separate processes, TCP and Postgres; Stryker | 7 |

Design for these without building them. In particular:

- **The scene is drawn from views.** Milestone 7's real cluster sends its views to the same page, so whatever the scene needs is in `PanelView`, or derived from it and the layout, never read from a scene's own model of the railway.
- **The scene adds nothing to the run.** Like Backstage, it isn't a command, and it isn't in the script ([0016](decisions/0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)). Opening it, moving its camera or following a train changes nothing the plant records.

### Changes from the roadmap

- **The measurement is T1.** The roadmap puts adding eight trains to `tiny-trains` before the spec. The spec is drafted first, so its sizes are a starting point, and T1 measures before T2 builds on them. If T1 finds less room than the spec assumes, it changes the caps in T5 and the boards' sizes in T3, and says so here. It found the frame bound by the GPU's geometry, not by trains, lights or pixels ([0007](decisions/0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)). So the starting scale, the boards' size and the caps on real lights and shadows stand, the 50 fps budget is measured in the space under the panel, and a cap is added on what a board draws: no more triangles than Little Railway's own table, units included, which means a board twice its area has its scenery at about half its density ("Keeping the frame rate").
- **The 3D track is data, not derived from the schematic.** The schematic's grid is for drawing: on the demo network a grid unit is anywhere from 33 m to 150 m of track, a spread of 4.5×, so a train drawn on it would be stretched or squashed by that much from one section to the next. And the single line's area is 35 grid units long and 2 deep. Each area's 3D track is laid out for the scene, as Little Railway's loops are, folded onto a board, in the layout file ([0005](decisions/0005-layouts-are-data.md)).
- **A scene per area, not one the camera moves across.** Each area is a board of its own, as a model railway's are, and the track runs off it into a portal where it meets the next area, or the edge of the layout. Decided in [0028](decisions/0028-the-scene-is-a-board-per-area-laid-out-as-data.md).
- **The scene draws incidents.** A run from `/hunt/` that ends in a collision ends in one in the scene, which is the point of the roadmap's "safety you can watch".
- **No recorded run has two trains meeting, or points moved under one.** This spec had T7 end `/hunt/`'s collisions with "the trains standing where they met", and draw a run with points moved under a train. But the twelve recorded runs that end in a collision are all a train striking something on the line, and in the one with points moved, `on-moving-points`, what stood on them was the obstruction. Some 80 more runs, with planted bugs, the heavy seeds that once collided and hand-made plans, gave neither. So the twelve are held to ending with the scene on the train at what it struck. The collision and the derailed car are tested on histories made on the real plant with trains driven by hand, and `/hunt/` gets no made-up entry for them (T7).
- **A replay's trains are placed between its samples, in both views.** A history has the trains once a second. The panel drew the last sample, up to 20 m behind at line speed, and in runs that end within a second of the collision, never showed it. The worker now places each train between samples from the plant's record, up to the end of the run ([0020](decisions/0020-a-run-is-drawn-from-its-history.md)). The live timeline still draws the last whole second (T7).
- **The boards are larger than the roadmap's guess.** T3 laid out the network's areas on boards of 168 × 61, 191 × 72 and 142.6 × 43 units, two to five times Little Railway's table, since each area's 4 km or so of track is mostly straight and has to fold to fit. The single line folds back in a hook, and the terminus round two U-turns, the inner one of 6.5 units' radius. The terminus's platforms are 3.2 units apart, too close for platforms between them, so they're staggered beyond each other's buffers. Each board still draws fewer triangles than Little Railway's table ([0028](decisions/0028-the-scene-is-a-board-per-area-laid-out-as-data.md)), and T5 fits the camera to them.
- **The units cost far less than the spec allowed.** A seven-car unit is about 5,100 triangles, against the 50,000 a train T5 allowed, and network-hour never has more than two units on one board at once. Every board holds 50 fps with room, about 100 fps beside the panel at 4× on an M5 Pro, so T5 built no cascaded shadows, and the scene stays on the main thread ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)). A unit's details mirror end to end, so it turns round with nothing remembered ([0030](decisions/0030-the-scene-is-the-panels-railway-before-dawn.md)).
- **A hidden train sits on white track, not grey.** With the overlay on, this spec had a train a lie hides on track "tinted clear". The overlay tints each section exactly as the panel lights it, and ahead of a train a route nearly always has the section locked, which the panel lights white. So the track under a hidden train is tinted as believed clear: white where it's locked, grey where it isn't, and never red (T6, [0029](decisions/0029-the-scene-draws-the-plant-from-the-views.md)).
- **The code moves here.** The roadmap left it open. It moves, and `tiny-trains` stays as it is ([0027](decisions/0027-the-scenes-code-lives-here.md)).
- **Little Railway's assets, not its style.** The roadmap keeps Little Railway's style: a warm, sunlit toy with steam engines. Beside the panel that's two looks on one page, and steam engines are out of period for trains that run on in-cab authority, whose emergency rate is the figure for new multiple units ([0025](decisions/0025-the-emergency-stop.md)). So the scene keeps Little Railway's procedural scenery, its post-processing and its way of building things in code, and changes the light, the palette and the trains ([0030](decisions/0030-the-scene-is-the-panels-railway-before-dawn.md)). Dropping steam also drops the smoke, which was the style's biggest cost.

## Design

### Repo shape

New folders, with fences in `eslint/fences.js`:

```
layouts/
  layout.schema.json   + the scene block
  network.json         + a scene block for each area
  little-railway.json  Little Railway's two loops and diamond, with its scene block
timetables/
  little-railway.json  its two trains
src/
  layout/        + scene.ts: the scene block's checks, and its track sampled for the page
  worker/        + the sampled track in `ready`
site/
  little-railway/  the page that runs Little Railway's layout
  src/
    scene/
      model/     the track, the adapter and the camera's targets: plain values, no Three.js   (imports types only from signal-box)
      render/    the Three.js scene: renderer, post, trees and scenery moved from tiny-trains, and the units   (imports model/ and three)
      Scene.tsx  the React shell that mounts it under the panel
dev/             + the scene's track plan drawn over the schematic, for laying out a board
```

- **`model/` imports no Three.js,** so the adapter and the track run under Vitest in Node, as the panel's geometry does. `render/` applies what `model/` says and keeps no state about the railway of its own, beyond the interpolation's last two views.
- **The page still imports only types from `signal-box`.** The scene's track needs the curve math that checks it, which is in `src/layout/scene.ts`, so the worker samples each area's track and sends it in `ready`, a plain value, as it sends the layout. The page never runs it.
- **Three.js loads after the panel.** `Scene.tsx` imports `render/` dynamically after the panel's first render, as Backstage's UI is loaded. `e2e/bundle.spec.ts` checks the page's main chunk holds no Three.js, and that the scene is a chunk of its own.
- **Only `render/` imports `three`,** and nothing in `src/` does. The fence test plants both.
- `site/src/scene/` isn't under `src/`'s rules about time and chance, since it's the page's, but it reads the railway's time only from the views. Its own motion, the breeze and the animals, runs on the frame's real time and a seeded stream, so a screenshot of a paused run is the same every time.

### The scene's code lives here

`tiny-trains` is an app, with no exports and no tests, and its trains are driven by a simulation of its own, with an interlocking of its own at the diamond. Signal Box needs some of its pieces, the renderer and post-processing, the trees, scenery and animals, and the sparks from its particle system, driven from views. So those move into `site/src/scene/render/`, rewritten to pass Signal Box's lint, Prettier and strict TypeScript. Little Railway's `Train`, its track loops, its interlocking, its steam locomotives and rolling stock, and its smoke are left behind. `tiny-trains` is unchanged, and keeps its own scene ([0027](decisions/0027-the-scenes-code-lives-here.md)).

What changes on the way:

- **No globals.** Little Railway's `tick`, `chimneys` and `fires` registries, and its dev hooks on `window`, become a scene object the shell creates and disposes, since the page builds and drops a board each time the area changes.
- **The board is built from the track.** Little Railway places its scenery by hand around its loops, with `clearOfTracks` and a seed. Each area's scenery is placed the same way, from its own track and a seed in its scene block: fields, trees and farms away from the track, a station beside each platform the timetable calls at, and nothing placed in code for one area ([0005](decisions/0005-layouts-are-data.md)).
- **The scenery is recoloured, not remade.** Its geometry, its leaf shader and its instancing stay. Its materials take the night's palette, below.

### The look: the panel's railway before dawn

The scene is the panel's companion, so it shares the panel's palette and its rule that colour means something ([0030](decisions/0030-the-scene-is-the-panels-railway-before-dawn.md)):

- **The blue hour before dawn,** fixed, whatever the railway's clock says. The timetable starts at 07:00, which is before sunrise in a British winter. A low, cool sky light and a faint moon for the key, so there's still a shadow to read the board by, and Little Railway's warm sun is gone.
- **The world is the panel's greys.** Ground, trees, buildings and track take desaturated blue-greys from `--bg`, `--desk`, `--rule` and `--track` in `site/src/tokens.css`, a little lighter so form still reads in the dark, and Little Railway's colour grade is retuned to match. Nothing in the scenery is saturated.
- **Light is signalling, and a little life.** What glows is what the railway says: each signal's lamp in `--proceed` or `--danger`, each unit's white headlights ahead and red tail lights behind, an emergency stop's sparks. The one warm note is life beside the line, the lit windows of houses and the station's lamps, kept dim so they never compete with a signal.
- **Bloom carries the glow,** from Little Railway's chain, tuned so a lamp reads from across the board without washing out. Lamps are emissive, not real lights, and only a few real lights light the ground: the station's and the units' headlights, capped (T5).
- **The overlay is the panel's colours on the track bed,** which read well on a dark board: white for locked, red for occupied, amber for unknown, `--suspect` and `--lie` for milestone 5's.
- **The tilt-shift and the ambient occlusion stay,** so the board still looks like a model you could lean over.

Every colour the scene uses is a token, named in `tokens.css` or derived from one there in `render/`, so a change to the panel's palette moves the scene's with it.

### The 3D track as data

A layout may have a `scene` block. Without one, a layout has no scene, and the page says so where the scene would be.

```jsonc
"scene": {
  "metresPerUnit": 8.5,            // the scene's scale: one unit of the board is this much track
  "areas": {
    "junction": {
      "board": [168, 61],          // its width and depth, in units
      "seed": 7,                   // for placing its scenery
      "joints": {                  // where each joint of the area sits on the board, and the track's heading there
        "J_J1": { "at": [-50, 20], "heading": 90 }
      },
      "sections": {                // corners between a section's joints, rounded with tangent arcs, as Little Railway's are
        "J_T5": { "via": [[10, 20, 8], [18, 12, 8]] }
      }
    }
  }
}
```

- **A section's 3D path** runs from its first joint to its second, through its `via` corners, each rounded with a tangent arc of the radius given. A section with no `via` is a straight, or a single curve where its joints' headings differ.
- **Headings are compass bearings,** in degrees: 0 toward the top of the board, 90 to the east. A heading names a line, so a section may leave a joint along it or the opposite way. A `via` corner is `[x, y, radius]`.
- **Joints sit where both areas can see them.** A joint at a fringe, shared with a neighbour's section, sits at the edge of the area's board, and gets a portal there. So does a joint at the edge of the layout. The neighbour's board has the same joint at its own edge.
- **Checked at load,** in `src/layout/scene.ts`, with messages naming what broke:
  - every section and joint of an area is placed, and nothing that isn't in the area
  - at a plain joint, the two sections meet with the same heading, within 1°
  - at points, the toe and the normal leg run on straight, and the reverse leg leaves within the turnout's angle
  - each section's 3D length is within 15% of its length in metres over `metresPerUnit`, so a train isn't drawn much longer or shorter than its share of the section
  - the track stays on the board, and no two sections come closer than a track's width except at a joint or a crossing
- `npm run schema` regenerates the JSON Schema, and the dev view draws an area's track plan beside its schematic, so a board can be laid out by eye.

At the starting scale, 8.5 m to a unit, a 120 m train is about 14 units, the length of Little Railway's train of five vehicles, a unit's 23 m car is about 2.7 units, as Little Railway's coaches are, and an area's 4 km or so of track is about 470 units, twice Little Railway's two loops. That folds onto a board about twice Little Railway's 58 × 45 table, which is the roadmap's guess. T1's measurement confirmed the scale and the board's size, as long as the board draws no more triangles than Little Railway's table ("Keeping the frame rate"). A smaller board would fold the track tighter without saving anything, since the cost is in what's on the board, not its area.

### What the scene draws, and from what

The scene draws the railway as the plant has it. The panel draws what the interlocking believes, beside the truth ([0017](decisions/0017-the-panel-is-drawn-from-what-the-railway-recorded.md)), and the scene is the truth up close ([0029](decisions/0029-the-scene-draws-the-plant-from-the-views.md)):

| In the view | In the scene |
| --- | --- |
| A train's sections, its head's offset and direction, its speed | Its cars placed along the track, its wheels turning, headlights at the end its head is, tail lights at the other |
| A train under an emergency stop | Sparks at its wheels until it stands |
| Points' `lying`: normal, reverse or moving | The blades against the stock rail for the leg they lie for, or moving between them |
| A signal's `lamp` | The lamp on its mast, beside the track on the driver's side, at its joint |
| A section's `obstruction` | Something on the line at that distance: a fallen tree, from Little Railway's trees |
| An incident | Where it happened, with the clock stopped there, as on the panel (milestone 3, T7) |
| What the interlocking believes: `indication`, `suspect`, `lockedBy`, a points' `detected` | Only with the overlay on: the track bed tinted with the panel's colours, from `site/src/tokens.css` |

So a points detector that lies shows its blades where they really lie, and a track circuit that lies shows the train it hides. With the overlay on, a hidden train sits on track tinted as believed clear, white where a route has it locked and never red, which is the gap the cross-checks close (milestone 5).

**The adapter** is `sceneOf(track, feed, at)` in `model/`: a pure function from the sampled track, a feed of the last two views and what it remembers of moving points, and the railway time to draw at, to plain values for each train's cars (position, heading and the section each is on), each set of points' blade position from 0 to 1, each lamp, each obstruction and each incident. `feedOn` adds a view to the feed, and `drawAt` says what time to draw at. `render/` applies them. A component test can hand it views, as the panel's tests do ([0029](decisions/0029-the-scene-draws-the-plant-from-the-views.md)).

**Placing a train.** A view gives the train's sections from tail to head, how far its head is along its head's section, and, from T4, its length. Each section's 3D path is mapped onto its length in metres, by fraction, so a point 100 m into a 400 m section is a quarter of the way along its path. The head and the tail are placed exactly, in the sections the plant has them in. The cars are spaced evenly between them, with couplings that give a little, since a section's scale may be up to 15% off the area's. So every car is drawn on a section the train is really on.

**Moving smoothly.** The plant moves trains once a tick, 100 ms of railway time, which is 400 ms of real time at ¼× and 25 ms at 4×. The scene draws each frame at the railway time of the latest view less one tick, and places each train between where the two views either side of that time have it, by distance along its track. It never draws a train further on than the plant has had it, so a train that stops at a signal is never drawn past it. Views that aren't a tick or two apart, after a scrub on the timeline or a jump in a replay, are drawn as they are, with no interpolation.

**Points while moving.** The view says only that points are moving. The scene starts the blades moving when it first sees `moving`, from where they last lay, at the rate of the plant's slowest motor, 5 s, so they're never drawn home before the plant has them there, and settles them wherever the next view has them lying. A throw the view still calls moving holds short of the far side until the view says where they lie. Points whose motor sticks (`pointsStuck`) never move in the plant, so the view never says they're moving, and they're drawn where they lie, though a route wants them thrown (T4).

**Fast railways.** At 16× and above, a train crosses a section in a second or two. The scene draws it, but stops turning its wheels, which would strobe.

### Trains: modern multiple units

Every timetabled train is a multiple unit: a fixed set of cars with a cab at each end, which is what the timetable's trains already are. They turn round in a platform by the driver changing ends, as network-hour has them do, which a steam engine couldn't without running round its train.

- **Built in code,** in Little Railway's way, with no models or texture files: a driving car at each end, with its cab's windscreen and a sloped nose, and plain cars between, with doors, windows and bogies. Diesel units, so the board needs no overhead line (open question 7).
- **A train's cars come from its length:** 23 m cars, enough to fill it at the area's scale, so the 120 m trains are five cars and the 160 m ones seven.
- **A livery from the panel's `--train` blue,** with a band of `--authority` along the windows, so a visitor can tell a train in the scene is the box on the panel. Which train is which is said by its headcode, in the destination display over each windscreen, as the panel labels it.
- **Lights from its direction.** Two white headlights at the end the view's direction says is ahead, and two red tail lights at the other. When a train turns round, they change ends. Its windows are lit, dimly, from inside.
- **The emergency stop** shows sparks from its wheels while it brakes at its emergency rate ([0025](decisions/0025-the-emergency-stop.md)), from Little Railway's sparks.
- **The same every time:** a train's cars and their details are picked from its id with a seed, so it looks the same in every area and in every replay.

### Keeping the frame rate

Little Railway runs two trains on a 58 × 45 table, with smoke simulated per puff on the CPU, a 4096² shadow map over the table, half-resolution ambient occlusion, tilt-shift depth of field and bloom, and it steps its resolution down below about 26 fps. The units have no smoke, which takes away its biggest cost per train. T1 measured the rest on an Apple M5 Pro ([0007](decisions/0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)). The frame is bound by the GPU's geometry: Little Railway's table is 3.1 million triangles, drawn three times a frame, for the shadow map, the screen and the ambient occlusion's normals. As it is, it runs at 49.5 fps at 1600 × 900 and 60 fps in the space under the panel. Its table cloned to twice the area costs 9.5 ms more, and each steam train, at 267,000 triangles, about 1.25 ms. The night's emissive lamps cost nothing beyond bloom's 0.4 ms. So T5 holds:

- **Triangles are the budget.** A board draws no more triangles than Little Railway's table, about 3.1 million with its units, and no more of them cast shadows than its 2.6 million. A board twice its area places its scenery at about half Little Railway's density, and the trees' instanced leaves, 1.7 million of the table's triangles, are the first place to save. A unit is built plainly, a few meshes a car once baked and no more than 50,000 triangles a train, a fifth of a steam train's, so four of them cost what one steam train did. `measure:scene` reports the board's triangles and draw calls beside its frame rate.
- **Lights that glow without lighting.** Every lamp, headlight and window is emissive and bloomed, at no cost per light: from 32 lamps to 80, bloom cost the same. Real lights that light the ground are capped at four on the board at once, nearest the camera first, since each costs 0.3 to 0.6 ms at this size.
- **Shadows that stay sharp:** the shadow camera fitted to the part of the board in view, not the whole board, or cascaded if fitting isn't enough. The shadow map is the largest part of the frame, 6 to 10 ms, and grows with the area its camera takes in, so fitting it to the view saves time as well as keeping shadows sharp. A moonlit board's shadows are soft, so this may cost less than Little Railway's sun did.
- **The budget:** on an Apple M5 Pro, with the panel and the scene both drawing at 4×, the scene holds 50 fps or more at its default size with full post-processing, and no animation frame takes 50 ms or more. Its default size is the space under the panel, full width, which T1 took as 1600 × 560 CSS px at a device scale of 2. At a full 1600 × 900, Little Railway as it is falls just short. At 256×, the worker still keeps up with the speed asked, since the scene's work is on the main thread and the railway's in the worker ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)).
- **CI has no GPU.** Chromium there draws WebGL in software, so the scene's e2e tests check what it drew through the adapter's values, at a low quality setting, and never time its frames. The frame budget with the scene open is measured locally, with `npm run measure:scene`, as `measure:rate` is, and recorded in 0008. `e2e/frames.spec.ts` keeps measuring the panel and Backstage on CI with the scene closed.
- **Building a board** bakes its static geometry, as Little Railway does at load. T5 measures what it costs, and keeps a board once built, if memory allows, so moving back to an area is instant.

### The scene on the site

- **Under the panel,** full width, as Backstage is ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)). The network is wide and short, so the panel keeps its height. With Backstage open, the two share the space under the panel as tabs, "Scene" and "Backstage".
- **Picking an area.** A click on an area's name on the panel moves the camera to that area's board, as it already selects the area in Backstage. The area in view is marked on the panel's margin.
- **The camera** walks around the board and tilts, with the arrow keys as Little Railway's does while the scene has the focus, and by dragging. `+` and `−`, a pinch, or a wheel with Ctrl held move it nearer and further, never further than the whole board, since the board is dark and should fill the frame, and `0` shows the whole board again. A plain wheel scrolls the page. It never takes the panel's keys.
- **Following a train.** "Follow" in a train's popover on the panel keeps the camera on the train, and when it leaves the board through a portal, moves to the next area's board and picks it up coming out of its portal. A train that leaves the railway ends the follow.
- **The overlay** is off by default, since the panel is where belief is read ([0007](decisions/0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)), and a switch turns it on.
- **Hovering** a train, signal or points in the scene, and from T7, which draws them, an obstruction, says in words what's there, with the panel's words from `site/src/panel/words.ts`. A click on a train selects it, on the panel and in Backstage, as a click on the panel does. Nothing in the scene sets a route or makes a fault.
- **Without WebGL,** or if the scene fails to start, the space under the panel says so, and the panel works as before.
- **Reduced motion.** With `prefers-reduced-motion`, the camera cuts between boards instead of flying, and the trees stay still.
- **PostHog** gets `scene_area_viewed`, with the area, and `train_followed`, naming only areas.

### Replays, the timeline and incidents

The scene draws whatever view the panel draws, live, from the timeline, or from a replay, so the three need nothing of their own ([0020](decisions/0020-a-run-is-drawn-from-its-history.md)):

- **Scrubbing the timeline** draws the scene at that moment, read only, with no interpolation between scrubbed views.
- **A replay line or a recorded run** plays in both views, and the scene opens on the area of the run's violation, if it has one, with the camera on where it happened. From there the visitor moves it as ever.
- **An incident** is drawn where the plant recorded it, and the clock stops there, as on the panel: two trains in one section stand where they met, their cars buckled at the joint and their lights flashing; points that moved under a train have its car tipped off the rails; a train that ran through points set against it is drawn on them, its first car askew.
- **Something on the line** is a tree, fallen across the track where the plant has it. Nothing in the live demo should ever show an incident, so a struck one is seen in `/hunt/`'s runs. No recorded run has the others.

### Little Railway as a layout

`layouts/little-railway.json` is Little Railway's two loops, its diamond and its station, as one area, with signals either side of the diamond and at the station, and its scene block puts the loops where Little Railway has them. Its board is Little Railway's own table, with its bridge. `timetables/little-railway.json` runs its two trains round their loops for ever, calling at the station.

- **The loops have no edge,** so no train leaves the railway, and a timetable that repeats must leave it empty (milestone 3, "A timetable that repeats"). T8 finds what the timetable needs to say a working that runs round a loop, and adds the least that does, recorded in 0005 (open question 4).
- **The bridge** is two sections that cross with no joint between them, at different heights. The schematic draws them crossing, and the scene block gives the higher one its height, as a fourth number on a `via` corner, after its position and radius.
- **`/little-railway/`** runs it with the panel and the scene, the same page as `/` on another layout, from the worker's `start` with the layout named. The how-it-works page links to it.

## Tasks

Do these in order. Each one ends with passing tests.

| Task | Status | Commit |
| --- | --- | --- |
| T1. How much room Little Railway's rendering has | Done | e954da3 |
| T2. The scene's code, moved here, and the look | Done | 0c9d9e2 |
| T3. The 3D track as data | Done | c2feb3e |
| T4. From a view to the scene | Done | 9514aec |
| T5. Trains on the board, and the frame rate | Done | a04fe58 |
| T6. The scene beside the panel | Done | 3abcd60 |
| T7. Replays, the timeline and incidents | Done | 1ca7b07 |
| T8. Little Railway as a layout | Done | 7132367 |
| T9. The site | Done | 0417f63 |

### T1. How much room Little Railway's rendering has

The roadmap's measurement, before anything is built on it. Done in a scratch copy of `tiny-trains`, not committed there, and recorded here. Since the units have no smoke, the trains are measured without it, and the night's lights are what's added.

- Add trains to Little Railway: two, four and eight, on lengthened loops, with smoke off
- Double the board's area, with the shadow camera over it, and measure again
- Measure each by day, as it is, and with a rough night: the sun swapped for a dim cool key, a few dozen emissive lamps bloomed, and four real lights
- Record the numbers in 0007, with the machine, the browser and how they were taken

**Done when:**

- [x] 0007's evidence has frame rates on an Apple M5 Pro for two, four and eight trains, on Little Railway's board and on one twice its area, by day and by the rough night, and the frame time each part of the post-processing takes.
- [x] This spec's caps in "Keeping the frame rate", and the starting scale and board size in "The 3D track as data", are confirmed or changed from them, and "Changes from the roadmap" says which.

### T2. The scene's code, moved here, and the look

- `three` as a dependency, at `tiny-trains`'s version
- `site/src/scene/render/`: the renderer, post-processing, trees, scenery, animals and sparks from `tiny-trains`, with its simulation, its track loops, its locomotives and rolling stock, its smoke and its globals left behind, passing lint, Prettier and strict TypeScript
- The look: the blue hour's light, the scenery's materials from the panel's tokens, lit windows, bloom and the colour grade retuned
- `site/src/scene/Scene.tsx`, loaded after the panel's first render, drawing a board with no track, from a seed
- The fences for `scene/model/` and `scene/render/`, with a planted import for each in `test/lint-fences.test.ts`
- Decision records 0027 and 0030, Proposed

The station and the signal box move with the track, in T3, and the water tower stays behind with the steam. The camera's controls are T6's: until then it drifts slowly over the board. `?scene-quality=low` draws the scene lightly, for software WebGL, and `?scene-test` gives the tests a probe to build and drop boards and read what it drew.

**Done when** tests cover:

- [x] In Chromium, the built page draws the panel first, then loads the scene's chunk, and the scene draws a board.
- [x] The page's main chunk holds no Three.js, and the scene is a chunk of its own.
- [x] Building and disposing a board ten times leaves no WebGL resources behind, by the renderer's own counts.
- [x] A board drawn from the same seed, paused, gives the same picture twice.
- [x] Every colour `render/` uses is a token from `tokens.css`, or derived from one in a single file, which a test reads.
- [x] A screenshot of the board beside the panel is in 0030, and the board's buildings, trees and fields can be told apart in it.

### T3. The 3D track as data

- `src/layout/schema.ts`: the `scene` block. `npm run schema`
- `src/layout/scene.ts`: each section's 3D path, sampled, and the checks
- `site/src/scene/render/`: the track, turnouts with blades and a frog, the diamond, buffer stops, signals' masts and portals, drawn from the sampled track
- `layouts/network.json`: a scene block for each of the three areas, laid out with the dev view
- The worker sends the sampled track in `ready`
- Decision record 0028, Proposed. Update 0005

**Done when** tests cover:

- [x] Each check refuses a layout that breaks it, with a message naming the section or joint.
- [x] Every section of the network's three areas has a 3D path, its length within 15% of its metres at the area's scale, and every joint is met at the heading both its sections have there.
- [x] A fringe joint sits at the edge of both its areas' boards, with a portal on each.
- [x] A layout with no scene block loads as before, and the page says there's no scene for it.
- [x] In Chromium, each area's board draws its whole track.

### T4. From a view to the scene

- `site/src/scene/model/`: `sceneOf`, placing each train's cars, interpolation, points' blades, lamps, obstructions and incidents
- `render/` draws what it gives: trains as boxes still, with their lights, the blades, the lamps
- Decision record 0029, Proposed

`model/` places obstructions and incidents too, and T7 draws them. A train's length joins the view, since its tail can't be placed without it.

**Done when** tests cover, in Node, on views from a run of network-hour:

- [x] At every frame of a run, drawn at every speed, each car of each train is on a section the view has the train on, and the head is never further along its track than the latest view puts it.
- [x] A train's headlights are at its head and its tail lights at its tail, and they change ends when it turns round in a platform.
- [x] A train standing at a signal at danger is drawn standing short of the signal's joint, at every frame while it stands.
- [x] Interpolated between two views a tick apart, a train's head moves monotonically along its track, through points and over a fringe.
- [x] Points thrown by a route are drawn moving and then settled for the leg they lie for, and points that stick stay where they lie. A stuck motor never moves points in the plant, so they never stick mid-throw. A throw still moving holds short of the far side.
- [x] Views a scrub apart are drawn as they are.
- [x] A view with a lie in it draws the train the lie hides where the plant has it.

### T5. Trains on the board, and the frame rate

- The units: driving cars and plain cars from a train's length and id, the livery, the destination display, lit windows, headlights and tail lights, wheels from speed, and the emergency stop's sparks
- Real lights capped at four, shadows fitted to the view, each board's triangles within Little Railway's table's, and the board kept once built
- `npm run measure:scene`, and the budget in 0008

**Done when:**

- [x] A train's cars are the same each time it appears, in each area, live and in a replay, and its destination display shows its headcode.
- [x] Paused, every train stands still, with its wheels still.
- [x] `measure:scene` on an Apple M5 Pro, at 4× with the panel and the scene drawing the busiest area, gives 50 fps or more and no frame of 50 ms or more, and at 256× the worker keeps the speed asked. 0008 has the numbers.
- [x] Moving to an area already built takes no frame of 50 ms or more, and building one is measured.
- [x] Each area's board, its units included, draws no more triangles than Little Railway's table, and casts shadows from no more, by `measure:scene`'s count.

### T6. The scene beside the panel

- The scene under the panel, its tabs with Backstage, and the area in view marked on the panel
- Picking an area from the panel, the camera, following a train, the overlay, hovering and selecting, reduced motion, and no WebGL
- `scene_area_viewed` and `train_followed`

**Done when** tests cover, in Chromium on the built site:

- [x] A click on an area's name on the panel puts that area's board in view.
- [x] A train held at a red signal is held in both views: the panel draws it at the signal, and the scene's values put it short of the signal's joint.
- [x] A followed train leaves one board through its portal and is picked up on the next.
- [x] A lie made from the panel draws the hidden train in the scene, and with the overlay on, its section is tinted as believed clear: white where it's locked, never red.
- [x] With the scene open and moved about, the run's plant record is the same as with it closed, for the same seed and script.
- [x] Without WebGL, the page says so under the panel, and the panel works.

### T7. Replays, the timeline and incidents

- Drawing incidents and obstructions in the scene, where T4's adapter places them, an obstruction's words on hovering it, and the scene on the run's violation
- The timeline, replay lines and recorded runs in both views

**Done when** tests cover:

- [x] Scrubbing the timeline draws the scene at the moment scrubbed to, read only.
- [x] A replay line plays in both views, and stops in both where it went wrong.
- [x] Each recorded run on `/hunt/` that ends in a collision ends with the scene on its area, the train standing at what it struck. Two trains that met, on the real plant with trains driven by hand, stand where they met, buckled there with their lights flashing.
- [x] Points moved under a train, on the real plant with the train driven by hand, draw its car off the rails, where the plant recorded it.

### T8. Little Railway as a layout

- `layouts/little-railway.json`, with its scene block and the bridge's height
- What the timetable needs for workings round a loop, and `timetables/little-railway.json`. Update 0005
- `/little-railway/` on the site

**Done when** tests cover:

- [x] The layout loads, its routes are derived, and its conflict table says the routes over the diamond conflict.
- [x] Its two trains run round for six hours of railway time, calling at the station, with no incident, and the hunt's `--seeds 1..100` on it fails none. On the `all` mix, in both modes: what the other mixes find is open question 11.
- [x] In Chromium, `/little-railway/` draws the panel and the scene, and its trains wait their turn at the diamond in both.

### T9. The site

- The README and the how-it-works page: a paragraph on the close-up, a screenshot, and the new commands
- Deploy, and the live e2e suite
- Records 0027 to 0030 move to Accepted with their evidence, and 0007 with the close-up proved

**Done when:**

- [x] On `signalbox.kylewillett.com`, the outcome works as written, and `/little-railway/` runs.
- [x] `npm run test:e2e:live` passes against the deployed site.
- [x] PostHog records `scene_area_viewed`, and still loads after the first render.
- [x] The README's commands work as written, `measure:scene` among them.

**As built:**

- **The README and the how-it-works page** gain the close-up, with one picture for both, drawn by `npm run shot:scene`: 1T01 standing on track the junction believes clear. It's in `site/src/how-it-works/`, not `site/public/`, so the build hashes its name, since the deploy caches it for a year. `test/site/how-it-works.test.ts` checks the section and `e2e/phone.spec.ts` that the picture fits a phone.
- **`measure:scene` measures Little Railway too,** since T7 and T8 had changed what draws the track and the trains. Every board holds the budget, Little Railway's at 108 fps (0008).
- **Deployed and checked live** (2026-12-22), from 7f02233: `npm run test:e2e:live` passed, 139 tests, with the 8 that read the local build's chunks skipped. The README's commands ran as written: the examples, the schema, the replay line, both servers, `measure:scene`, `shot:scene`, 1,000 seeds of `all` and of `lies` on the network and 100 of `all` on Little Railway, none failing a seed.
- **PostHog,** in a browser not under automation: `scene_area_viewed` was sent for the junction as the page opened and for the terminus as it was picked, by PostHog's own debug log, and each request was answered 200. Its chunk was asked for at 348 ms, after DOMContentLoaded at 136 ms, with the first paint stamped at 356 ms, as milestone 3's T9 found and explains.
- **Two tests raced the railway,** and the site was right each time. On CI, `e2e/faults.spec.ts` looked for a failed track circuit at the top of the log, after the area had logged that its axle counter disagreed. It now looks anywhere in the log. `e2e/scene.spec.ts` waited at 16× for a train on the junction and then read the board, by when it could have left. Reading both in one call wasn't enough: on CI a frame drawn in software can take longer than a train takes to cross. It now pauses the railway with 2W00 on the junction before the scene loads, as `e2e/beside.spec.ts` does.
- **What the hunt finds on Little Railway** (open question 11) isn't fixed. The README says so, and it's in milestone 7's scope.

## Definition of done

- [x] T1 to T9 are complete.
- [x] `npm run lint`, `typecheck`, `test`, `coverage`, `build` and `test:e2e` all pass, locally and in CI, with the short hunt.
- [x] Line coverage is at least 90% for `src/`.
- [x] `src/` builds with no Node or DOM types, imports no Node built-ins and no Three.js, and reads no time or chance except through what it's handed.
- [x] The page imports only types from `signal-box`, and only `site/src/scene/render/` imports `three`.
- [x] The scene's frame budget holds on an Apple M5 Pro, with the numbers in 0008.
- [x] Records 0027 to 0030 are written and Accepted, and 0007 is updated with the close-up.

## Decision records

| Record | Proved by |
| --- | --- |
| 0027. The scene's code lives here, moved from `tiny-trains` without its simulation, its steam or its smoke, and the scene only watches | T2 and T6 |
| 0028. The scene is a board per area, laid out as data in the layout, checked against the sections' lengths, with portals at the fringe | T3 |
| 0029. The scene draws the plant from the views, by a pure adapter, interpolating between the plant's ticks and never ahead of them; belief is an overlay | T4 and T6 |
| 0030. The scene is the panel's railway before dawn: Little Railway's assets in the panel's palette, where only signalling and life beside the line give light, with modern multiple units | T2 and T5 |

Updates: 0005 (the `scene` block; workings round a loop), 0011 (a route a train has left behind leaves its authority), 0014 (turns at a conflict), 0021 (the hunt on another railway), 0007 (T1's measurement, and the close-up proved), 0008 (the scene on the main thread, its frame budget, and the space under the panel shared with Backstage), 0017 (the scene drawn from the same views), 0020 (replays play in both views).

## Open questions

1. **Laying out three boards by hand.** Each area's scene block is placed joint by joint, which for 15 or 16 sections with points and a diamond is a morning's work with the dev view, and easy to get wrong. If T3 finds it slow, a tool that proposes a board from the schematic, folding long straights and evening out the scale, is worth building in `dev/`, never in the layout's loading.
2. **Train lengths at the scene's scale.** A 120 m train at 8.5 m to a unit is about 14 units, Little Railway's length, in five cars. The 160 m trains are about 19, in seven, longer than any of Little Railway's. If they look wrong, or crowd the platforms, the scale changes before the boards are laid out, which is why T1 comes first.
3. **The scene in a worker.** Three.js can render to an `OffscreenCanvas` in a worker, which would take the scene off the panel's thread. Little Railway's code makes canvas textures with `document`, and reads the window's size, so it would need more changing to move. Only if T5's budget fails on the main thread. T1 found Little Railway's frame bound by the GPU, with the main thread slowed 2× changing nothing, so a worker would keep the scene's frames off the panel's thread but not make them faster. T5's budget holds on the main thread ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)), so the scene stays there.
4. **Workings round a loop.** Every timetable so far runs trains that leave the railway at an edge, and a repeating one must leave it empty. Little Railway's trains never leave. The least that might do is a working whose calls repeat, `"laps"`, with the dispatcher setting each lap's routes as it sets a working's now. T8 decides, and if it's more than that, Little Railway's layout waits. **Answered in T8:** `"laps": true` on a working, for ever, and little more: the dispatcher makes each lap's calls again, and gives trains that lap turns at a conflict, since in timetable order the first would take the diamond on every lap ([0005](decisions/0005-layouts-are-data.md), [0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)).
5. **What the overlay costs.** Tinting the track bed by belief means a material per state per section, or a texture written each view. If either costs much in T5's budget, the overlay draws only what differs from the truth: a section believed clear with a train on it, and a suspect one. **Answered in T6:** it costs nothing that shows. The boards share one flat material for each colour, and a section's strip swaps one for another, so the overlay draws everything. Following a train with it on runs at 172 fps or more on an M5 Pro ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)).
6. **Phones and tablets.** Milestone 3's open question 7 asked whether a read-only close-up could be the phone's view. Little Railway's post-processing is heavy for a phone's GPU, and the panel's notice is the floor. Not planned here. If T1 finds a low setting that holds 30 fps on a recent phone, it's worth a look after the milestone. T1 found the frame bound by geometry, which a lower resolution barely helps: at 320 × 180, Little Railway's table still takes 11 ms on an M5 Pro. So a phone's setting would need a lighter board, not a smaller picture.
7. **Diesel or electric.** Electric units would need an overhead line: masts and wires over every track, a lot of thin geometry that shimmers under tilt-shift and costs frame time, and that hides the track from above. So the units are diesel. If the boards look bare without it, masts alone along the main line are the cheaper half.
8. **A fixed hour, or the railway's clock.** The scene's light is fixed at the blue hour. The railway's clock runs from 07:00 for up to 100 hours, so the light could follow it, from dawn to day to dusk. That would put Little Railway's sunlit look back for most of a long visit, against the panel's palette, and cost a lighting setup per hour of the day. Not planned. Worth a look after the milestone, if dawn breaking over the board would be worth having.
9. **Steam on Little Railway's layout.** `/little-railway/` runs units too, for one look across the site. Its steam engines could come back for that layout alone, smoke and all, as a nod to where the scene came from, at the cost of keeping the locomotives and the smoke in the code. Not planned.
10. **A frame of about 95 ms at 256×.** `measure:scene` finds one in 15 s at 256×, at moments of the timetable, about four in 30 s, in the scene's render call, with no shader compiled, no geometry new to the board and nothing new on the GPU by the renderer's counts. T4's scene had one too. At 4× they come 64 times less often and none fell in T5's watches, so the budget holds as written, but a visitor at top speed would feel the odd stutter. T6, which puts the scene under the panel to stay, finds what it is, starting with a GPU trace of the frame. **Answered in T6:** it was a shader after all, compiled again when a train came on to an empty railway, or drawn for the first time long after its board was built. Every shader a board can use is now compiled with it and kept, and three runs at 256× had no frame over 27 ms ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)).
11. **What the other mixes find on Little Railway.** **Carried to milestone 7** (T9), and **answered in its T1**: nine bugs' worth of causes, not four, and one stated limit, `heavy` 18, in [0026](decisions/0026-the-hunt-for-wrong-side-failures.md). The `all` mix fails none of seeds 1 to 100, in either mode, nor does `nodes` or `railway`, nor `network` in contract mode. `network` in chaos mode, `heavy` and `lies` fail 10 seeds between them, none of them two trains meeting, and none on the network's layout. Their causes, from their histories:
    - **A train strikes something on the line** (`heavy` 18). A tree lay in BT6, and a lie then read BT6 clear over it. The area suspected BT6 of holding b1, and b1's report, from elsewhere, cleared the suspicion. b1 was let run on, and struck the tree 34 s later. A lie over an obstruction is a stated limit, so `beyond.ts` may only have missed it, with a second fault on the same track circuit; or the report shouldn't have cleared BT6.
    - **A lie isn't noticed under a train the area has forgotten** (`heavy` 32, 34, 57 and 75, and 24 in chaos; `lies` 37 in both). Mostly a train stands where its authority lapsed, its radio cut, and a track circuit then reads clear over it. Whether each is a gap in the area's checks or a stated limit `beyond.ts` doesn't recognise on a loop isn't settled.
    - **The diamond's other half stays suspect** (`network` 35 in chaos, `heavy` 30). An area that lost its indications with b1 on the diamond takes AT2's going clear for a second train vanishing, and suspects all of loop A. A report clears BT2, but nothing clears AT2, and a1, the only train that could sweep the loop, is held by it.
    - **A train is refused by its own lock** (`lies` 1 in both). a1's authority lapsed, and AT5 and AT6 stayed locked for where it might have run. It came round to the station again, and its next route was refused for those locks, for good.
