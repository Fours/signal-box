# Milestone 1: The interlocking in one process

Source: [roadmap](roadmap.md), Milestones → 1.

## Outcome

In one process, on virtual time, you can:

- load a layout from JSON, checked by its schema, and see the routes, overlaps and conflicts derived from it
- set a route from one signal to another, and watch its points move, get detected and lock, and its signal clear
- run a train through it, and watch the sections behind the train release one by one
- see a conflicting route refused while the first is set, with a reason, and set once the train has cleared
- cancel a route after its signal has cleared, and watch approach locking hold it until its timer runs out
- restart an area at any moment, and see it come back with the routes it had set, its signals at danger until fresh indications prove they may clear

Everything the interlocking learns comes from the plant's sensors, and everything it changes goes through the plant's controls. The plant records what really happened, and every test checks it for collisions, points moved under a train, run-throughs and signals passed at danger.

**Demo at the end:** `npm run example` runs the outcome on the double junction, on virtual time, with a narrated log: the route request, each points throw and detection, the signal clearing, the train's progress section by section, each release, the refused conflicting route and then the same route setting. `--restart-at 40s` restarts the area mid-run: the log shows every signal drop to danger, the routes come back from the journal, and the signal ahead of the train clear again once fresh indications arrive. `npm run dev` opens the rough SVG view on any built-in layout, with routes set by clicking an entrance signal and then an exit signal.

## Scope

In scope:

- The layout format: TypeScript types, a Zod schema, a generated JSON Schema for editors, and semantic checks
- Route, overlap and approach derivation from the track graph, hand-listed routes where derivation can't decide, and the conflict table
- Three built-in layouts: a double junction, a single line with a passing loop, and a small terminus, each one area
- The plant: sections and their track circuits, points with motors and detection, signals with lamps, trains with length and kinematics, a lineside driver, and a record of incidents
- The field: the message boundary between the plant and the control system, with cyclic indications and outputs
- The interlocking as a persistent Troupe actor per area: route setting and cancelling, route locking, points control, signal clearing, overlaps, approach locking with a timed release, sectional release, and refusals with reasons
- Fail-safe defaults on recovery and on stale indications
- Tests on Troupe's testkit, including a hand-checked table of conflicting route pairs per layout
- A rough SVG view for development, `npm run example`, decision records 0001 to 0010, and a README

Out of scope (later milestones):

| Item | Milestone |
| --- | --- |
| On-board computers, movement authority and its deadline | 2 |
| Handoff between areas, layouts joined into the demo network | 2 |
| The dispatcher, timetables, automatic route setting | 2 |
| Sharding areas and trains across nodes, the radio channel | 2 |
| Releasing approach locking when a train reports it has stopped | 2 |
| The signalling panel, the Web Worker, the demo site | 3 |
| Rehearsal, invariants as Rehearsal checks, railway faults | 4 |
| Wrong-side failures and cross-checks | 5 |
| Flank protection, multi-aspect signals, shunt and call-on routes | Not planned (open question 2) |

Design for these without building them. In particular:

- **The interlocking reaches the plant only through field messages,** so milestone 2 can put them on different nodes and milestone 4 can drop and delay them.
- **A layout already has areas,** and a route may not cross one's boundary. Milestone 2 adds boundaries between areas without changing the format.
- **The plant knows about trains as physical things only.** Milestone 2's on-board computer drives a train through the same controls the lineside driver uses.
- **The plant's record holds everything milestone 4's invariants check,** so they read it rather than the interlocking's state.

## Design

### Repo shape

One package, an app ([0004](decisions/0004-an-app-not-a-library.md)), with folders whose imports are fenced by ESLint's `no-restricted-imports`:

```
src/
  layout/        types, schema, checks, derivation of routes and conflicts   (imports nothing else here)
  field/         the field protocol: messages between plant and control      (imports layout)
  plant/         the railway itself, and the field actor that fronts it      (imports layout, field)
  interlocking/  the persistent actor per area                               (imports layout, field)
  sim/           wires a plant and its areas onto one scheduler              (imports all of the above)
layouts/         the built-in layouts, as JSON
dev/             the rough SVG view, on Vite and React                       (imports signal-box)
examples/        npm run example                                             (imports signal-box)
```

- **`interlocking/` can't import `plant/`, and `plant/` can't import `interlocking/`** ([0001](decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)). A lint rule enforces it, and a test proves the rule fails on a planted import.
- `src/` runs on any runtime, since milestone 3 runs it in a Web Worker: no `node:*` imports, no `process`, no Node types in its build. `dev/` and `examples/` may use Node or the DOM.
- Troupe is a dependency (`@kylewillett/troupe` `^1.6.0`). Depend on its public entry points only.

### Time and chance

Nothing in `src/` calls `Date.now()`, `performance.now()`, `setTimeout` or `Math.random()` ([0003](decisions/0003-every-source-of-time-and-chance-is-injected.md)). A lint rule bans them.

- The plant is handed a `Scheduler` (Troupe's interface) and a `random: () => number`. In tests both come from the kit: `kit.scheduler` and `seededRandom(seed)`. In the dev view, a `scaledScheduler(realScheduler(), speed)` runs time faster than real.
- The interlocking reads time with `ctx.now()` and schedules with `ctx.timers`, which run on the system's scheduler, the same one the plant has.
- The plant steps on a fixed tick, 100 ms of simulated time by default, from a periodic timer on its scheduler. Every step is a pure function of the previous state, the controls and the random stream, so the same seed gives the same run.

### Layouts

A layout is a JSON file ([0005](decisions/0005-layouts-are-data.md)). Units are metres, seconds and metres per second. Coordinates are for drawing only, on a schematic grid.

```jsonc
{
  "$schema": "./layout.schema.json",
  "id": "double-junction",
  "name": "Double junction",
  "description": "A branch joins the main line on the flat, so branch moves cross the opposite main line.",
  "lineSpeed": 20,
  "areas": [{ "id": "dj", "name": "Double junction" }],
  "joints": [{ "id": "J1", "at": [0, 0] }, { "id": "J2", "at": [6, 0] } /* … */],
  "sections": [
    { "id": "T1", "area": "dj", "ends": ["J1", "J2"], "length": 400, "path": [[0, 0], [6, 0]] }
    /* … */
  ],
  "points": [{ "id": "P1", "joint": "J3", "section": "T3", "toe": "T3", "normal": "T4", "reverse": "T9" }],
  "crossings": [{ "id": "X1", "sections": ["T6", "T11"], "at": [9, 1] }],
  "signals": [{ "id": "S1", "section": "T1", "end": "J2", "label": "1" }],
  "routes": [],
  "overlap": 180,
  "approach": 400
}
```

- **Joints** with `"buffers": true` have buffer stops. Every other end of the track is the edge of the layout, where trains run off.
- **Sections** are edges between joints. A section's direction `up` runs from `ends[0]` to `ends[1]`, and `down` the other way. Each section belongs to one area.
- **Points** sit at a joint, joining a toe section to a normal and a reverse leg. Each set of points is in exactly one section, usually a short one of its own, and is locked whenever that section is occupied or a route holds it. Every other joint joins at most two sections.
- **Crossings** pair two sections that cross on the flat, as at a diamond. They share one track circuit, so a train on either occupies both, and a route through either locks both.
- **Signals** stand at one end of a section, facing trains that move toward that end. A signal protects the track beyond it.
- **`routes`** lists routes by hand, for where derivation can't decide ("Routes, overlaps and approaches"). It's empty when derivation does everything.
- **`overlap`** and **`approach`** are the default lengths of overlaps and approach locking, in metres. A route can override either.

Checks, beyond the schema's shapes, each with a message naming the object and what's wrong:

- every reference resolves, and every id is unique across the layout, whatever kind of object it names, since milestone 1's `indicationsLost` carries bare ids
- ids are letters, digits and underscores, so a route id such as `S1-S4/P1N` splits back unambiguously, and a layout's id is kebab-case
- points' toe and legs are three different sections that meet at the points' joint, the points sit in one of the three, a points joint joins exactly those three sections, and a plain joint joins at most two
- buffers stand only on a joint with one section, at the end of the track
- every section has a length of at least 50 m, its two ends are different joints, and every path starts and ends at its joints' coordinates
- a crossing's two sections are different, and neither is in another crossing
- every signal's section and end are real, and no two signals stand at the same end facing the same way
- every route, derived or listed, starts and ends in one area, and every section of it, its overlap and its approach is in that area
- every section is reachable from every other one, so a layout is one railway

The JSON Schema is generated from the Zod schema by `npm run schema`, and a test checks the committed file matches. Layouts in `layouts/` point at it with `$schema`, so editors check them as they're written.

### Routes, overlaps and approaches

Derived when a layout loads, and never stored in the layout unless listed by hand.

- **A route** runs from an entrance signal to the next signal ahead facing the same way, the exit. From the entrance, derivation walks forward through every joint. At facing points it tries both legs, and at trailing points it takes the only way through, setting the points to the leg it came from. Each path that reaches a signal is a route: its sections in order, and the position each set of points must lie in. A path that reaches the end of the track (a buffer stop, or the edge of the layout) with no signal is a route to the buffers, with no overlap.
- **Route ids** are `<entrance>-<exit>`, such as `S1-S4`, and a route to the buffers is named after the joint it ends at, such as `S2-J6`. Two routes between the same signals add the positions of their facing points, such as `S1-S4/P1N` and `S1-S4/P1R`.
- **An overlap** runs on past the exit signal for the layout's `overlap` length, in whole sections. If it would run through facing points, derivation stops with an error naming the route, and the layout lists that route's overlap by hand, with the points' position it needs. Trailing points in an overlap are set and locked as for the route.
- **An approach** runs back from the entrance signal for the layout's `approach` length, in whole sections, along every branch behind it. A train anywhere in it may have seen the signal clear.
- **Hand-listed routes** give `entrance`, `exit`, `sections` and `points` in full, and optionally `overlap` and `approach`. `points` maps each set of points to its position, as `{ "P1": "reverse" }`. `overlap` is `{ sections, points? }` and `approach` is `{ sections }`, each in full rather than a length. A listed route replaces any derived route with the same id, and a test checks that a listed route is a real path through the track.

**Conflicts.** Two routes conflict if they lock a section in opposite directions, or if they lock the same section in the same direction where neither is the other's overlap. Two routes that run over the two sides of one crossing conflict, whatever their directions, and so do two routes that need a set of points in different positions. The points rule is usually redundant, since a points' section is in every route that uses them, but not when the points lie behind the entrance signal.

- An overlap and a route in the same direction may share sections. That lets the route from the exit signal onward be set while the train approaching it still has its overlap locked, as real interlockings allow.
- Two overlaps may share a section in the same direction, but not in opposite directions.
- The conflict table is computed once per layout. Each layout has a hand-checked list of its conflicting pairs in `test/fixtures/conflicts/<layout>.json`, and a test compares the two both ways, so a change to derivation that changes a conflict fails until someone looks at the railway and agrees.

### Built-in layouts

Each is one area in milestone 1. Milestone 2 joins them into the demo network of two or three areas ([0006](decisions/0006-layouts-are-sized-for-the-signalling.md)).

| Layout | Shape | About |
| --- | --- | --- |
| `double-junction` | A double-track main line with a double-track branch joining it on the flat, so a train leaving for the branch crosses the opposite main line at a diamond, and a trailing crossover between the main lines | 16 sections, 4 points, 1 crossing, 8 signals |
| `passing-loop` | A single line with a passing loop in the middle and a signal at each end of the loop, so trains from each end can be routed onto the single line at once and meet head-on in the loop's approaches, the deadlock milestone 2's dispatcher must avoid | 12 sections, 2 points, 6 signals |
| `terminus` | A two-track approach fanning into three platforms ending at buffer stops, with a crossover, so arrivals and departures conflict | 14 sections, 5 points, 6 signals |

Each layout has a `description` saying what it's for. The dev view shows every one.

### The plant

The railway itself: what's really there and where each train really is. Plain TypeScript, not an actor, stepped on its scheduler ([0001](decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)).

```ts
export interface Plant {
  readonly layout: Layout;
  /** The plant's own record: every change and every incident, in order. */
  readonly record: readonly PlantRecord[];
  /** The truth, for tests, the record's readers and the dev view. Never for the control system. */
  snapshot(): PlantState;
  placeTrain(train: TrainSpec): void;
  /** The field's view: sensors to read and controls to work. The field actor is its only user. */
  readonly field: {
    read(area: AreaId): Indication[];
    command(cmd: FieldControl): void;
    onTick(listener: (at: number) => void): () => void;
  };
  stop(): void;
}

export function createPlant(options: {
  layout: Layout;
  scheduler: Scheduler;
  random: () => number;
  tickMs?: number; // default 100
  points?: { throwMs?: [min: number, max: number] }; // default [3_000, 5_000]
  signals?: { holdMs?: number }; // default 2_000
}): Plant;
```

- **Sections** are occupied when any part of any train is on them, or on the other section of their crossing. Their track circuits report it on the next tick.
- **Points** have a motor. A throw command starts it, and it takes a time drawn from `throwMs` on the plant's random stream. While moving, the points are detected in neither position. At the end of its throw they're detected in the new one. A command to the position they're already in does nothing. A command mid-throw reverses the motor from where it is.
- **Signals** have a lamp, `danger` or `proceed`. A signal shows what it was last commanded, and drops to `danger` on its own when it hasn't been commanded for `holdMs` ([0010](decisions/0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)). Lamps are always proven in milestone 1. Milestone 4 adds lamp failures.
- **Trains** have an id, a headcode, a length, a maximum speed, an acceleration and a service braking rate. The plant knows each train's head as a section, an offset and a direction, and its tail follows behind along the track it really ran over. Each tick, a train moves at its current speed toward its target speed, accelerating or braking at its rates, and follows the points as they really lie.
- **The lineside driver** is plant-side: it stands in for a person in the cab until milestone 2. It drives at the lower of line speed and the train's maximum, sees each signal from 400 m away, and brakes to stop 20 m short of one at danger, using the train's braking rate. When the signal clears, it sets off again. A test helper also gives a train a fixed target speed with no driver, for provoking incidents.

**The record.** Every change in the plant is appended with its time: occupancy, points movement and detection, lamp changes, trains entering and leaving sections, and incidents. Incidents are judged on the truth, never on what any sensor reported:

| Incident | When |
| --- | --- |
| `collision` | Two trains' extents overlap, or both are on one crossing |
| `pointsMovedUnderTrain` | Points move while their section is occupied |
| `runThrough` | A train passes trailing points that are set against it, or moving |
| `derailment` | A train passes facing points that are moving |
| `spad` | A train's head passes a signal showing danger |

A train that runs through or derails stops where it is, and the plant keeps stepping. Milestone 4's invariants read this record. In milestone 1, every test that runs trains ends by checking it has no incidents, and the plant's own tests provoke each kind on purpose.

### The field

The only way between the plant and the control system ([0001](decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)). It's in its own folder so both sides can import its types and neither imports the other.

```ts
/** Control to plant. */
export type FieldCommand =
  | { type: 'subscribe'; area: AreaId; replyTo: ActorRef<FieldReport> }
  | { type: 'throw'; points: PointsId; to: 'normal' | 'reverse' }
  | { type: 'aspect'; signal: SignalId; aspect: 'danger' | 'proceed' };

/** Plant to control. */
export type FieldReport = { type: 'indications'; area: AreaId; full: boolean; values: readonly Indication[] };

export type Indication =
  | { kind: 'section'; id: SectionId; occupied: boolean }
  | { kind: 'points'; id: PointsId; detected: 'normal' | 'reverse' | 'none' }
  | { kind: 'signal'; id: SignalId; lamp: 'danger' | 'proceed' };
```

- **The field actor** fronts the plant: `fieldActor(plant)`, an ordinary Troupe actor. It applies commands to the plant's controls, and tells each subscriber its area's indications: what changed, every tick that something did, and all of them every `cycleMs` (500 ms) with `full: true`. A subscriber that subscribes again replaces the last one for that area.
- **Messages are plain JSON plus refs,** as Troupe's sharding needs, so milestone 2 can route them through sharded entities unchanged.
- **The interlocking re-sends every output each cycle:** the aspect it wants on each of its signals, and the position each locked set of points must hold. Together with the signal's `holdMs`, this means a signal falls to danger by itself if its interlocking dies or is cut off ([0010](decisions/0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)). Points hold where they are, as real points do.

### The interlocking

One persistent Troupe actor per area ([0002](decisions/0002-an-interlocking-area-is-the-sharded-entity.md)). Its stream is `area-<layout id>-<area id>`.

```ts
const area = interlocking({ layout, area: 'dj', field: fieldRef, persistence });
const ref = system.spawn(area, 'area-dj');
```

`field` is captured by the definition, not kept in state, since refs aren't plain values.

#### Protocol

```ts
export type InterlockingMsg =
  | { type: 'setRoute'; route: RouteId; replyTo?: ActorRef<RouteReply> }
  | { type: 'cancelRoute'; route: RouteId; replyTo?: ActorRef<RouteReply> }
  | { type: 'status'; replyTo: ActorRef<AreaStatus> }
  // Internal: from the field, from its own timers, and from itself. Exported so the type is complete.
  | FieldReport
  | { type: 'start' }
  | { type: 'cycle' }
  | { type: 'clearSignal'; route: RouteId; setting: number }
  | { type: 'approachTimedOut'; route: RouteId; setting: number }
  | { type: 'overlapTimedOut'; route: RouteId; setting: number };

export type RouteReply = { ok: true } | { ok: false; refusal: Refusal };
export type Refusal =
  | { reason: 'unknownRoute' }
  | { reason: 'alreadySet' }
  | { reason: 'notSet' }
  | { reason: 'conflict'; with: RouteId }
  | { reason: 'pointsLocked'; points: PointsId; by: RouteId }
  | { reason: 'pointsOccupied'; points: PointsId }
  | { reason: 'pointsUnknown'; points: PointsId }
  | { reason: 'recovering' };
```

- `setRoute` either sets the whole route or refuses with the first reason found, in the order above. A route may be set over occupied sections, except the sections of points that need to move: its signal just won't clear until they're clear.
- `cancelRoute` on a route that's set always succeeds. What happens to the route depends on approach locking ("Release").
- `status` replies with an `AreaStatus`: each route's state and setting number, each section's indication and lock, each set of points' detection, lock and wanted position, and each signal's commanded aspect. The dev view and milestone 3's panel draw from it.
- Internal messages carry a route's `setting` number, which counts each time a route is set, and the area ignores any for a setting that's over. A timer from an earlier setting can't release a later one.

#### Events and state

The journal holds what the area learned and what it decided ([0009](decisions/0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md)):

```ts
export type InterlockingEvent =
  | { type: 'started' }
  | { type: 'indicated'; values: readonly Indication[] }
  | { type: 'indicationsLost'; ids: readonly ObjectId[] }
  | { type: 'routeSet'; route: RouteId; setting: number }
  | { type: 'signalCleared'; route: RouteId; setting: number }
  | { type: 'routeCancelled'; route: RouteId; setting: number; approachLocked: boolean }
  | { type: 'sectionReleased'; route: RouteId; setting: number; section: SectionId }
  | { type: 'overlapReleased'; route: RouteId; setting: number }
  | { type: 'routeReleased'; route: RouteId; setting: number };

export interface AreaState {
  /** What the area believes each object is doing. Unknown until a fresh indication says otherwise. */
  sections: Record<SectionId, { occupied: boolean | 'unknown' }>;
  points: Record<PointsId, { detected: 'normal' | 'reverse' | 'none' | 'unknown' }>;
  /** Every route that's set, and how far through release it is. */
  routes: Record<RouteId, RouteLock>;
  settings: Record<RouteId, number>;
}

export interface RouteLock {
  setting: number;
  phase: 'set' | 'cleared' | 'approachLocked' | 'releasing';
  /** Sections still locked by this route, in order. Sectional release removes from the front. */
  locked: readonly SectionId[];
  overlapLocked: boolean;
}
```

- **Only changes are journaled.** `indicated` holds the values that differ from what the state already believes, so a cyclic report that changes nothing persists nothing. When each object was last heard isn't journaled: the actor keeps it beside its state (open question 3), and journals only the verdict, `indicationsLost`.
- **`started` makes recovery fail-safe.** The area persists it on every `recoveryCompleted`, and its fold sets every indication to `unknown`. So a restarted area treats every section as occupied and every set of points as undetected, its signals stay at danger, and only fresh indications from the field let them clear. The routes it had set come back from the journal, locked as they were.
- **The journal never lags the lamp.** When a change would let a signal clear, the area tells itself `clearSignal`, persists `signalCleared`, and only then commands `proceed`. So after a restart, an area always knows whether a train may have seen a signal clear, and applies approach locking.
- **Outputs are derived, never journaled.** The aspect each signal should show and the position each set of points should hold come from state alone, and are sent to the field after every persist that changes them and on every cycle.
- Snapshots every 500 events. Bump `snapshots.version` whenever `AreaState` changes shape.

#### Setting a route and clearing its signal

1. `setRoute` passes its checks, and the area persists `routeSet`. Its sections, its overlap's sections and its points are now locked.
2. The area commands each set of points the route needs to its position, and keeps commanding it each cycle.
3. A signal may clear when its route is set, every set of points the route and overlap need is detected where it should be, and every section of the route and overlap is known to be clear. Anything `unknown` counts as occupied.
4. When that becomes true, the area persists `signalCleared` ("The journal never lags the lamp"), and commands `proceed`.
5. The signal returns to danger, by command, as soon as any of 3 stops being true, and in particular as soon as the train occupies the route's first section. A route whose signal has cleared once doesn't clear again for the same setting: the next train needs the route set again. That's how milestone 1's railway stays one train per route.

#### Release

- **Sectional release.** As the train runs through the route, each section is released when it goes clear after the next section ahead became occupied, in that order. A section that goes clear without the next one occupied first, such as a track circuit that flickers, isn't released. When the last section of the route is released, the route is released, with its overlap if that's gone too.
- **Overlap release.** The overlap stays locked until the train has occupied the route's last section and then 30 s have passed (`overlapReleaseMs`), or the train has entered the next route, whichever is first. Milestone 2 replaces the timer with the train reporting it has stopped.
- **Cancelling.** A route whose signal never cleared is released at once: `routeCancelled` with `approachLocked: false`, and `routeReleased`, in one append. One whose signal shows proceed is released at once only if its approach, and every section it still holds, are known to be clear. One a train may have entered, `releasing`, is never released at once, since its sections may be clear only because the area didn't see them release. Otherwise it's approach locked: its signal returns to danger, and it releases after `approachReleaseMs` (120 s), by a timer that's restarted in full on recovery, since a longer lock is the safe side.
- **Residual locks.** A train that ran through while its area was down leaves sections it never saw released. They stay locked until someone cancels the route, and the cancel then runs approach locking. Nothing releases a lock on a guess.

### Recovery

On every start, the area replays its journal, then on `recoveryCompleted`:

1. Persists `started`, so every indication is unknown. Routes are kept as they were, and a route whose signal had cleared may clear again once fresh indications prove it clear, since its `signalCleared` is journaled already.
2. Subscribes to the field for its area. The field's reply is a full report.
3. Starts its cycle timer, and restarts the approach-locking timer, in full, for each route that's approach locked, and the overlap timer for each overlap waiting on one.
4. Commands every signal to danger. Locked points are commanded once the full report shows where they lie, by the usual rule: never moved while their section isn't known clear.

Commands that arrive during recovery wait in the mailbox, as Troupe's persistent actors always do. A `setRoute` that arrives before the first full report is refused with `recovering`, since nothing about the railway is known yet.

**Stale indications.** On each cycle, any object the area hasn't heard about for `staleAfterMs` (2,000 ms, four field cycles) is journaled in `indicationsLost` and becomes unknown. Signals it affects return to danger by the usual rule.

### The dev view

`npm run dev` opens a Vite page with React and SVG. It's for building and checking layouts, not the panel ([0007](decisions/0007-the-panel-shows-the-system-the-3d-view-is-a-close-up.md)), so it's plain and has no tests of its own beyond a smoke test that it renders each layout.

- A layout picker, and the layout drawn from each section's `path`.
- Sections coloured by the plant's truth (occupied) and the area's locks (set, cleared, approach locked), signals as their lamps, points with their detected leg.
- Click an entrance signal, then an exit signal, to set a route. Right-click an entrance to cancel. Refusals in a list beside the view, with their reasons.
- Place a train with the lineside driver at any signal, a speed control (1× to 20×), and the plant's record as a scrolling log, with incidents in red.
- It runs `sim/` on the main thread. Milestone 3 moves it into a worker ([0008](decisions/0008-the-simulation-runs-in-a-web-worker.md)).

## Tasks

Do these in order. Each one ends with passing tests.

| Task | Status | Commit |
| --- | --- | --- |
| T0. Scaffold the repo | Done | 52163e5 |
| T1. The layout format and its checks | Done | f4234c0 |
| T2. Routes, overlaps, approaches and conflicts | Done | b7883fa |
| T3. The plant: track, points and signals | Done | cd65769 |
| T4. The plant: trains, the lineside driver and incidents | Done | f75d259 |
| T5. The field | Done | 1dc528b |
| T6. The interlocking: setting routes and clearing signals | Done | 9c036ba |
| T7. Release: sectional, overlap and approach locking | Done | 362bed9 |
| T8. Recovery and fail-safe defaults | Done | 8924287 |
| T9. The dev view, the example and the README | Done | f395606 |

### T0. Scaffold the repo

- `package.json`: `"name": "signal-box"`, `"private": true`, `"type": "module"`, `"engines": { "node": ">=26" }` to match `.nvmrc` ([0004](decisions/0004-an-app-not-a-library.md)), and `@kylewillett/troupe` `^1.6.0` as a dependency. Zod comes in T1, which first uses it.
- `.nvmrc` (26), `.gitignore`, `LICENSE` (MIT), Prettier, and ESLint with the import fences in "Repo shape" and the bans in "Time and chance", written once in `eslint/fences.js`
- `tsconfig.json` for the editor, tests and `dev/`, and `tsconfig.build.json` for `src/` with no Node or DOM types
- Vitest with coverage, a 90% line threshold on `src/`
- GitHub Actions on the Node in `.nvmrc` alone: lint, typecheck, test, coverage, build
- As built: the fence test lints planted code with `eslint/fences.js` as its only config, so it needs no type information, and checks the real config includes every fence. It also checks allowed imports pass, so the rules can't pass by banning everything. `tsconfig.json` has `allowJs` so the test can import the JavaScript lint config. Record 0004 is Accepted already, since T0 is all it needs.
- `AGENTS.md`, with the project, the milestone table, the commands and the rules that must hold, as Steadfast's does, and `CLAUDE.md` as `@AGENTS.md`
- `docs/decisions/` with its README, template, and records 0001 to 0010, all Proposed ("Decision records")

**Done when:**

- [x] `npm run lint && npm run typecheck && npm test && npm run build` passes on an empty suite, locally and in CI.
- [x] A test lints planted files and proves the fences hold: `interlocking/` importing `plant/`, `plant/` importing `interlocking/`, and `Date.now()`, `setTimeout` and `Math.random()` in `src/` each fail.

### T1. The layout format and its checks

- `zod` as a dependency
- `src/layout/`: the types, the Zod schema, `loadLayout(json)` returning a `Layout` or throwing `LayoutError` with every problem found, and the checks in "Layouts"
- `npm run schema`, writing `layouts/layout.schema.json`
- `layouts/double-junction.json`, the first built-in layout, with its routes derived in T2
- As built: the types in `types.ts` are written by hand, with doc comments, and a type-level test checks the Zod schema's output matches them exactly. Optional fields use Zod's `exactOptional()`, to agree with `exactOptionalPropertyTypes`. The checks beyond the schema run once the shape is valid, since they can't follow references through a malformed file, so a malformed file reports every shape problem and a well-shaped one every check that fails. Schema problems name their object by id, as the checks do. `npm run schema` builds first and imports the app by its own name, `signal-box`, which `exports` points at `dist/` and `tsconfig.json`'s `paths` at `src/`, as Steadfast does; it formats the file through Prettier's API, and the test compares parsed JSON. The double junction's sections run west to east, so `up` is eastward: the Up main is T1 to T5 with S1 protecting crossover points P3 and junction points P1, the branch leaves at P1 over T9, crossing the Down main's T8 at X1, to S4, the branch comes in over T11 and T12 to P2, and the Down main runs T6 to T16 past S5 to S8, with the crossover T14 between P4 and P3. So `S1-S4` is the branch move that crosses `S5-S6`.

**Done when** tests cover:

- [x] Every check in "Layouts" rejects a layout that breaks it, with a message naming the object.
- [x] A layout with several problems reports them all, not just the first.
- [x] The committed JSON Schema matches the Zod schema.
- [x] `double-junction.json` loads.

### T2. Routes, overlaps, approaches and conflicts

- `src/layout/routes.ts`: route derivation, ids, overlaps, approaches, hand-listed routes, and the conflict table
- `layouts/passing-loop.json` and `layouts/terminus.json`
- `test/fixtures/conflicts/<layout>.json` for all three, written by hand from the drawings, not from the code's output
- As built: `loadLayout` derives routes once the checks pass, and returns the spec with `routeTable`, every route in id order, and `conflicts`, each route's conflicting routes. Each route's `steps` carry the direction it runs over each section, and its `exit` is null for a route to the buffers, with `end` the joint it stops at. The expected routes are written by hand too, in `test/fixtures/routes/<layout>.json`. A route, overlap or approach that would run into another area is a layout problem naming it, so the test layout's sections are all in one area now; milestone 2 decides how routes meet at a boundary. So is a route that comes back on itself without reaching a signal. Approaches follow every branch behind the entrance, including crossovers against the usual direction, so S8's approach on the double junction takes in T14, T2 and T3. The passing loop's starting signals stand a section short of the points, so the overlaps stay in the loop and trains can enter from each end at once. The terminus needs 6 signals, not 10: a home and an outer on the up line, a starting signal per platform, and one on the down line. Derivation finds every path from a signal, so it also gives departures out on the up line against its usual direction (`S3-J1`, `S4-J1`, `S5-J1`), which the conflict table guards like any other route.

**Done when** tests cover:

- [x] Each layout's derived routes are exactly the expected list, with their sections, points positions, overlaps and approaches.
- [x] Facing points give a route per leg, and trailing points are set to the leg the route comes from.
- [x] An overlap through facing points stops derivation with an error naming the route, and a hand-listed overlap fixes it.
- [x] A hand-listed route that isn't a real path is rejected.
- [x] The conflict table matches the hand-checked fixture for each layout, both ways.
- [x] A route and an overlap in the same direction don't conflict, and the same sections in opposite directions do.
- [x] Two routes through the two sides of a crossing conflict.

### T3. The plant: track, points and signals

- `src/plant/`: `createPlant`, the fixed tick on the scheduler, sections, points motors, signal lamps with `holdMs`, the field's `read` and `command`, and the record
- No trains yet, so occupancy comes from a test helper that occupies a section by hand
- As built: `src/field/protocol.ts` holds `Indication` and `FieldControl` (a `throw` or an `aspect`), the parts of the field the plant needs, and T5 adds the rest. Each step is a pure function in `src/plant/step.ts`. Commands and hand occupancy are held until the next tick, so every record entry lands on a tick and the same seed and inputs give the same run. A tick runs the motors on, applies the inputs in the order they arrived, reads the track circuits, records points moved under a train, then drops signals left uncommanded for `holdMs`. Everything starts safe: sections clear, points lying normal and detected, signals at danger. A motor's run time is drawn in whole ms, and the points are detected on the first tick at or after it ends. Reversed mid-run, the motor goes back for as long as it has run, with nothing new drawn, and reversed before it has moved, the points stay where they lie. `pointsMovedUnderTrain` is recorded once for each run, throw or reversal, on the first tick the motor runs with its section occupied. A `lamp` entry says whether a command or an expired hold changed it, and `pointsMoving` carries how long the run will take. `occupyByHand(section, occupied)` is on `Plant`, for tests only, as `snapshot()` is, and sets the truth, not a sensor. Unknown ids in `command`, `read` and `occupyByHand` throw a `RangeError` at once.

**Done when** tests cover:

- [x] Points take a throw time drawn from `throwMs`, are detected in neither position while moving, and in the new one after. The same seed gives the same times.
- [x] A command mid-throw reverses the motor from where it is, and a command to the current position does nothing.
- [x] A signal shows what it was commanded, and drops to danger after `holdMs` without a command.
- [x] Every change appears in the record with its time.
- [x] Moving points with their section occupied records `pointsMovedUnderTrain`.

### T4. The plant: trains, the lineside driver and incidents

- Trains: placement, extent along the track they really ran over, acceleration and braking on each tick, and following the points as they lie
- The lineside driver, and the fixed-speed test helper
- Every incident in "The plant"
- As built: a train is a plain value in the plant's state: the steps it really ran over from tail to head, the head's offset along the last, its speed, its driver, and what stopped it, if anything. `placeTrain(spec)` takes the head as a section, an offset and a direction, and lays the tail back along the points as they lie, throwing a `RangeError` at once if it would run off the track or across points moving or set against it. A placed train appears on the next tick and moves from the one after. A tick now runs the motors, moves the trains over the interval past the lamps as they were, applies the inputs, reads the track circuits from hand occupancy and trains, records points moved under a train, records collisions, then expires holds. Speeds change exactly within a tick, splitting it where a train reaches its target, so braking from v takes v²/2b. Layouts can now mark a joint `"buffers": true`, on the terminus's platform ends: a train stops at buffers, and at any other end of the track it runs off the edge, recording `trainLeft` and `trainGone` once its tail has gone. The record also has `trainPlaced` and `trainEntered`. The lineside driver looks 400 m ahead along the points as they lie, and aims each tick for the braking curve to 20 m short of the first signal at danger or buffers, where it will be at the end of the tick, so it stops within a metre of the mark. Sighting is a real limit: a train that brakes too gently for 400 m runs past. A collision is two trains' extents touching on a section, or both on one crossing. It's recorded once a pair, and both stop for good, as a train that runs through or derails does, with its head at the joint. A SPAD doesn't stop a train. `driveByHand(train, speed | null)` is the fixed-speed test helper, on `Plant` for tests only as `occupyByHand` is, and `null` hands the train back to the driver. Driving into buffers isn't an incident in milestone 1, and milestone 4 may make it one.

**Done when** tests cover:

- [x] A train accelerates to the lower of line speed and its maximum, and takes the distance its braking rate gives to stop.
- [x] Its extent occupies exactly the sections under it, and a long train occupies several. Occupancy changes on the tick the train crosses a joint.
- [x] A train follows points as they lie, not as they were commanded.
- [x] The lineside driver stops short of a signal at danger, and sets off when it clears.
- [x] Each incident is recorded when provoked: two trains driven into one another, points thrown under a train, a train through trailing points set against it, a train onto moving facing points, and a train driven past a red signal.
- [x] A train that runs through or derails stops where it is.

### T5. The field

- `src/field/`: the protocol types
- `src/plant/field-actor.ts`: `fieldActor(plant)`, subscriptions per area, reports of changes, and full reports each `cycleMs`
- As built: `src/field/protocol.ts` adds `FieldCommand`, which is a `subscribe` or a `FieldControl`, and `FieldReport`, plus `FieldMsg`, which adds the internal `tick`. The plant's `field` gains `onTick(listener)`, called after every tick once its changes are in the record, and the field actor turns each call into a `tick` message to itself. That's how it reports a change on the tick it happens, without a timer of its own racing the plant's. Full reports run off the plant's ticks too, on the first tick at or after `cycleMs` since each subscriber's last one, so a subscriber's cycle starts when it subscribes, and a plant that stops goes silent for T8's staleness check to catch. A full report on a tick carries that tick's changes, so no change report goes with it. A change report holds only the values that differ from what that subscriber was last told, and none is sent when nothing changed. Subscribers' refs stay out of state: each subscription spawns a forwarder child that holds the ref in its definition, and the state keeps the child's name, the values last reported and when the last full report went. A new subscription for an area stops the old forwarder. A restart forgets every subscriber, who then goes stale, as if the field went quiet. Points, a signal or an area the plant doesn't have is logged as a warning and dropped rather than thrown, since a throw would stop the field actor and every area would go stale over one bad message. The tests check JSON plus refs on every message delivered in a run, through Troupe's opt-in message events, with each ref swapped for a marker before `jsonProblem`. Area separation is tested on a small two-area layout in the test, since every built-in layout is one area.

**Done when** tests cover, on the testkit:

- [x] A subscriber gets a full report at once, then each change on the tick it happens, then a full report every `cycleMs`.
- [x] Each subscriber hears only its own area's objects, and a new subscription for an area replaces the old one.
- [x] Commands reach the plant's controls, and a signal that stops being commanded drops to danger after `holdMs`.
- [x] Every message through the field is a JSON value plus refs.

### T6. The interlocking: setting routes and clearing signals

- `src/interlocking/`: `interlocking(options)`, the protocol, events, state and fold, route checks and refusals, points commands, signal clearing through `clearSignal`, the cycle, and `status`
- `src/sim/`: `createSim({ layout, system, scheduler, random, persistence })`, which makes a plant, a field actor and an area per layout area, on one system
- Setting and clearing only. T7 adds release, so a route stays set until the test ends.
- As built: `src/interlocking/fold.ts` holds the area's model and everything pure: `areaModel(layout, area)` gives the area's routes, sections, points and signals, its initial state (everything `unknown`) and `onEvent`. Beside it are the refusal checks, `routeIsClear`, the outputs derived from state, and `status`. `interlocking.ts` is the persistent actor, on stream `area-<layout id>-<area id>`. On `recoveryCompleted` it subscribes to the field with its own ref, starts its `cycle` timer (`cycleMs`, 500 ms) and sends every output. After each persist it sends only the outputs that differ between the state before and after, worked out from the two states, so nothing about what it sent lives outside them. Each cycle sends them all. Conflicts are checked against the layout's conflict table, among the routes that are set. The table already holds every set of points a route and its overlap need, so `pointsLocked` arises only where a route holds a points' section without needing the points, such as an overlap that ends on it. No built-in layout has one, so its test uses a small layout in the test. Points that aren't detected where the route needs them must move: `pointsOccupied` if their section is occupied, `pointsUnknown` if it isn't known to be clear. Points are only ever commanded while they lie where they're wanted, or while their section is known clear. Once a cleared route stops being clear, by the train or by anything else, the fold moves it to `releasing`, so its signal returns to danger and never clears again for that setting. T7's sectional release starts from that phase. Lamp indications aren't part of the state, so they're never journaled. Left for later: `recovering` and `started` are T8's, as is everything about restarts, so in T6 a restarted area keeps its last indications. Cancelling a route that's set is T7's: T6 gives `cancelRoute`'s refusals, and logs a cancel of a set route and does nothing. `createSim` takes the system, since the test kit drives only its own, and milestone 3's worker will pass its own.

**Done when** tests cover:

- [x] Setting a route persists `routeSet`, commands its points, and clears its signal only once the points are detected and every section of the route and overlap is clear.
- [x] `signalCleared` is in the journal before the field sees `proceed`.
- [x] The signal returns to danger as soon as the train occupies the route's first section, and doesn't clear again for the same setting.
- [x] Each refusal in the protocol is given in the case that causes it, and a refused route persists nothing. (`recovering` is T8's.)
- [x] A route can be set over an occupied section that has no points to move, and its signal stays at danger until the section is clear.
- [x] A cyclic report that changes nothing persists nothing.
- [x] `onEvent` is pure: folding the same events twice gives equal states, and every prefix folds to a JSON value.
- [x] No test that runs a train ends with an incident in the plant's record.

### T7. Release: sectional, overlap and approach locking

- Sectional release, overlap release with its timer, cancel with and without approach locking, the approach-locking timer, and route release
- `test/outcome.test.ts`: the milestone's outcome as one test on the double junction
- As built: releases are decisions, so they're journaled ([0009](decisions/0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md)), and worked out by pure functions in `src/interlocking/release.ts`. When an `indicated` event changes what the area believes, the actor folds it in, works out the releases from the state before and after, and persists `indicated` and its releases in one append, so the indication that caused each release sits right before it. A section is released when it goes from occupied to clear while the section ahead is occupied: the next one the route locks, or past its last, the first of its overlap. The last section of a route with no overlap, to the end of the track, has nothing ahead and releases when it goes clear, which it can only do once every section before it has released. Sectional release applies only once a route's signal has cleared. "The train has entered the next route" is a route from this route's exit signal, whose signal has cleared, with its first section occupied, so a train that overruns the exit signal at danger leaves the overlap locked. Cancelling a route whose signal has cleared releases it at once only if its approach **and** every section it still holds are known clear, so cancelling a route with a train in it approach locks it, and sectional release carries on behind the train; the spec's rule alone would have released sections ahead of a moving train. Cancelling a route that's approach locked already persists nothing. The protocol gains `overlapTimedOut` beside `approachTimedOut`, each carrying the route's setting. Which timers should be running is derived from state (`timersOf`): approach locking for each route that's `approachLocked`, and an overlap timer for each overlap whose route's last section is occupied or released. After each persist the actor starts the ones that are new, and T8 can start them all on recovery. Each is ignored on arrival if its setting is over or its route has moved on. Points are commanded only while their route still holds their section. `approachReleaseMs` and `overlapReleaseMs` are options on the area, and every ms option must now be a positive whole number, since Troupe's timers take only integers. Conflicts are still checked against the table among routes that are set, so a route partly released behind a train still refuses its conflicts until it's released in full: conservative, and enough for milestone 1.

**Done when** tests cover:

- [x] Sections release one by one behind a train, in order, and only after the section ahead was seen occupied. A flicker releases nothing.
- [x] The overlap releases 30 s after the train occupies the route's last section, or when it enters the next route, whichever is first.
- [x] Cancelling a route whose signal never cleared releases it at once. One whose signal cleared releases at once if its approach is clear, and after `approachReleaseMs` if not.
- [x] A timer from an earlier setting of a route doesn't release a later one.
- [x] The outcome test: set `S1-S4`, watch the points move and lock and the signal clear, refuse a conflicting route, run a train through, watch the sections release, then set the route that was refused. The plant records no incident.
- [x] Conflicting routes are never set at the same time, checked after every event of the outcome test against the conflict table.

### T8. Recovery and fail-safe defaults

- Everything in "Recovery": `started`, subscribing again, timers restarted in full, outputs reset, `recovering` refusals
- Stale indications and `indicationsLost`
- Snapshots

- As built: `started` can't be persisted from `onSignal`, which Troupe runs for side effects only, so on `recoveryCompleted` the area tells itself `start`, then subscribes to the field, starts its cycle, restarts every timer `timersOf` gives for the state as `started` will leave it, and commands every signal to danger. Messages that waited in the mailbox during recovery run before `start`, on a state that still holds what the area knew before it stopped, so until `started` is persisted it refuses `setRoute` with `recovering`, tells `cancelRoute` to itself again so it runs after, answers `status` as `started` will leave it, and ignores the rest: indications for its last run, and its old timers and `clearSignal`s, whatever is still due follows from state again. Each run keeps, beside its state, whether `started` is persisted, whether a full report has come since, and when each object was last heard (open question 3). `setRoute` is refused with `recovering` until that first full report. On each cycle, sections and points the area knows but hasn't heard about for `staleAfterMs` are journaled in `indicationsLost` and become unknown, and the fold moves a cleared route they affect to `releasing`, so its signal doesn't clear again for that setting. Unknowns never release anything, since sectional release needs a section seen to go from occupied to clear. Cancelling a route that's `releasing` now always approach locks it: that's what keeps a route a train ran through while its area was down locked until its timer runs out. Snapshots are taken every `snapshotEvery` events (500) when the persistence has a snapshot store, at `AREA_SNAPSHOT_VERSION` 1. `createSim` gains `stopArea`, `startArea` and `restartArea`, which waits for the area to stop before spawning it again on the same journal, and `sim.areas` always holds each area's current run. Restarting after every event of the outcome takes 29 runs and about a second.

**Done when** tests cover:

- [x] Restarting the area after every event of the outcome test, on the same journal, ends with the same routes released and the train at the same place, and the plant records no incident. Every restart sends every signal to danger, and a signal clears again only after a full report.
- [x] A restart during approach locking holds the route for the full `approachReleaseMs` from the restart.
- [x] A section the field stops reporting becomes unknown after `staleAfterMs`, and the signal it protects returns to danger.
- [x] An area that dies leaves its signals to drop to danger on their own after `holdMs`, and a train approaching them stops.
- [x] A route a train ran through while its area was down stays locked until cancelled, then releases after approach locking.
- [x] Recovery from a snapshot gives the same state as recovery from every event.

### T9. The dev view, the example and the README

- `dev/`: the rough SVG view in "The dev view", and `scaledScheduler` in `src/sim/`
- `examples/outcome/`: `npm run example`, the narrated demo in "Outcome", with `--restart-at`
- The README: what Signal Box is, how to run the tests, the example and the dev view, and the glossary from the roadmap, grown with what milestone 1 built
- A CI step that runs the example, with and without `--restart-at`

- As built: `scaledScheduler(base, speed)` keeps its own time continuous across `setSpeed`, moves waiting timers onto the new speed, and never reports a time earlier than a running timer's due time, since a real clock's rounding can fire one a millisecond early. The example runs on Troupe's `createTestKit`, as the outcome test does, and narrates the plant's record and the area's journal in time order, skipping `occupancy` and `indicated`, which the trains' lines and the first full report after each start say better. At 40 s the train is in T9 with S4 clear ahead, so `--restart-at 40s` shows S4 drop to danger and clear again once the field reports. A sweep of restart times from 0 to 90 s, every 300 ms, ends with no incident; one leaves a residual lock, and the example then cancels S1-S4 so approach locking releases it. `dev/`, `examples/` and `scripts/` reach `src/` only as `signal-box`, which lint fences. The dev view also has a button to restart each area. Its smoke test, `dev/App.test.tsx`, drives the view on a `ManualScheduler`.

**Done when:**

- [x] `npm run example` runs the outcome and exits 0 with no incident, and `--restart-at 40s` does too, with the restart in its log.
- [x] `npm run dev` renders each built-in layout, and a smoke test in jsdom renders each without throwing.
- [x] Routes set and cancel from the view, and refusals show their reasons.
- [x] The README's commands work as written.

## Definition of done

- [x] T0 to T9 are complete.
- [x] `npm run lint`, `typecheck`, `test`, `coverage` and `build` all pass, locally and in CI.
- [x] Line coverage is at least 90% for `src/`.
- [x] `src/` builds with no Node or DOM types, imports no Node built-ins, and reads no time or chance except through what it's handed.
- [x] `interlocking/` and `plant/` never import each other.
- [x] Records 0001 to 0005, 0009 and 0010 are Accepted, each with its evidence. Records 0006 to 0008 are still Proposed, with the milestone that will prove each.

## Decision records

This milestone sets up records 0001 to 0010 in `docs/decisions/` in T0, all Proposed but 0004, which T0 proves. The first eight are the roadmap's "Decisions to make first". If the design changes during implementation, update the matching record in the same commit.

| Record | Proved by |
| --- | --- |
| 0001. The plant and the control system are kept apart, and meet only at the field | T0's import fences, T5, and every test that checks the plant's record |
| 0002. An interlocking area is the sharded entity | T6 to T8 in one process. Milestone 2 shards it. |
| 0003. Every source of time and chance is injected | T0's lint bans, and T3's seeded throw times |
| 0004. An app, not a library | T0 |
| 0005. Layouts are data, checked by a schema, with routes derived where possible | T1 and T2 |
| 0006. Layouts are sized for the signalling, not for a renderer | Milestone 2's demo network |
| 0007. The panel shows the system; the 3D view is a close-up | Milestones 3 and 6 |
| 0008. The simulation runs in a Web Worker | Milestone 3 |
| 0009. The interlocking journals what it knows and what it decided, and forgets what it knows on restart | T6 and T8 |
| 0010. Field objects are refreshed each cycle, and fall to safe when they stop hearing | T3, T5 and T8 |

## Open questions

1. **The name.** The roadmap asks to check "Signal Box" for collisions before milestone 1.

   **Status:** settled. `signal-box` isn't taken on npm, `signalbox` is an unrelated Redux package, and neither matters for an app that isn't published ([0004](decisions/0004-an-app-not-a-library.md)). The repo is `Fours/signal-box`, and the site is a subdomain of `kylewillett.com`, so there's no domain to buy.

2. **How much signalling to model.** Milestone 1 has two-aspect signals (danger and proceed), main routes only, and no flank protection. That's enough for every invariant in milestone 4. Multi-aspect signals matter little once milestone 2 puts authority in the cab (roadmap open question 2), and shunt or call-on routes would add permissive moves that weaken `noCollision`. Flank protection is the likeliest to come back, if a layout needs it to make a conflict recognisable.
3. **Where staleness lives.** A persistent actor's state changes only through its events, and journaling `seenAt` for every indication each cycle would fill the journal with nothing. The design keeps the last-heard times in a plain `Map` the actor closes over, outside its state, and journals only the verdict, `indicationsLost`. That's safe, since a restart forgets the map and `started` makes everything unknown anyway. But it's mutable state outside Troupe's model, and T6 should check that Troupe offers nothing better, such as volatile state beside a persistent actor's. If it would be a clean addition, raise it with Troupe rather than working around it here.

   **T6 (2026-12-10):** checked Troupe 1.6. A persistent actor has nothing beside its journaled state: `PersistentState` is `{ seq, state }`, and `PersistentActorDef` has no volatile part. T6 needs none, since every output is derived from state. T8's last-heard map is the first need, and `recovering` (no full report yet since starting) the second. Both are per-incarnation knowledge that a restart should forget, which would be a clean Troupe addition, such as volatile state that `onCommand` reads and a restart resets. Raise it with Troupe when T8 builds staleness.

   **T8 (2026-12-10):** built as a `Run` per actor path, kept in a `Map` the definition closes over and reset on every `recoveryCompleted`: whether `started` is persisted, whether a full report has come, and when each object was last heard. A third need turned up: `onSignal` can't persist, so `started` needs a message the area tells itself, and the area must ignore what waited in its mailbox until that runs. Raised in Troupe's roadmap as an ask from Signal Box: per-run state for a persistent actor, beside its journaled state, that a restart resets.
4. **The plant as an actor or not.** The design makes the plant plain code on the scheduler, fronted by the field actor. Milestone 4 needs the plant to keep running while nodes die (roadmap, "Asks of Troupe"), and plain code on the simulation's scheduler may be the easiest way to get that. Revisit in milestone 4's spec, not here.
5. **Journal size.** `indicated` grows with traffic: roughly two events per train per section, plus points and lamps. T8 should measure events per train-hour on the outcome, to check that snapshots every 500 keep recovery quick at milestone 2's 6 to 12 trains.

   **T8 (2026-12-10):** the outcome journals 29 events for one train over two routes, with a third route set, so about 15 per train per route. An area that sees 12 trains an hour over two routes each journals about 360 events an hour, so it snapshots about every 80 minutes, and a restart replays at most 500 events on its snapshot. Settled for milestone 1, and milestone 2 can measure it again on the demo network.
6. **Timings.** `approachReleaseMs` (120 s), `overlapReleaseMs` (30 s), `staleAfterMs` (2 s), `holdMs` (2 s) and the field's 500 ms cycle are plausible, not sourced. They're options on the area and the plant, so milestone 4's hunt can vary them, and the README should say they aren't any real railway's.
