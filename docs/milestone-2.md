# Milestone 2: Trains, movement authority, the dispatcher, and areas across nodes

Source: [roadmap](roadmap.md), Milestones → 2.

## Outcome

On virtual time, in one process, you can:

- load the demo network, three areas joined at their boundaries, and a timetable for it, both checked by their schemas
- watch the dispatcher run the timetable: it sets routes ahead of each train, holds a train whose route conflicts with another's, lets trains cross at the passing loop without ever meeting head-on on the single line, and turns trains round at the terminus
- watch each train's on-board computer drive on its movement authority: it asks its area for authority, renews it while it runs, keeps to a braking curve that stops it at the end of authority, and brakes to a stand if renewal stops
- watch a train run from one area into the next without stopping, because the next area accepted it before the current one let its authority reach the boundary
- run the areas, the trains and the dispatcher as sharded entities on three nodes of a Troupe cluster, kill the node that holds an area, and watch the area's signals drop to danger, the trains whose computers were on that node brake to a stand short of their end of authority, the entities come back on the other nodes, and the timetable carry on

The plant still records what really happened. Every test that runs trains ends by checking its record has no incident, now including a train that runs past the end of the authority its cab shows.

**Demo at the end:** `npm run example:network` runs the timetable on the demo network on three nodes, on virtual time, with a narrated log: each route the dispatcher sets and each it's refused, each authority granted, extended or shortened, each handoff at a boundary, each crossing at the loop, and each train turning round at the terminus. `--kill <node> --at <time>` kills a node mid-run: the log shows its shards move, its areas recover, its trains stop, and everything carry on. `npm run dev` shows the network with trains labelled by headcode, which node holds each area and train, and buttons to kill and restart each node.

## Scope

In scope:

- Areas that meet: boundary signals, fringe sections each area reads in its neighbours, and overlaps locked in a neighbour by its consent
- The demo network, `layouts/network.json`: the three built-in layouts joined into one railway of about 50 sections in three areas
- The plant: cabs on trains, which a computer drives and which brake when it goes quiet, odometry, changing ends, the radio channel, and `authorityOverrun`
- Movement authority in the area: registering trains, granting authority through cleared routes, renewing it as a lease, shortening it when a route is cancelled, and releasing locks when a train reports it has stopped
- The on-board computer, one per train, as a sharded entity
- Handoff of a train from one area to the next
- Timetables as data, with a schema, and the dispatcher: automatic route setting, holding, dwell, changing ends, and deadlock avoidance on the single line
- The cluster in one process: the plant on a member of its own, three nodes, and killing and restarting a node
- The dev view and an example for all of it, decision records 0011 to 0015, and updates to 0001, 0002, 0005, 0006, 0009 and 0010

Out of scope (later milestones):

| Item | Milestone |
| --- | --- |
| The signalling panel, the Web Worker, the demo site | 3 |
| A timetable that repeats for ever, for the demo site | 3 |
| Rehearsal, invariants as Rehearsal checks, faults drawn from a seed | 4 |
| Radio delay and loss as faults, clock drift on every node, lamp and points failures | 4. This milestone tests loss by cutting one train's radio by hand, and drift with one skewed clock |
| Odometry error, and cross-checks between reported positions and occupancy | 5 |
| Separate processes, TCP and Postgres | 7 |
| Direction-of-traffic locking on the single line in the interlocking | Not planned (open question 9) |
| Shunting, permissive moves, joining and splitting trains | Not planned |

Design for these without building them. In particular:

- **Every message between entities is idempotent and repeated until its effect is seen,** since Troupe delivers at most once. Milestone 4 then drops and delays any of them without new code.
- **Each train's computer reads time from its own node's clock,** and each area from its own, so milestone 4's drifting clocks need no change. The authority's margin is designed for that drift now.
- **The radio is a plant-owned channel per train,** so milestone 4 cuts, delays and drops its messages in the plant, where faults of the railway's own belong.
- **The cab shows the end of authority, and the plant records it,** so milestone 4's authority invariants read the plant's record, never the control system's state.
- **A train's reported position is used only where occupancy agrees with it,** so milestone 5 can make it lie without a rule here trusting it alone.

## Design

### Repo shape

New folders, with the same fences as milestone 1, in `eslint/fences.js`:

```
src/
  layout/        + boundaries, fringes and single-line stretches        (imports nothing else here)
  timetable/     the timetable format, schema and checks               (imports layout)
  field/         + the cab's messages and the radio's                   (imports layout)
  plant/         + cabs, odometry and the radio                         (imports layout, field)
  interlocking/  + fringe locks, trains and authority                   (imports layout, field)
  train/         the on-board computer                                  (imports layout, field)
  dispatcher/    the dispatcher                                         (imports layout, timetable, interlocking)
  sim/           + the cluster: a plant member and three nodes          (imports all of the above)
timetables/      the built-in timetables, as JSON
```

- **`plant/` imports none of `interlocking/`, `train/` or `dispatcher/`, and none of them imports `plant/`** ([0001](decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)). The on-board computer is part of the control system: it learns where its train is from the cab's odometry and moves it through the cab's controls, as the interlocking does through the field.
- **`interlocking/` and `train/` don't import each other.** They talk over the radio, whose messages are in `src/field/radio.ts`, since the plant carries them. The dispatcher imports the interlocking's protocol, to set routes and read status, and nothing imports the dispatcher.
- `test/lint-fences.test.ts` grows a planted import for each new fence.

### Time and chance

As milestone 1 ([0003](decisions/0003-every-source-of-time-and-chance-is-injected.md)). In the cluster, every node's system, and the plant's, run on one scheduler in tests and the example, the test kit's `ManualScheduler`, and on a `scaledScheduler` over a real one in the dev view. The plant keeps its own random stream, and each node's system gets its own `seededRandom`. A node can be given a `scaledScheduler` over the shared one, at a rate a little off 1, to stand for a clock that drifts.

### Areas that meet

Milestone 1's layouts are one area each, and its checks forbid a route, an overlap or an approach to cross into another. Milestone 2 keeps routes inside one area ([0002](decisions/0002-an-interlocking-area-is-the-sharded-entity.md)) and lets the rest cross ([0013](decisions/0013-areas-meet-at-the-fringe.md)).

- **A signal belongs to the area it faces into,** the area of the track it protects: that area commands its lamp, and its routes are that area's. Milestone 1 placed a signal in the area of the section it stands on, which was the same thing while every layout had one area.
- **A boundary signal** stands at a joint between two areas, facing into one of them. A route in the area behind it may end at it, and that's a boundary route. Its sections are all in its own area. Its exit signal and its overlap are in the neighbour.
- **An approach may run back into a neighbour,** and an overlap on into one. An overlap that does may not hold points: the check says so, and boundaries go on plain line.
- **An area's fringe** is the neighbour's sections that its routes' approaches and overlaps run over. The field reports them to the area as well as its own objects, read-only. The area never commands anything in a neighbour.
- **Conflicts are global.** The conflict table is computed over every route in the layout, as in milestone 1, so a route in one area and a boundary route in the next conflict when the boundary route's overlap and the first route meet, by milestone 1's rules.
- **Single-line stretches** are listed by hand in the layout, as `"singleLines": [{ "id": "SL1", "sections": [...] }]`, each a run of track trains use in both directions with nowhere to pass. The dispatcher reads them ("Deadlock"). Derivation can't tell a single line from a siding, so they're data.

**Fringe locks.** A boundary route can't clear its signal until its overlap is locked, and only the neighbour can lock it:

1. Each area tells each neighbour, every cycle, the overlaps it wants locked there: `{ type: 'fringeWanted', from, routes: [{ route, setting }] }`. What it wants is derived from its state, never journaled, like its outputs.
2. The neighbour grants each new one that doesn't conflict with its own routes or the other fringe locks it holds, by the conflict table, and journals `fringeLocked`. It refuses the rest. It answers every `fringeWanted` with the locks it holds for that neighbour and the ones it refused.
3. A lock the neighbour holds and the wanting area no longer lists is released, and journaled `fringeReleased`. So a lost message, or either area restarting, ends with both agreeing again within a cycle or two.
4. While it holds a fringe lock, an area refuses a `setRoute` that conflicts with it, with `{ reason: 'conflict', with: <the boundary route> }`.
5. A boundary route whose overlap is refused is released at once, and the `setRoute` that set it is answered with `{ reason: 'fringeConflict', with }`. One whose neighbour doesn't answer stays set with its signal at danger, and `setRoute` answers `{ ok: true }` only once the lock is granted, or `neighbourUnavailable` after `fringeTimeoutMs` (2,000 ms), leaving the route set for the caller to cancel.
6. The wanting area journals what the neighbour's answers tell it, as `fringeHeld`, only when that changes what it believes, and `started` forgets it, as it forgets indications ([0009](decisions/0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md)). A boundary route's signal shows proceed only while its overlap is known to be held, so outputs stay a function of state. Not knowing sends the signal to danger but doesn't move the route to `releasing`, so a cleared boundary route clears again after a restart once the neighbour answers. A refusal is journaled as `fringeRefused`, followed by `routeReleased` for a route whose signal never cleared. One that had cleared keeps its locks, since a train may be on its way.

The overlap's release follows milestone 1's rules, on fringe occupancy, and then the wanting area stops listing it. A boundary route's overlap is released by its timer, since whether the next route has cleared, which milestone 1 releases it on sooner, is the neighbour's knowledge (open question 12).

### The demo network

`layouts/network.json`, written by hand, about 50 sections in three areas, with ids prefixed by their area, such as `J_T3` ([0006](decisions/0006-layouts-are-sized-for-the-signalling.md)):

- **`junction`**, the double junction: a double-track main line from the west edge, and a double-track branch from the south edge joining it on the flat.
- **`single`**, the single line: east of the junction the two main lines close to one, which runs through a passing loop and on to the terminus. Two single-line stretches, one each side of the loop.
- **`terminus`**: the single line opens out to the two-track approach and three platforms at buffer stops.

The boundaries are on plain double track between the junction and the single line, and on the single line short of the terminus throat, with boundary signals both ways at each. Its conflict fixture is written by hand: the pairs inside each area follow the built-in layout it came from, renamed, and the pairs across a boundary are checked from the drawing.

### The plant: cabs, odometry and the radio

**Cabs.** A train's driver can now be `{ kind: 'cab' }`, as well as milestone 1's lineside driver and the by-hand test helper. A cab train is driven by the controls in its cab, which the on-board computer works through the field:

```ts
/** Computer to cab, a control of its own, apart from FieldControl, so no area's field can drive a train. */
export type CabControl =
  | { type: 'drive'; train: TrainId; targetSpeed: number; authority: CabAuthority }
  | { type: 'changeEnds'; train: TrainId };

/** What the cab's display shows: the end of authority, or none, which means stand still. */
export type CabAuthority = { end: { signal: SignalId } | { joint: JointId } } | null;
```

- **A cab train is placed held,** with nothing on its display, by `placeTrain` with `driver: 'cab'`. It's driven only through its cab: `driveByHand` refuses it.
- **The cab falls to safe.** A cab that hasn't been sent `drive` for `cabHoldMs` (2,000 ms) brakes to a stand at the train's service rate, as a signal's lamp drops to danger after `holdMs` ([0010](decisions/0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)), and the record says so (`cabHeld`). A `drive` after that releases it.
- **The cab's display is recorded.** Every change of the authority a cab shows goes in the plant's record, with its time, so milestone 4 can judge authority against lamps on the plant's history.
- **`changeEnds`** turns a train that's standing still: its head becomes the end that was its tail, and its direction reverses, and the cab's display clears, since the cab at the other end shows nothing until the computer drives it. On a moving train it's ignored, with a warning in the record.
- **Odometry.** A cab train's computer reads it through the cab: its head as a section, an offset and a direction, and its speed, as the plant knows them, with the train's length and rates and what its display shows. Or that the train has `gone`. Exact in this milestone; milestone 5 can add error. `TrainId` and `TrainHead` are the field's types, since the cab and the radio carry them.

**The cab actor.** `cabActor(plant, train)` fronts one train's cab, as the field actor fronts an area: `subscribe` with a reply ref, then an odometry report on each tick something changed and a full one every `cycleMs`, and `drive` and `changeEnds` passed to the plant.

**The radio.** `radioActor(plant, train)` is one train's radio link, the only way between its computer and the areas. It carries messages both ways after `radioLatencyMs` (100 ms), and drops them while the link is cut, when they're sent or when they'd arrive. `cutRadio(train, cut)` is on `Plant` for tests, as `occupyByHand` is. The radio reads nothing it carries, and the plant records each cut and restore. It puts its own ref on each report's `replyTo`, so every answer comes back over the air, and a cut drops it too.

**Incidents.** Two change:

| Incident | When |
| --- | --- |
| `spad` | A train driven by sight, by the lineside driver or by hand, passes a signal showing danger |
| `authorityOverrun` (new) | A cab train's head passes the end of authority its cab shows, or it moves while its cab shows none, recorded once until it stands or is given an authority. A train shown authority to the edge of the layout runs off there without one |

A cab train doesn't read lamps. Lineside signals are drawn from the routes the interlocking sets, and stay for trains driven by sight and for the panel ([0011](decisions/0011-movement-authority-is-a-lease.md)). So a lamp that drops to danger in front of a cab train holding authority past it, because its area went quiet, isn't a SPAD.

### Movement authority

An area grants a train **movement authority**: permission to run to an end, a signal or the end of the track, along the routes the area has set for it, until a deadline. It's a lease, and timed as Troupe's are ([0011](decisions/0011-movement-authority-is-a-lease.md)):

- **The train asks, and measures from when it asked.** Every `renewMs` (5,000 ms), and at once when it needs to, the train sends a `report` with a sequence number, noting the time on its own clock. The area replies with the authority and `ttlMs` (60,000 ms). The train's deadline is the time it sent the report plus `ttlMs` minus `marginMs` (5,000 ms), on its own clock. The area counts the authority live until the time it granted it plus `ttlMs`, on its own clock. The grant comes after the report was sent, so the train's deadline is always earlier, by at least the margin, as long as the two clocks drift apart by less than the margin over `ttlMs`. No two clocks are compared.
- **The train is always able to stop in time.** Its computer keeps the train on a braking curve that would stop it short of the end of authority, and short of its deadline, after `cabHoldMs` of running on at its current speed. So if the computer dies, the cab brakes and the train still stops within its authority.
- `ttlMs` must be longer than any train takes to stop from line speed, or trains never reach it. The area checks it against the layout's line speed and the slowest braking it's given, and throws at once if not.

#### The radio protocol

```ts
/** Train to area, over the radio. */
export type RadioUplink =
  | {
      type: 'report';
      train: TrainId;
      seq: number;
      head: TrainHead;
      speed: number;
      length: number;
      /** The version of this area's authority the train holds, or 0 for none. */
      holds: number;
      /** A shortened version the train couldn't accept, since it can't stop short of it. */
      refused?: number;
      replyTo: ActorRef<RadioDownlink>;
    };

/** Area to train, over the radio. */
export type RadioDownlink =
  | {
      type: 'authority';
      area: AreaId;
      inReplyTo: number;
      version: number;
      /** The track the authority covers, from the train's head, and where it ends. */
      steps: readonly Step[];
      end: { signal: SignalId } | { joint: JointId } | { boundary: SignalId; next: AreaId };
      ttlMs: number;
      /** Present once the next area has accepted the train at the boundary the authority ends at. */
      accepted?: true;
    }
  | { type: 'noAuthority'; area: AreaId; inReplyTo: number; why: NoAuthorityReason };
```

A train that has heard nothing for a while just keeps reporting. Every report is also a renewal, an acknowledgement, and the train's position, so nothing else needs to be repeated.

#### Events, in the area's journal

The area journals what it decided about trains, and only that ([0009](decisions/0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md)):

```ts
| { type: 'trainRegistered'; train: TrainId; berth: SignalId }
| { type: 'trainAccepted'; train: TrainId; at: SignalId; from: AreaId }
| { type: 'authorityGranted'; train: TrainId; version: number; routes: readonly RouteSetting[]; end: AuthorityEnd }
| { type: 'authorityShortened'; train: TrainId; version: number; end: AuthorityEnd }
| { type: 'shorteningRefused'; train: TrainId; version: number }
| { type: 'authorityAcknowledged'; train: TrainId; version: number }
| { type: 'trainStopped'; train: TrainId; route: RouteId; setting: number }
| { type: 'trainLeft'; train: TrainId }
| { type: 'authorityLapsed'; train: TrainId; version: number }
| { type: 'fringeLocked'; route: RouteId; setting: number; by: AreaId }
| { type: 'fringeReleased'; route: RouteId; setting: number; by: AreaId }
| { type: 'fringeHeld'; by: AreaId; routes: readonly { route: RouteId; setting: number }[] }
| { type: 'fringeRefused'; route: RouteId; setting: number; with: RouteId }
```

- **The journal never lags the authority.** An authority that reaches further is journaled before it's sent, as `signalCleared` is before the lamp shows proceed. So after any restart, the area knows how far every train may think it can go.
- **A lapse is journaled.** When an authority's deadline passes on the area's clock unrenewed, the area journals `authorityLapsed` and forgets the train, so a train heard again later, or after a restart, isn't renewed over routes released since. It registers again from a berth. (T5 added this.)
- **Renewals aren't journaled.** A renewal only moves a deadline. On recovery, the area counts every authority it had granted as live until `ttlMs` after it started, since it can't know when it last renewed one. That's the safe side, as approach locking's timer restarting in full is.
- **Positions aren't journaled.** Each train's last report is kept beside the state, per run, as when each object was last heard is (milestone 1's open question 3). Decisions made on a report, such as `trainStopped`, are journaled.

#### Granting

1. **Registering.** A train the area doesn't know reports from a berth: its head in the section right behind one of the area's signals, facing it. The area registers it if that section is known occupied, and no other train holds authority over it, and replies with an authority that ends at that signal, so it stands. A train placed at the start of a timetable registers this way. So does a train the area knows that has just changed ends: standing at a berth whose signal its authority doesn't end at, with no authority beyond the section it stands in.
2. **Extending.** When a route from the signal a train's authority ends at has cleared its signal, the area extends that train's authority to the route's end, and journals `authorityGranted`. Only one train can hold authority to a given signal: a route clears once per setting, and a berth registers one train. The area checks this as it folds, and a test checks it on every event.
3. **Shortening.** When a route a train holds authority through is cancelled, the area shortens the authority to the route's entrance signal and journals `authorityShortened`. The train accepts it if it can stop short of the new end, and says so in its next report, which the area journals as `authorityAcknowledged`. If it can't, it says so, the area journals `shorteningRefused`, and goes on renewing the authority as it was, and the train runs through the route.
4. **Release.** A route that any train's authority may still reach into is never released: not by approach locking's timer, not by cancelling. An authority stops reaching into a route once a shortening is acknowledged, or its deadline has passed on the area's clock, or the train's tail has left the route. Then milestone 1's rules apply as before.
5. **Stopping.** A train that reports it's standing still, with its head in a route's last section, which is occupied, releases that route's overlap at once (`trainStopped`), rather than after `overlapReleaseMs`, and an approach-locked route whose approach holds only that train, standing short of the signal, is released at once. A route to the end of the track that holds only the section the train stands in is released at once too, so a train at buffers can leave by the route out, which conflicts with it. Milestone 1's timers stay for trains driven by sight.

### The on-board computer

One per train, a sharded entity of type `train` with the train's id. It's an ordinary actor, not a persistent one: it keeps nothing it couldn't learn again ([0012](decisions/0012-a-trains-computer-keeps-nothing.md)). On every start it:

1. subscribes to its train's cab, and waits for odometry;
2. finds its area from the section its head is in, and reports to it;
3. drives on whatever authority comes back, which after a restart is the authority the area remembers, renewed.

Until it has authority, it sends `drive` with a target speed of 0 and no authority, so the cab holds the train standing.

**Each cycle** (`cycleMs`, 500 ms) it sends the cab `drive`, with a target speed and the authority to display. The target speed is the lowest of the line speed, the train's maximum, the speed from which it could stop short of the end of authority after `holdMs` at that speed, and the speed from which it could stop before its deadline after `holdMs`. `holdMs` is `cabHoldMs` plus two of the plant's ticks, for the drive to take effect and the hold to be noticed. When the authority ends at a signal or buffers, it stops 20 m short, as the lineside driver does (`STAND_OFF`). At the edge of the layout it doesn't stop.

**Areas.** A train holds authority from at most two areas: the one it's in, and, during a handoff, the one ahead. Its end of authority is the end of the run of authority from the first, then the second, so long as they meet at the boundary signal. It reports to each every `renewMs`, and each renews its own part.

**Changing ends.** On `{ type: 'changeEnds', berth }` from the dispatcher, a standing train with no authority beyond the section it stands in sends the cab `changeEnds`, drops its authority, and registers again at `berth`, facing the other way. A train already standing at `berth` has turned, so a repeated message does nothing. The area registers a train it knows again at a berth on the same terms, and lets the route into a platform at buffers go as soon as the train stands in it ("Granting").

**Leaving the railway.** When its odometry says its train has gone off the edge, it stops itself, and sharding forgets it.

### Handoff between areas

A train crosses a boundary without stopping when the next area accepts it before the current area's authority, ending at the boundary signal, would make it brake:

1. When the current area extends a train's authority over a boundary route, it ends the authority at the boundary signal with `{ boundary, next }`, and tells the next area to expect the train: `{ type: 'expectTrain', train, at, from }`, repeated each cycle until answered. Which trains have been accepted is per run, not journaled, so after a restart it asks again.
2. The next area journals `trainAccepted` and replies `{ type: 'trainExpected', train, at, from }`. `trainAccepted` gives the train authority to that signal, over its berth, as a registration there would, and counts as a renewal, so a train that never reports lapses. It refuses, by not answering, while another train's authority ends at the signal or covers its berth. A train it knows already is answered at once.
3. The current area tells the train at once, and in every renewal after, that the next area has accepted it: `accepted: true` on the radio's `authority`. The train starts reporting to the next area as well.
4. When the next area clears a route from the boundary signal, it grants the train authority over it, as for any train registered at the signal. The train's end of authority moves on past the boundary.
5. Once the train's tail has left the current area, and every section of that area's routes behind it has released, it journals `trainLeft`, and answers the train's next report `noAuthority` with `why: 'left'`, so the train stops reporting to it. It doesn't wait for a boundary route's overlap, which is beyond the signal the train has passed and still releases on its timer (open question 12).

If the next area never answers, the train runs to the boundary signal and stops there, which is safe. When the next area comes back, it picks up from step 2.

### The dispatcher

One persistent entity of type `dispatcher` with the fixed id `main`, which stands in for a cluster singleton (roadmap, "Asks of Troupe"; [0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). It reads the timetable, watches the areas, and sets routes. It never commands the plant, and it has no power the signaller in milestone 3 won't have: everything it does is a `setRoute`, a `cancelRoute` or a train's `changeEnds`.

**Timetables are data,** as layouts are ([0005](decisions/0005-layouts-are-data.md)): a JSON file in `timetables/`, checked by a Zod schema and its generated JSON Schema, and checked against its layout.

```jsonc
{
  "$schema": "./timetable.schema.json",
  "id": "network-hour",
  "layout": "network",
  "trains": [{ "id": "u1", "length": 120, "maxSpeed": 25, "acceleration": 0.6, "braking": 0.7 }],
  "workings": [
    {
      "headcode": "1T01",
      "train": "u1",
      "starts": { "enters": "J_J1", "at": 0 },
      "routes": ["J_S1-J_S3", "J_S3-L_S1", "L_S1-L_S4/P1R" /* … */],
      "calls": [{ "signal": "T_S5", "dwell": 120 }],
      "forms": "2W01",
    },
  ],
}
```

- A working starts by entering at an edge of the layout, or standing at a signal, at a time in seconds. It ends by leaving at an edge, or by forming another working after changing ends at a call.
- `calls` stop the train at a signal for at least `dwell` seconds, and optionally not before a time.
- Checks, each naming the working: every route is real, each starts at the signal the one before ends at, calls are at signals on the path, a working that forms another ends where that one starts, facing the other way, and no train has two workings at once.
- `starts.enters` is carried out by the sim, not the dispatcher: placing a train on the railway is the plant's business. The sim places it on the edge section once that's clear, and wakes its computer.

**What it does,** every `pollMs` (1,000 ms):

1. Asks each area for its status, through `pipeToSelf` with a timeout, and learns from it where each train's authority ends and which routes are set.
2. For each train whose authority ends at a signal where its working continues, whose dwell there is over, and whose next route isn't set: asks that route's area to set it. Trains go in timetable order, so the earliest-due train asks first.
3. A refused route is asked for again on the next poll. That's holding: a train waits at its signal while its route conflicts with another's.
4. At a call where the working forms another, once the dwell is over, tells the train `changeEnds`, naming the signal the working it forms starts at.

It journals its decisions only: each working started, each call it has seen the train stop at and when, each departure, and each single-line stretch it claims and releases. Where trains are it learns again from the areas after a restart.

**Deadlock.** The single line is where two trains can each wait for the other for ever, with nothing unsafe happening. The dispatcher prevents it: it doesn't ask for a route onto a single-line stretch until it has claimed the stretch for that train, and a place to stand beyond it, a loop line or a platform. It claims a stretch only when no other train holds or has claimed it, and releases the claim once the train's tail has left it. Claims are journaled, so a restarted dispatcher doesn't give one stretch to two trains. The interlocking doesn't know about claims: a dispatcher that gets them wrong can deadlock the railway but can't make it unsafe, which milestone 4's liveness invariants are for.

### The cluster in one process

`createNetwork(options)` in `src/sim/` builds the whole railway as a cluster ([0015](decisions/0015-the-plant-is-a-cluster-member-of-its-own.md)):

- **The plant's member.** One system, `plant`, joins the cluster and hosts the entity types the plant fronts: `field` (one per area), `cab` and `radio` (one per train). They close over the plant. It hosts nothing of the control system, and the tests never kill it.
- **Three nodes,** `node-1` to `node-3`, each its own system, which host `area`, `train` and `dispatcher`, all with `remember: true`, so a killed node's entities start on the others as soon as their shards do, without waiting for a message. Each initialises the plant's types with `host: false`, to reach them.
- **Refs come from sharding.** An area's definition closes over `fields.ref(area)`, `areas.ref(neighbour)` and `radios.ref(train)`, which work from any node. It subscribes to the field with its own sharding ref, so the field reaches it wherever it lives.
- **Which node holds what.** Each node passes its own name into the entity definitions it makes, and an area's or a train's status says which node it's on. Troupe has no public way to ask (open question 3).
- **Membership and leases** a tenth of Troupe's defaults in tests, as Steadfast's tests use, and Troupe's defaults in the dev view.
- **Killing a node** is `kill -9`: its system is terminated with no leave, and it loses the shared journal and shard store at once, through a gate, as a dead process would. `startNode` starts it again on a fresh system, and it rejoins.
- **One process, one scheduler.** The tests and the example run every system on one `ManualScheduler`, with a loop that drains them all, as Troupe's `ManualScheduler` TSDoc gives it and Steadfast's tests do. It lives in `src/sim/`, beside `createNetwork`, since milestone 3's worker runs the same thing. It's handed one real turn of the event loop, `turn`, since `src/` names no timers of its own: `setImmediate` in Node, and the worker's own in milestone 3.

`createSim` from milestone 1 stays for one area on one system, and the interlocking's own tests keep using it.

## Tasks

Do these in order. Each one ends with passing tests.

| Task | Status | Commit |
| --- | --- | --- |
| T1. Three nodes: milestone 1's railway, sharded | Done | e5e5aca |
| T2. Areas that meet, and the demo network | Done | 12de1f0 |
| T3. Fringe locks | Done | 12bcc06 |
| T4. The plant: cabs, odometry and the radio | Done | bbe41e8 |
| T5. Movement authority in the area | Done | fc8e83f |
| T6. The on-board computer | Done | 7ed3539 |
| T7. Handoff between areas | Done | bcc1b22 |
| T8. Timetables and the dispatcher | Done | 328275c |
| T9. The timetable on three nodes | Done | aa4303b |
| T10. The dev view, the example and the README | Done | 63a1dd8 |

### T1. Three nodes: milestone 1's railway, sharded

Before anything new, prove the plumbing: milestone 1's areas and field as sharded entities on the cluster, with the lineside driver.

- `src/sim/`: `createNetwork` with the plant's member and three nodes, the `field` and `area` types, `killNode` and `startNode`, and the loop over every system on one `ManualScheduler`
- Area status says which node the area is on
- Decision record 0015, Proposed

**Done when** tests cover:

- [x] Milestone 1's outcome runs on the double junction with its area on a cluster of three nodes, and the plant records no incident.
- [x] Every message between nodes is a JSON value plus refs, checked as T5 of milestone 1 checks the field's.
- [x] Killing the node that holds the area drops its signals to danger within `holdMs`, a train approaching them stops short, the area recovers on another node from its journal, and the train carries on once its route clears again.
- [x] A killed node started again rejoins, and the cluster is three nodes once more.

### T2. Areas that meet, and the demo network

- `src/layout/`: signals in the area they face into, boundary routes, approaches and overlaps across a boundary, fringes, `singleLines`, and the checks for each. `npm run schema`.
- `layouts/network.json`, its routes fixture and its hand-checked conflict fixture
- A small two-area layout in the tests, for what the network doesn't show

**Done when** tests cover:

- [x] Every new check rejects a layout that breaks it, with a message naming the object: a route whose sections leave its area, an overlap with points that crosses a boundary, a single-line stretch that isn't a run of track.
- [x] The built-in layouts still load, with the same routes and conflicts.
- [x] The network loads, and its derived routes, fringes and conflicts match its fixtures, both ways.
- [x] A boundary route and a route in the neighbour that meets its overlap head-on conflict.

### T3. Fringe locks

- The field reports each area's fringe sections with its own
- `fringeWanted`, `fringeLocked` and `fringeReleased`, the `fringeConflict` and `neighbourUnavailable` refusals, and conflicts against fringe locks
- An area's neighbours as refs in its options. `createSim` and `createNetwork` both wire them.

**Done when** tests cover, on the two-area test layout in one process:

- [x] A boundary route's signal clears only once the neighbour has locked its overlap, and its overlap releases by milestone 1's rules on fringe occupancy.
- [x] The neighbour refuses a route that conflicts with a fringe lock it holds, and refuses a fringe lock that conflicts with a route it has set.
- [x] A lost `fringeWanted` or reply, and a restart of either area at any event, end with both areas agreeing on every lock within two cycles.
- [x] No test that runs a train ends with an incident.

### T4. The plant: cabs, odometry and the radio

- `src/field/`: `drive`, `changeEnds`, `CabAuthority`, odometry, and the radio's messages
- `src/plant/`: the cab driver, `cabHoldMs`, the display in the record, `changeEnds`, `authorityOverrun`, `spad` for trains driven by sight only, `cabActor`, `radioActor`, and `cutRadio`

**Done when** tests cover:

- [x] A cab train runs at the target speed it's sent, and brakes to a stand when `drive` stops for `cabHoldMs`.
- [x] Each change of the cab's display is in the record.
- [x] `authorityOverrun` is recorded when a cab train is driven past the end its cab shows, and when it moves with none. A cab train past a lamp at danger isn't a SPAD.
- [x] `changeEnds` turns a standing train, and is ignored on a moving one.
- [x] The radio delivers both ways after `radioLatencyMs`, drops everything while cut, and records each cut.
- [x] Every message through the cab and the radio actors is a JSON value plus refs.

### T5. Movement authority in the area

- `src/interlocking/authority.ts`: registering, extending, shortening, acknowledgement and refusal, release held by live authority, `trainStopped`, and `trainLeft`, all pure, beside milestone 1's release
- The events in "Events, in the area's journal", the area's per-run reports, and status with each train
- Bump `AREA_SNAPSHOT_VERSION`
- Decision record 0011, Proposed

A test drives the radio by hand here: the computer is T6's. `trainAccepted` waits for T7, which is what first sends it.

**Done when** tests cover:

- [x] A train reporting from a berth is registered and given authority to the signal ahead, and a report from anywhere else, or from an unoccupied section, isn't.
- [x] When a route clears, the train whose authority ends at its entrance has it extended to the route's end, and `authorityGranted` is in the journal before the train hears.
- [x] No two trains ever hold authority to one signal, checked after every event.
- [x] A cancelled route shortens the authority through it. The route is released once the shortening is acknowledged, or once the authority's deadline has passed on the area's clock, and never before. A refused shortening keeps the route until the train has run through.
- [x] A restarted area counts every authority it granted as live for `ttlMs` from the restart.
- [x] A train reported standing in a route's last section releases the overlap at once.
- [x] `ttlMs` shorter than a train's stopping time from line speed throws when it's passed in.

### T6. The on-board computer

- `src/train/`: the computer as an actor, its braking curves, reporting and renewal, its deadline with the margin, holding authority from two areas, `changeEnds`, and leaving
- The area registers a train again once it has turned round at a berth, and releases a route to the end of the track once a train stands in its last section, so the route out can be set
- `createSim` starts and stops trains' computers, on another system if a test gives one
- Decision record 0012, Proposed. Update 0010 with the cab.

Holding authority from two areas is built and unit tested here. T7 runs a train across a boundary on it.

**Done when** tests cover, on one area in one process:

- [x] A train registers, waits, and runs through each route as it's set, stopping 20 m short of each end of authority, with no incident.
- [x] A train whose renewals stop, by cutting its radio, is standing still before its deadline, and before the area's.
- [x] With the train's clock 5% slow and the area's true, the train still stops before the area counts its authority over. At 15% slow, past what the margin allows, the train is still running when the area counts its authority over, which shows the margin is what keeps it safe. (Planned at 10%, but a live computer stands `holdMs` before its deadline, which adds to the margin: it's safe to about 12% slow, so 10% showed nothing. See [0011](decisions/0011-movement-authority-is-a-lease.md).)
- [x] A train whose computer stops brakes on its own within `cabHoldMs` and stops within its authority. Its computer started again picks up the same authority and runs on.
- [x] A train at a terminus platform changes ends, registers facing out, and departs.

### T7. Handoff between areas

- `expectTrain`, `trainAccepted`, `end: { boundary, next }`, reporting to two areas, and `trainLeft`

**Done when** tests cover, on the two-area test layout in one process:

- [x] A train crosses the boundary without its speed dropping, when the next area's route is set in time, and the plant records no incident.
- [x] A train whose next area doesn't answer stops at the boundary signal, then carries on when it answers.
- [x] A restart of either area at any event of a crossing still ends with the train across and both areas' routes released.
- [x] The current area keeps the train until its tail has left, and not after.

### T8. Timetables and the dispatcher

- `src/timetable/`: types, the Zod schema, `loadTimetable(json, layout)` with every check, and `npm run schema` writing `timetables/timetable.schema.json` too
- `timetables/network-hour.json`: about an hour of trains on the demo network, 8 trains, with crossings at the loop, two workings that meet at the junction's diamond, and trains turning round at the terminus
- `src/dispatcher/`: the persistent dispatcher, its polling, route setting, holding, calls, `changeEnds`, and single-line claims
- The sim places entering trains on their edge section when it's clear, and wakes their computers
- Decision record 0014, Proposed. Update 0005 for timetables.

**Done when** tests cover, on the demo network in one process:

- [x] Every check rejects a timetable that breaks it, with a message naming the working, and the committed JSON Schema matches the Zod schema.
- [x] The whole timetable runs to its end, every train calls where it should for at least its dwell, and the plant records no incident.
- [x] Two trains whose routes conflict are taken in timetable order, and the second waits at its signal.
- [x] No single-line stretch is ever claimed for two trains, or held by trains facing both ways, checked after every event. A timetable that would deadlock without claims runs to its end with them.
- [x] A dispatcher restarted at any minute of the run ends the timetable the same way, a little later at most.

T8 settled or changed, beyond the list above:

- In T8 the dispatcher is a plain persistent actor, spawned by the sim as `dispatcher`, with the journal `dispatcher-<timetable id>`. T9 makes it the sharded type `dispatcher`, with the id `main`.
- An area's status includes each known train's last report, its head and speed. The dispatcher sees calls from it, as a train standing on the berth section facing the signal.
- A train that starts standing at a signal claims the section it stands on, and a claimed stretch comes with the place beyond it, the end of the first route past the stretch ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)).
- A train's later workings must each be formed by the one before, so no train leaves the railway and comes back.
- **The interlocking releases more.** A train standing alone in its route's last section, with the overlap gone, lets the whole route go, not only at buffers. Without this, the hour deadlocked at the loop: a train standing on the main line kept its route set, which conflicted with the opposing train's route into the loop line ([0011](decisions/0011-movement-authority-is-a-lease.md)).
- **An area forgets a train's report when it lets the train go.** The restart test found a train coming back to an area a quarter of an hour later. The area answered its old report, and the train dated its new authority from it, already expired. The handoff test now checks for this.
- Open question 13 is settled: the sim places entering trains standing.

### T9. The timetable on three nodes

- `area`, `train` and `dispatcher` as sharded types on `createNetwork`, with `remember: true`, and the plant's `cab` and `radio` types
- `test/network.test.ts`: the outcome, the timetable on three nodes
- Measure events per area per train-hour on the network, and the test's run time (open questions 7 and 8)

**Done when** tests cover:

- [x] The timetable runs to its end on three nodes, with the same calls as in one process, and no incident.
- [x] Killing each node in turn, at several times in the run, ends the timetable with no incident. The killed node's areas' signals drop to danger within `holdMs`, its trains stop within their authority, and its entities come back on the other two.
- [x] A train whose area's node is killed while it's running, and whose authority reaches far enough, runs on without stopping while the area fails over.
- [x] A killed node started again takes shards back, and the run ends as before.
- [x] Every message between systems is a JSON value plus refs.

T9 settled or changed, beyond the list above:

- **Waking entities.** The computer and the dispatcher take a `wake` message that does nothing, so its first delivery starts the entity. The plant's member wakes every cab train's computer and the dispatcher every `wakeMs` (5 s), since a wake can be lost. The timetable's time 0 is when every member is up, which `timetableStartsAt()` gives.
- **The kills run on 45 s leases.** Long enough for a killed node's trains to brake to a stand, about 39 s for the slowest from its top speed, and short enough for their computers to come back within the authority's 60 s. On 60 s leases a train braked to a stand between berths, came back to find its authority lapsed, and couldn't register again: failover must be quicker than the lease ([0011](decisions/0011-movement-authority-is-a-lease.md)). A train stranded between berths needs a signaller to move it, which milestone 3's panel must offer.
- **A computer drives nothing until an area answers.** A node started again takes shards back by handoff, which restarts computers on trains running at speed. Each blanked its cab's display on start, which the plant recorded as `authorityOverrun` ([0012](decisions/0012-a-trains-computer-keeps-nothing.md)).
- **The dispatcher cancels routes left with nothing to do** ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). A route a train ran through while its area was down stays `releasing` for good, since the area never saw its sections release. And an area that comes back while its train is already past the boundary asks the neighbour to expect it again, and a neighbour that has let the train go accepts it. Routes the dispatcher then sets for it stay cleared after the phantom authority lapses. Either one stopped the hour.
- **One node may hold no area.** Three areas placed by rendezvous hashing over three nodes leave `node-3` with trains only, so the kill tests wait until the node they kill holds something.
- Open questions 7 and 8 are settled, below. Open question 14 is new.

### T10. The dev view, the example and the README

- `dev/`: the network and the built-in layouts, trains labelled by headcode with their end of authority drawn, the node holding each area and train, kill and restart buttons per node, and the dispatcher on or off
- `examples/network/`: `npm run example:network`, the narrated demo in "Outcome", with `--kill` and `--at`
- The README: the network, the timetable, movement authority as a lease and why, and the glossary grown
- A CI step that runs the example, with and without a kill
- Records 0002, 0006, 0009 and 0011 to 0015 move to Accepted with their evidence, or stay Proposed with the milestone that will prove them

**Done when:**

- [x] `npm run example:network` runs the timetable and exits 0 with no incident, and with `--kill node-2 --at 20m` too, with the kill and the failover in its log.
- [x] `npm run dev` shows the network running the timetable on three nodes, and killing and restarting a node from the view works.
- [x] The README's commands work as written.

T10 settled or changed, beyond the list above:

- **The dispatcher on or off** is two new messages, `pause` and `resume`, journaled as `paused` and `resumed`, so a dispatcher that fails over while off stays off ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). Paused, it polls nothing, so it sets and cancels no routes and turns no train round. Trains still enter on the timetable and wait at their first signal, and routes are set by hand in the dev view.
- **The example kills on the kill tests' timings:** membership a tenth of Troupe's defaults, and 45 s leases, so the killed node's trains brake to a stand before their computers come back. The dev view uses Troupe's defaults, as the spec says. `--kill node-2 --at 20m` kills at the first moment from 20 minutes on that node-2 holds something. In network-hour it then holds the single line's area and the dispatcher, but no train, so the log shows the area fail over while the trains on the single line run on, on the authority they hold. Killing node-1 or node-3 at 5 or 30 minutes shows trains braking to a stand.
- The dev view's built-in layouts keep `createSim`, one area on one system, and trains are labelled by headcode there too.

## Definition of done

- [x] T1 to T10 are complete.
- [x] `npm run lint`, `typecheck`, `test`, `coverage` and `build` all pass, locally and in CI.
- [x] Line coverage is at least 90% for `src/`.
- [x] `src/` builds with no Node or DOM types, imports no Node built-ins, and reads no time or chance except through what it's handed.
- [x] `plant/` and the control system's folders never import each other, and `interlocking/` and `train/` never import each other.
- [x] Records 0011 to 0015 are written, and 0006 is Accepted on the demo network.

## Decision records

| Record | Proved by |
| --- | --- |
| 0011. Movement authority is a lease the area grants and the train holds, and lineside signals are for trains driven by sight (settles the roadmap's open question 2) | T5, T6's drift test, and T9 |
| 0012. A train's computer keeps nothing: the area knows what it may do and the plant where it is | T6's restart test and T9 |
| 0013. Areas meet at the fringe: each reads its neighbours' boundary sections, and locks overlaps in a neighbour by its consent, stated every cycle | T2, T3 and T7 |
| 0014. The dispatcher is one sharded entity with a fixed id, and avoids deadlock by claiming single-line stretches | T8 and T9 |
| 0015. The plant is a cluster member of its own, hosting the field, the cabs and the radio, and nothing of the control system | T1 and T9. Milestone 4 revisits it (open question 1) |

Updates: 0001 (the computer is control, the cab and radio are plant), 0002 (sharded across nodes), 0005 (timetables are data too), 0006 (proved by the network), 0009 (the journal never lags the authority), 0010 (the cab falls to safe).

## Open questions

1. **Where the plant lives in a cluster.** The plant needs a system to host the field, the cabs and the radio, and Troupe's refs only cross between cluster members, so this milestone makes it a member that hosts only plant types. It counts towards the majority, holds leases for its shards, and could in principle be partitioned or downed. That's fine while nothing faults it, but it's the roadmap's "a plant that faults don't touch" ask, and milestone 4's spec must decide whether Rehearsal can carry it as a client, or whether Troupe needs a third kind of participant.
2. **`host: false` still needs an entity.** A control node initialises `field`, `cab` and `radio` only to reach them, but `sharding.init` requires `entity` anyway, so the sim passes the real definition, which is never used. Small, and worth raising with Troupe if it's still awkward after T1: an `init` for routing only that takes no `entity`. T1 found the plant's member needs the same for `area`: each area subscribes to its field with its own entity ref, and an entity ref decodes only on a member that has initialised its type (Troupe's 0030), so the plant's member initialises `area` with `host: false` too.
3. **Which node holds an entity.** Troupe has no public way to ask, which Steadfast has asked for (`ownerOf`). Status reporting the node name, from the definition's closure, is enough for the tests and the dev view, and is app-level rather than a workaround. If Troupe adds `ownerOf`, use it in the tests and drop the closure.
4. **A cluster singleton for the dispatcher.** A sharded entity with a fixed id works, at the cost of a failover as slow as any entity's, during which trains run on routes already set and wait at the end of them. If that pause looks wrong on the demo site, raise singletons with Troupe in milestone 3.
5. **Lamps and milestone 4's invariants.** With cab trains, a lamp can drop to danger in front of a train that holds authority past it, when its area goes quiet, and that's safe. So milestone 4's `noSpad` applies to trains driven by sight only, and `noAuthorityPastDanger` should be judged against what the interlocking last commanded, which the plant's record says (`lamp` entries carry their cause), not against a lamp that dropped on its own. Restate both in milestone 4's spec.
6. **Trusting reported positions.** Registering, `trainStopped` and the handoff use a train's report, and each also requires occupancy to agree. Milestone 5's odometry faults will test whether that's enough.
7. **Journal size.** Milestone 1 measured about 15 events per train per route. Authority adds a few per route, and fringe locks a few per boundary crossing. T9 measures events per area per train-hour on the network, to check that snapshots every 500 still keep recovery short. **Settled in T9:** over network-hour on three nodes, 1.78 train-hours all told, the junction journals 279 events per train-hour, the single line 361 and the terminus 207. A snapshot every 500 events means a recovering area replays under two train-hours of its work, so 500 stays.
8. **How long the network test takes.** An hour of the network on virtual time is 36,000 plant ticks across four systems, with cyclic messages from every area, train and field. T9 measures it. If it's too slow for CI, run a shorter slice of the timetable in CI and the hour in a nightly job, rather than coarsening the tick. **Settled in T9:** the hour on three nodes takes about 15 s of wall time on an Apple M5 Pro, against 2 s in one process, and `test/network.test.ts`, four whole hours, about 48 s. The whole suite takes about a minute, so the hour stays in CI, and there's no nightly job.
9. **Deadlock in the interlocking.** Real single lines have direction-of-traffic locking in the interlocking, so no signaller can deadlock them. This milestone leaves it to the dispatcher, as the roadmap says, so a dispatcher bug shows up as a liveness failure in milestone 4 rather than being made impossible. Revisit if milestone 3's signaller, setting routes by hand, deadlocks the loop too easily.
10. **Timings.** Authority's `ttlMs` (60 s), `renewMs` (5 s) and `marginMs` (5 s), `cabHoldMs` (2 s), `radioLatencyMs` (100 ms), `fringeTimeoutMs` (2 s) and the dispatcher's `pollMs` (1 s) are plausible, not sourced, like milestone 1's. They're options, so milestone 4's hunt can vary them. The margin allows clocks to drift apart by up to about 8% over `ttlMs`, far more than real clocks do, and less than milestone 4 should test. A live computer, which stands `holdMs` before its deadline, is safe to about 12% (T6).
11. **Per-run state.** The area now keeps each train's last report beside its state, per run, as well as milestone 1's last-heard times. That's more weight on the ask already raised in Troupe's roadmap, and worth adding to it.
12. **Releasing a boundary route's overlap sooner.** Milestone 1 releases an overlap as soon as the train enters the next route under its proceed, and only falls back on the timer for a train that stopped or overran. At a boundary the next route is the neighbour's, so T3 uses the timer alone, which holds the neighbour's track for `overlapReleaseMs` after every crossing. T5's `trainStopped` shortens it for a stopped train. T7 should decide whether the neighbour says, in its answer, which of its routes from the boundary signal a train has entered, so the overlap can go as soon as milestone 1 would let it. **Settled in T7: the timer stays** ([0013](decisions/0013-areas-meet-at-the-fringe.md)). The answer could arrive late, after the boundary route had cleared again for the following train, and release that train's overlap. Making it safe would mean tying the answer to one train, which needs more handoff state than it's worth, since the timer only costs capacity. The area behind lets the train go without waiting for the overlap, so it doesn't hold the train for the timer either.
13. **Trains that enter at the edge.** A cab train is placed held with nothing on its display, so one placed moving records `authorityOverrun` on its first tick. T8's `starts.enters` must place trains standing, or let `placeTrain` take the authority the cab starts with, from the area that registered the train before it was placed. **Settled in T8: trains are placed standing.** Each is placed 20 m short of the first signal, on the edge section, once no train is on that section. Its computer then registers it at that signal as at any berth. The timetable checks that the train fits.
14. **Expecting a train that has passed.** An area that was down while its train crossed a boundary comes back still holding the train's authority to the boundary signal, and asks the neighbour to expect it every cycle until its own routes behind the train release. A neighbour that has meanwhile let the train go, off the far side of the railway or into a third area, has forgotten it, and accepts it again: a phantom authority, over the berth at the boundary signal, that lapses after `ttlMs` since the train never reports. It's safe, since no train runs on it, and T9's dispatcher cancels the routes it set for it. But it costs a minute of that berth. Milestone 4's liveness checks may want it gone: an `expectTrain` could carry the authority version it extends, so the neighbour can tell a repeat from a train it has already seen through.
