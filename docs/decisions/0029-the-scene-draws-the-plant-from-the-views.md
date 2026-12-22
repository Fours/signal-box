# 0029. The scene draws the plant from the views, by a pure adapter, interpolating between the plant's ticks and never ahead of them; belief is an overlay

- **Status:** Accepted
- **Date:** 2026-12-21
- **Milestone:** 6

## Context

The scene is the railway up close, as it really is ([0007](0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)), beside a panel drawn from what the railway recorded ([0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). It has to show where every train is, which way its points lie and what its lamps show. It must never disagree with the panel about any of these, including in replays and from milestone 7's real cluster. The plant moves trains once a tick, every 100 ms of railway time. At ¼× that's 400 ms of real time, so a train drawn where each view puts it would jump. Little Railway had a simulation of its own to draw from, and Signal Box's scene must have none ([0027](0027-the-scenes-code-lives-here.md)).

## Decision

The scene draws the plant's truth from the views the panel draws, through one pure function in `site/src/scene/model/`. `render/` applies what that function returns and keeps nothing about the railway of its own.

- **The adapter** is `sceneOf(track, feed, at)`. It takes the boards' sampled track, the feed and a railway time to draw at. The feed is the last two views, with the page's real time each arrived at, and what the scene remembers of points it saw moving. It returns plain values:
  - each train's cars, each with a point, a heading, its section and its board
  - where its headlights and tail lights are
  - each set of points' blades, from 0 to 1
  - each signal's lamp
  - each obstruction and each incident, placed on their boards

  `feedOn(feed, view, real)` adds a view to the feed. `drawAt(feed, real)` says what time to draw at. All three are pure and run in Node, so a test hands them views from a real run, as the panel's tests do.
- **The truth, never belief.** It reads the plant's side of a view: a train's sections, its offset, its length, its speed, a points' `lying` and a signal's `lamp`. It never reads `indication`, `detected` or `suspect`. So a lie shows what it hides: a train on a section its track circuit says is clear is drawn there. Belief is an overlay, off by default.
- **The overlay** (T6) is a second function, `beliefOf(feed, at)`, from the same view `sceneOf` draws, so the two are always of one moment. It tints each section as the panel lights it, by the panel's own `sectionLight`: grey for clear, white for locked, red for occupied, amber for unknown, and the suspect colour over any of them. A section where a lie hides something also has a line in the lie's colour down each side of its track. So a train a lie hides stands on track tinted as believed clear, which ahead of a train is nearly always white, since a route has it locked, and never red.
- **Placing a train.**
  - The view gives a train's sections from tail to head, and its head's offset and direction in the last one. Its length is in the view from T4.
  - Each section before the head's is run toward the joint it shares with the next.
  - Each section's metres are mapped onto its path by fraction. The head is placed exactly, and the tail exactly a length behind it, so both are in sections the plant has them in.
  - Its cars, one per 23 m, are spaced evenly between them in board units, with a 0.15-unit gap. Each car is the chord between its own two ends.
  - A distance past either end of the track runs on straight. The part of a train through a portal is off the board, never squashed onto it, and its lights there aren't drawn.
- **Moving smoothly, never ahead.**
  - Each frame draws at the latest view's time less one tick, moving on at the view's speed with real time, and held between the previous view's time and the latest's.
  - A train is placed at that time between where the two views have it, by distance along the track the two share: the earlier view's sections, then what the later has beyond them.
  - Every frame draws at or after the previous view's time, and the frame before it drew at or before that time. So drawn time only moves on, and no train is drawn further on than the latest view has it.
  - A train is drawn as the latest view has it when:
    - the two views are more than two ticks apart, as after a scrub on the timeline or a jump in a replay
    - the later view is behind the earlier one
    - the train turned round
    - its tracks in the two views don't join
  - At 16× and above a view lands every frame, more than two ticks on, so each is drawn as it is.
- **Points.** A view says only that points are moving. The scene starts their blades the first time it sees them moving, from where they last lay, over 5 s of railway time, the plant's slowest motor, so it never draws them home before the plant has them there. A throw the view still calls moving holds at 90%, short of the far stock rail, until a view says where they lie. Points first seen moving, after a jump or when the scene opens, are drawn halfway.
- **Everything else** comes from the view at or before the drawn time: lamps, blades, obstructions and incidents. So a lamp changes when the drawn train reaches the moment it changed.
- **Incidents** are placed where the plant recorded them:
  - a collision at the meeting point between the two trains' nearest ends
  - points moved under a train, a run-through or a derailment at the points
  - an obstruction struck at the obstruction
  - a SPAD or an authority overrun at the train's head

- **Incidents are drawn as poses of the trains** (T7, `model/wreck.ts`), added to the values once the trains are placed, so `render/` still only applies them:
  - Two trains that met have the car at the joint swung 20° off its line and the next one 9° the other way, both trains to the same side, and their lights flash. A visitor who asks for less motion sees them lit.
  - The car nearest points that moved under its train is tipped 24° over, half a unit off its track. The plant doesn't stop the train, or say which it was, so it's the train on that section, for the 30 s of railway time the panel draws a violation for.
  - A train that ran through points, or was derailed by them, has its first car askew on them.
- **An obstruction is a fallen tree** (T7, `render/fallen.ts`) across its track. The view says only that something lies there. The pointer picks it, and reads it out in the panel's words.
- **A view that isn't live is drawn at its own moment** (T7), not a tick behind it. The timeline and a replay are the moment the page asked for, and their views have a speed of 0, so a tick behind would leave the scene a view behind the panel, short of where the replay stopped.
- **T4's drawing** (`render/trains.ts`): each car a box, two white headlights at the head and two red tail lights at the tail, all emissive. A signal's top lamp is lit for proceed and its bottom lamp for danger. The blades are swung by fraction. T5 builds the units on these boxes.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Draw each view as it is | A train jumps every tick, 400 ms apart at ¼× |
| Extrapolate from the latest view by the train's speed | It would draw a train past a signal it stops at, ahead of the plant |
| Interpolate in board units, or between board points | The two views' heads may be on different sections, even different boards across a fringe. Distance along the track is what moves on |
| A scene model of the railway, stepped each frame | That's a second simulation that could disagree with the plant, which is what 0027 left behind |
| Read the motor's run time from the plant | The view says only `moving`, and milestone 7's cluster sends the same views. The slowest motor's time never draws blades ahead |
| Put the railway's tick and motor time in the close-up | The page imports only types from `signal-box`. A Node test checks that the model's constants equal the plant's |
| One board's values at a time | Following a train (T6) needs to know which board each car is on. Placing every train costs little: eight trains, about 60 cars, a frame |

## Evidence

T4 proves the adapter in Node, on views from a live run of network-hour, a view a tick apart for 25 minutes of railway time. For each of ¼×, 1×, 4×, 16× and 256×, the run is drawn at 60 fps from the views a page would have had at that speed, up to 60,000 frames a speed (`test/scene/adapter.test.ts`):

- At every frame and every speed, each car is on a section one of the two views has its train on, and the head is never further along than the latest view has it, nor drawn back between views.
- At each turn round in a platform, the headlights are at the head and the tail lights at the tail, facing out, and they change ends, each within 0.2 units of where the other was.
- At every frame where a train stands with its head at a signal at danger, it's drawn in the signal's section, short of the joint by its offset's share of the section.
- Between views a tick apart, a head moves on monotonically through points and over a fringe onto the next board, from where the earlier view has it to where the later one does.
- A route's points are drawn at normal, then moving and never back, then lying reverse. Points with a stuck motor (`pointsStuck`) are never moving in the view, and are drawn where they lie, though a route wants them reverse. A throw still moving after twice the motor's longest time holds at 90%.
- Views out of order or far apart are drawn exactly as each would be on its own.
- With a track circuit lying clear on the single line, every view in which it hides a train draws that train's cars on its sections, some on the section that lies.
- Obstructions and each kind of incident are placed where the plant recorded them.

In Chromium (`e2e/scene.spec.ts`), the junction's board draws each train's cars on it, its lights, the blades and the lamps exactly as the adapter's values for that frame say.

T6 shows the scene beside the panel (`e2e/beside.spec.ts`), in Chromium:

- 1T01, held at L3 on the single line, is held in both. The panel draws it at the signal, and the scene draws its head on the same board, less than six units short of the signal's joint, with every car behind it, and in the same place a frame later.
- With J_T6's track circuit lying, 1T01's radio cut and the junction's node killed, which is the lie nothing catches ([0022](0022-any-one-lie-and-what-is-beyond.md)), the scene draws 1T01 standing on J_T6. With the overlay on, J_T6 is tinted white, for locked, with the lie marked, and every other section on the board is tinted as the panel lights it at that moment.
- `test/scene/look.test.ts`, in Node, holds the overlay to the panel's lights at every view of three minutes of network-hour.

T7 draws replays, the timeline and incidents:

- `test/scene/incidents.test.ts`, in Node, plays each of the twelve recorded runs that end in a collision to its violation. The view is that very moment, the train stands within 5 m of what it struck, and the scene opens on its area, looking at it. On histories from the real plant with trains driven by hand, two trains stand where they met, buckled there, and only the car over points that moved is off its rails.
- `e2e/incidents.spec.ts`, in Chromium: a scrub draws the scene at the moment scrubbed to, with the panel's trains and nothing to work; `/hunt/`'s line to paste stops both views at the same moment, played at 256× and at 4×; and `obstruction-struck` ends on the junction with the tree drawn, the train at it, and its words on hovering it.
- Milestone 6's T8, `test/scene/bridge.test.ts`: over Little Railway's bridge each car stands at the track's height and as steep as the track there, a train under it stays on the ground, and a pointer level with the deck picks the train on it, not the one below. The lights, the sparks, the overlay and the camera following a train go by the same height. `e2e/little-railway.spec.ts`, in Chromium: 2B01 held at signal 3 while 1A01 has the diamond is held there in the panel and in the scene.

## Consequences

- The scene can't disagree with the panel about where a train is, since both read the same view. Milestone 7's cluster, sending the same views, needs nothing new.
- The scene runs a tick, 100 ms of railway time, behind the panel's latest view. At 4× that's 25 ms of real time, less than two frames.
- A train's length is in `TrainView`, and in the samples a run's history keeps.
- Car spacing is in board units, so a train crossing sections drawn at different scales keeps its cars evenly spaced. Its couplings give by up to the 15% 0028 allows.
- The model's tick and motor time are copies of the plant's. If the plant's change, the Node test fails until the copies match.
