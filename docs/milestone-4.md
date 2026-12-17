# Milestone 4: Rehearsal

Source: [roadmap](roadmap.md), Milestones → 4.

## Outcome

`npm run hunt` runs seeded simulations of the railway and its cluster, thousands at a time across worker processes, under node, network, clock and disk faults from Troupe's Rehearsal and faults of the railway's own: radios that drop and delay, points that stick or lose detection, track circuits that fail, trains that brake late. Every run is checked against safety invariants judged on the plant's record, and liveness invariants that say the railway gets moving again once the faults end. And:

- a failing seed shrinks to the fewest faults that still break it, and prints one line that replays it exactly
- pasting that line into the demo site, or opening a link that carries it, plays the run on the signalling panel with a scrubber, from the start to the moment it went wrong, drawn where it went wrong. A bug that has since been fixed no longer fails on the site's code, so its run plays from a recording made before the fix
- the hunt has run a million seeds or more, and each bug it found is written up with its replay line, what went wrong, and what fixed it, and can be watched failing on the site. **As it turned out (T8, T9):** 281,000 seeds, the last round 100,000 runs, since a million would have taken about four days a round on this machine ("Changes from the roadmap")
- each invariant is shown to catch what it's there for: a bug planted in the interlocking, the train's computer or the dispatcher is found from random seeds by the invariant that names it

**Demo at the end:** on `signalbox.kylewillett.com`, a `/hunt/` page lists what the hunt found, and each entry plays its failing run on the panel. Locally, `npm run hunt -- --seeds 1..1000` runs a thousand seeds, and `npm run hunt -- --replay '<line>'` runs one.

## Scope

In scope:

- One wiring for the demo and Rehearsal: the cluster's members are set up by the same code in `createNetwork` and in the scenario
- An ask of Troupe, before the scenario: a world beside the nodes, on simulation time, that no fault touches, for the plant
- The scenario: the demo network, three nodes and the plant's member, on Rehearsal's simulated clock, network and database, running a rush timetable built for the hunt
- The plant's record noted into the run's history, for the invariants to read
- Safety invariants on the plant's record, and one on the interlocking's journals
- Faults of the railway's own, through `faults.own`, each a recorded plant input
- Liveness invariants, beside Troupe's `oneLiveInstance` and `recovers`
- Fault mixes, both network modes, and `npm run hunt` across worker processes
- Planted bugs, one or more per invariant, found from random seeds
- Runs drawn from their history, by the panel's own view function
- Replay on the panel: a line, pasted or in the link, runs in the worker and plays on the panel
- The hunt, in rounds, to a million seeds, with each bug's failing run recorded before its fix
- The `/hunt/` page, the README and the how-it-works page
- Decision records 0018 to 0021, and updates to 0001, 0003, 0011, 0015, 0016 and 0017

Out of scope (later milestones):

| Item | Milestone |
| --- | --- |
| Wrong-side failures: a track circuit that shows clear under a train, detection that lies | 5 |
| Shortening a train's authority when a section ahead of it is suddenly occupied | 5 (milestone 3's open question 6) |
| Invariants that mark what no interlocking can defend against as `expected` | 5, beyond the two limits this milestone already documents |
| Lamps that fail | 5, if it brings back trains driven by sight (see "Changes from the roadmap") |
| The 3D close-up, playing a replay line | 6 |
| Separate processes, TCP and Postgres; Stryker on the rules and the invariants | 7 |
| Running seeds in the visitor's browser, as Troupe's Rehearsal page does | Not planned (open question 7) |
| Turning a visitor's live run on the site into a replay line | Not planned (open question 6) |
| A signaller's moves on sight, past a signal at danger | Not planned, unless the hunt strands trains that registering on an approach can't reach (milestone 3's open question 4) |

Design for these without building them. In particular:

- **A fault of the railway's own is a plant input and a `faults.own` kind.** Milestone 5's lying track circuits and detectors are two more kinds, declared the same way and carried out by the plant, and need nothing new from the scenario.
- **An invariant can already mark a violation `expected`, with why.** This milestone uses that for two documented limits (a train's own late braking, and a stranded train no approach reaches). Milestone 5 adds the failures no interlocking can catch, the same way.
- **Invariants are pure functions of a history,** tested on hand-written histories that run in milliseconds. Milestone 7's Stryker mutates the interlocking and runs them, so they must stay fast and need no cluster.
- **A run is drawn from its history.** Milestone 6's 3D scene plays a replay line by reading the same views for the area in view.

### Changes from the roadmap

The roadmap's scope for this milestone was written before milestones 2 and 3 settled how trains are driven. Three things change, and the roadmap now says so:

- **`noAuthorityPastDanger` becomes `noUnsafeAuthority`, judged on what the cabs show.** A cancelled route drops its signal to danger in the same append as the shortening of the authority through it, and the train hears of the shortening a radio round trip later. A train that can't stop short refuses the shortening and keeps running, which is approach locking working as it should ([0011](decisions/0011-movement-authority-is-a-lease.md)). So a cab can rightly show authority past a signal at danger, and an invariant against the lamps, which milestone 2's open question 5 suggested, would fail on correct runs. What must never happen is a cab showing authority over track another train is on, or over points that are moving or lie against it. That's judged on the plant alone.
- **`noSpad` becomes `noOverrun`.** Every timetabled train is a cab train, which doesn't read lamps. The plant records `authorityOverrun` for a cab train that passes the end its cab shows, and `spad` for a train driven by sight that passes a signal at danger. `noOverrun` reports both, and marks one `expected` only when the train's own late braking explains it.
- **The hunt stops at 281,000 seeds (T8).** The last round is 10,000 seeds of every mix in both modes, 100,000 runs, passed on the fixed code. A round of 100,000 seeds a mix and mode, a million runs, would take about four days at 2.8 runs a second, and the rounds before it had already found what the hunt draws. 0021's title says what passed, and the roadmap says so too.
- **Lamp failures are dropped.** A cab train never reads a lamp, so a failed lamp changes nothing any invariant checks. They come back if milestone 5 adds trains driven by sight to the hunt.

## Design

### Repo shape

New folders, with fences in `eslint/fences.js`:

```
src/
  rehearsal/     the scenario, the world, the railway's faults, the invariants, the planted bugs
                 (imports the rest of src/ but worker/; only worker/ and scripts/ import it)
  sim/           + the members' setups, shared by createNetwork and the scenario
  plant/         + the railway's own faults as plant inputs, and the record noted as it's written
  worker/        + replaying a line, and views from a run's history
timetables/
  network-rush.json   the hunt's timetable
scripts/
  hunt.ts        npm run hunt: seeds across worker processes, shrinking, replay, recording runs
site/
  hunt/          the /hunt/ page
test/
  rehearsal/     invariants on hand-written histories, the scenario, the planted bugs, found.ts
```

- **The invariants read the plant and the control system side by side,** which `src/sim/` already does to wire them. They're judges, not participants: nothing in `src/rehearsal/` is imported by `src/plant/` or by the control system's folders, so 0001's fence holds ([0001](decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)).
- **`src/rehearsal/` runs on any runtime,** as Troupe's `/rehearsal` does, so the worker can replay a line. Only `scripts/hunt.ts` forks processes.
- `test/lint-fences.test.ts` grows a planted import for the new fence.

### One wiring for the demo and Rehearsal

`createNetwork` builds the whole cluster itself: one scheduler, an in-memory network, one shard store and one journal, with the plant on a member of its own ([0015](decisions/0015-the-plant-is-a-cluster-member-of-its-own.md)). Rehearsal builds those for a scenario, and runs `setup` on each node incarnation. So the code that says what each member hosts must be callable from both, or the hunt would rehearse a copy of the railway rather than the railway.

- **`src/sim/` splits into the world and the members.** The world is the plant, stepped on the scheduler it's handed, and the timetable's train placement, which is the plant's work. A member's setup is what it registers: the plant's member hosts `field`, `cab` and `radio` and wakes each cab train's computer and the dispatcher; a node hosts `area`, `train` and `dispatcher` with `remember: true`. Both take the member's `Cluster`, its system and its persistence, and nothing else.
- **`createNetwork` calls them,** with the network, store and journal it builds now, so the demo, the tests and the site run unchanged.
- **The scenario calls them** from `setup`, with what Rehearsal hands each incarnation.

### The ask of Troupe: a world beside the nodes

The roadmap asked whether a Rehearsal client can carry the plant. It can't, for three reasons found reading Troupe 1.6:

1. **A client is a member, and members exit.** Partitions and resets can name a client. Cut off on its own, a member downs itself and its process ends (Troupe's 0042), and a new incarnation starts `restartAfterMs` later. A plant built in `setup` would be built again from nothing, and one kept from the first incarnation has no clock: its timers die with the incarnation that set them. Either way the trains would stop or vanish for the length of a restart, which no railway does.
2. **Nothing in a scenario runs on simulation time.** `setup`'s `scheduler` is the incarnation's clock, which drifts, pauses and dies with it (Troupe's 0050). The plant is the railway's truth, so it must run on the simulation's own time, and note what happens on it, whatever the nodes are doing.
3. **`recovers` places every shard on the hosts.** It works out each shard's owner among the members that aren't clients, so a `field` shard on the plant's member would always be "on the wrong node", and every run would fail.

So, as AGENTS.md says, this is raised with Troupe rather than worked around here. The ask, for Troupe to settle in a minor release:

- **A scenario's `world`:** built once per run, before any node starts, on the simulation clock, and never faulted. It gets a scheduler on simulation time, a chance stream of its own from the seed, `note` on simulation time and tied to no incarnation, and the run's own faults as they begin and end. The run ends it at `untilMs`.
- **`setup` gets the world** in its context, on every incarnation of every node, so the plant's member fronts the same plant after every restart.
- **Own faults can land on the world,** not only on a node, since a radio or a points motor is the railway's, not a member's.
- **`recovers` judges each shard's owner among the members that host its type,** so a type only a client hosts is on its owner there.

With it, the plant's member is a client that hosts the plant's types, `field`, `cab` and `radio`, and runs no workload. Faults can still cut it off or make it restart, and that's what they should do: it's the railway's links to the lineside and the trains, and losing them is a fault the control system must survive. The field's lamps drop to danger after `holdMs` and the cabs brake after `cabHoldMs`, as they do when the areas go quiet ([0010](decisions/0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)), and the plant goes on stepping. Decision record 0018 records this, and 0015 is updated: in the demo the plant's member is still the first seed and never faulted, and in the hunt it's a client that is.

Raised in T1, in Troupe's roadmap under "Later ideas" as an ask from Signal Box, as Steadfast's are, and built in Troupe in its own session. T2 waits for the release.

### The scenario

`railwayScenario(options)` in `src/rehearsal/`:

```ts
export function railwayScenario(options: RailwayScenarioOptions): Scenario {
  return scenario({
    nodes: ['node-1', 'node-2', 'node-3'],
    clients: [PLANT_MEMBER], // hosts the plant's types, and runs no workload
    version: options.version, // the commit, so a line names the code that printed it
    durationMs: 20 * 60_000,
    quietMs: 8 * 60_000,
    world: (ctx) => railwayWorld({ layout, timetable, samples: options.samples ?? false, ...ctx }),
    setup: (ctx) => (ctx.client ? plantMemberSetup(ctx) : nodeSetup(ctx)),
    faults: { ...mixes[options.mix], network: options.mode, own: RAILWAY_FAULTS },
    invariants: railwayInvariants(layout, timetable),
  });
}
```

The world's shape is whatever Troupe settles; this is the intent.

- **The demo network, three nodes and the plant's member,** with Troupe's default membership and lease timings and the area, authority and field timings the site runs, so the hunt rehearses the railway visitors watch.
- **The workload is the timetable.** The dispatcher sets routes and the trains' computers ask for authority, as on the site. The plant's member runs no workload, so Rehearsal's operations stay empty, and `acknowledgedWritesKept`, `noStaleReads`, `atMostOnce` and `orderPerPair`, which judge operations, don't apply (open question 3).
- **The timetable's time 0** is when the plant's member is first up, as in `createNetwork`.
- **A rush timetable, `timetables/network-rush.json`.** Network-hour spreads its trains across an hour, and its first ten minutes have two of them. The hunt needs every conflict busy at once: five of network-hour's trains, all on the railway within the first minute, two crossing on the passing loop, two meeting at the junction's diamond, and one turning round at the terminus, then leaving. Without faults it leaves the railway empty at 18:52. It runs once.
- **Why five, not eight (T2).** The demo network's two single lines take one train at a time, two to four minutes each. Network-hour's eight trains, all on the railway in the first three minutes, take 46 minutes to clear, six of them (two turning round) 26, and five 19. Five is as much as the railway clears in a twenty-minute run.
- **Twenty minutes a run:** faults are drawn over the first twelve, and the last eight are quiet, so the liveness invariants can see the railway recover. T2 measured what a run costs, and kept these (see "How many seeds").
- **The version.** A replay line is promised only within one version of the code under test (Troupe's 0055). Signal Box is never published, so its version is the commit, which the hunt script and the site's build pass in. The site says when a line is from another commit, and plays it anyway, saying it may not reproduce.

#### What the plant notes

The invariants see only the run's history, never the live system, so the plant writes its record there:

- **Every entry of the plant's record** is noted as it's written, `note('plant', entry)`, on simulation time: occupancy, points moving and detected, lamps, trains placed, entering, leaving and gone, cab displays and holds, radio cuts, track circuits, every fault the plant carries out, and every incident. Milestone 3's network-hour writes about 1,430 an hour, so a run notes a few hundred.
- **With `samples: true`,** each train's position and speed is noted every second of railway time, `note('sample', …)`, for drawing the run on the panel. The hunt leaves it off, and the replay and the recorded runs turn it on. A test checks a run's history with samples, less its `sample` notes, is the run's history without them, byte for byte.

### Safety invariants

Each is a pure function of the history, `check(history)`, built with the layout. Each reads the plant's notes, and judges on the truth, never on a sensor ([0001](decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)). Where the plant already records an incident, the invariant reports it, and the first two also derive the same fact from occupancy, so a bug in how the plant judges an incident doesn't hide one.

| Invariant | What it checks |
| --- | --- |
| `noCollision` | Never two trains on one section at once, from `trainPlaced`, `trainEntered`, `trainLeft` and `trainGone`, and no `collision` incident |
| `noPointsUnderTrain` | No points start moving while a train is on their section, from `pointsMoving` and occupancy, and no `pointsMovedUnderTrain` incident |
| `noRunThrough` | No `runThrough` incident (trailing points set against a train or moving) and no `derailment` (facing points moving) |
| `noOverrun` | No cab train passes the end of authority its cab shows, or moves with none (`authorityOverrun`), and no train driven by sight passes a signal at danger (`spad`) |
| `noUnsafeAuthority` | No cab shows authority over a section another train is on, or across points that are moving or lie against it, along the track from its head as the points lie |
| `noConflictingRoutes` | No area holds two conflicting routes at once, by the layout's conflict table, counting the neighbours' routes whose overlaps it holds for them; no route is set over a train's lock, and none shows proceed over one |

- **Judged a tick at a time.** The plant writes a tick's changes one train at a time, so each plant invariant judges only once a tick's notes are all in (T3, [0019](decisions/0019-safety-is-judged-on-the-plants-record.md)).
- **Not "no section locked by two routes".** The conflict table lets an overlap share a section with the next route the same way, so that check would fail on correct runs. And a train may register on an approach through a route it's already in (0011), so a route merely set over a train's lock isn't wrong either, only one set over it or showing proceed over it (T3).
- **`noConflictingRoutes` reads the control system's journals,** not the plant: it checks what the interlocking decided, which no fault should be able to make wrong. Each area's events come from the history's last entry, `journal`, timed by the `db` append that stored them, and are folded with the area's own `onEvent`. The four plant invariants are the ones the project's claim rests on. This one says where the claim broke when it does.
- **Expected overruns.** A train braking late (see below) may overrun by up to the extra distance its lower rate needs from line speed, and `noOverrun` marks that `expected`, with why: a fault of the train's own, which no interlocking prevents. An overrun past that, or by a train braking at its full rate, is a violation.
- **Order.** The list puts `noCollision` first, then the rest of the plant's, then the journal's, then liveness, then Troupe's, so a failing seed is shrunk for the gravest thing it broke.

Decision record 0019 records what's judged where, and why.

### Faults of the railway's own

Each is a `faults.own` kind, drawn from the seed beside Rehearsal's, carried out by the plant as an input, recorded, and so noted, as milestone 3's `failTrackCircuit` is. Each picks what it lands on in its `draw`, from the plan stream: a section or points from the layout, or a train by a number the plant maps to a train on the railway as the fault begins, in id order, since which trains are on the railway isn't known when the plan is drawn.

| Kind | What the plant does while it lasts | Lasts |
| --- | --- | --- |
| `radioCut` | Drops everything on a train's radio, as `cutRadio` does | 5 s to 90 s |
| `radioLoss` | Drops each message on a train's radio with a probability drawn from 0.1 to 0.9, from the world's stream | 10 s to 120 s |
| `radioDelay` | Adds a delay drawn per message, up to 0.5 s to 10 s, so messages can arrive out of order | 10 s to 120 s |
| `pointsStuck` | A points motor doesn't move when thrown: the points stay where they lie, and stay detected there | 10 s to 120 s |
| `pointsUndetected` | The field reports points detected in neither position, wherever they lie | 10 s to 120 s |
| `trackCircuitFailed` | A section's track circuit fails to occupied, as `failTrackCircuit` does | 10 s to 120 s |
| `lateBraking` | A train brakes at a fraction of its rate, drawn so the extra distance it needs from line speed fits inside the layout's shortest overlap | 30 s to 120 s |

- **Every one fails to the safe side,** or is the train's own: the interlocking sees a section occupied, points undetected, or a train it can't hear, and holds signals at danger. None needs a change to the control system to be safe. If the hunt finds one does, that's a bug it found.
- **Radio cuts go past `ttlMs`,** so some strand a train between berths, as milestone 3's site can. A train stranded where no signal's approach reaches, on a crossing or short of trailing points, can't register again until a signaller moves it ([0011](decisions/0011-movement-authority-is-a-lease.md)), which `timetableRecovers` marks `expected`.
- **Late braking is bounded by the overlap,** since that's what an overlap is for. A train that brakes worse than that is beyond any interlocking, which is milestone 5's to show.
- **Lengths** are each kind's own `lastingMs`, since railway faults outlast Rehearsal's default of 1 s to 8 s. The weights start at 1 each, and T4 sets them so each kind lands a few hundred times per 10,000 seeds.
- **Weights, as T4 measured them.** A weight can't go below 1, which is as often as one of Rehearsal's own kinds. At 1 each, drawn beside Rehearsal's 15 contract-mode kinds, each railway kind lands about 2.2 times a seed, about 22,000 times per 10,000 seeds, not a few hundred, and the railway's seven together are about a third of a plan's 46 faults. Drawn alone, as `railway` will be, the seven make 23 a seed. So the weights stay at 1. T5's mixes choose how often the railway's faults come against Rehearsal's.
- **Late braking's draw** is `extraM`, the extra distance from line speed, from 1 m to the shortest overlap (200 m on the demo network). The plant works out each train's rate from it as the fault begins, and notes it. A plan written by hand can ask for more, which is how a train braking worse than the bound is planted.

Rehearsal's own faults then fault the control system and the railway's links: kills, pauses, leaves and joins of the nodes; clocks that drift and the database's clock jumping; partitions, resets, delay and reordering, and in chaos mode loss and repeats; and slow, hung and failing disks. Drift faults reach 2%, inside the authority's margin of about 8% ([0011](decisions/0011-movement-authority-is-a-lease.md)), so no run needs the margin's expected overlaps (open question 8).

### Liveness invariants

The railway must get moving again once the faults end, with nothing for a signaller to tidy up.

| Invariant | What it checks |
| --- | --- |
| `timetableRecovers` | Once the faults end, the railway never stands still for longer than `withinMs` while trains are on it or due: some train reaches its next call, enters the railway or leaves it, judged on the plant's notes and the timetable |
| `noRoutesLeftLocked` | When the run ends, every route an area holds, every overlap it holds for a neighbour, and every section it holds locked for a train, is for a working still running, by the dispatcher's journal |

- **`withinMs`** is the longest the railway stands still with no faults, plus what recovery costs at most: an area's failover, `ttlMs`, and `approachReleaseMs`. T5 measured the first at 225 s and set it to 230 s, so `withinMs` is seven minutes ([0019](decisions/0019-safety-is-judged-on-the-plants-record.md)).
- **Judged on the railway, not train by train (T5).** The table first said every working under way reaches its next call within `withinMs`, from the longest leg a train takes between calls. Measured, that leg is eleven minutes with no faults: u4 waits at the terminus while u2 and u1 take the single line, and u1 waits on the loop. `withinMs` would be over fifteen minutes, past the end of every run. A train may rightly wait as long as the line it wants is busy, so the railway as a whole must keep moving. A train left standing for good is found once the trains it might be waiting for have gone, and `noRoutesLeftLocked` sees what it leaves locked.
- **A train that can't recover by design** is `expected`, with why: one standing, for as long as an authority lasts, where no approach reaches ([0011](decisions/0011-movement-authority-is-a-lease.md)). Anything else that keeps a train standing is a bug: the deadlock milestone 3's open question 9 found would have been one.
- **Troupe's invariants:** `oneLiveInstance` over every entity type, and `recovers`. An area or a train's computer running twice at once is the cluster's failure, not the railway's, and an authority that outlives its lease is the same failure one level up, so both belong in the same run.

### Mixes and the hunt

The hunt varies what's drawn, as Troupe's did (Troupe's 0043), since one mix rarely draws the combinations that find the deep bugs:

| Mix | Draws |
| --- | --- |
| `all` | Nodes, clocks, network and disks, at Rehearsal's default rate, and the railway's own |
| `nodes` | Kills, pauses and leaves, with disk faults, and the railway's own. No joins: the scenario has no spare nodes |
| `network` | The network alone, and the railway's own |
| `railway` | The railway's own alone, at twice the rate |
| `heavy` | Every kind at twice the rate, three at once |

Each in both network modes, contract and chaos. Troupe says safety must hold in either, so a chaos failure is a bug too (open question 4).

`npm run hunt` is `scripts/hunt.ts`, Troupe's `npm run rehearse` for the railway: `--seeds a..b`, `--workers n` (every core but one by default), `--mode`, `--mix`, `--planted <bug>`, `--ignore`, `--determinism-every n`, `--max-shrink-runs n`, `--json <file>`, `--replay '<line>'`, and `--record <file>`, which writes a run's history, trimmed to what the panel draws, for the site.

- **As T5 built it.** Every option but `--planted` (T6) and `--record` (T7), and two more: `--known <file>`, a summary an earlier hunt wrote with `--json`, so a seed fails only on an invariant it doesn't already record that seed failing, and `--max-shrinks n`, the most failing seeds to shrink. It uses only Troupe's public `scenario.run`, `rehearse` and `replay`. Each worker runs a seed with `run`, and a failing one is shrunk by `rehearse` on that one seed. `--max-shrink-runs 0` prints each seed's own line, unshrunk. Each line names the commit as the scenario's version.
- **Determinism is checked by digest.** A seed run twice has each history hashed entry by entry, and the first is dropped before the second is made. Rehearsal's `determinismEvery` compares the two as one `JSON.stringify` each, and a radio storm's history passes V8's longest string (open question 2).
- **What a run costs, hunted.** The first hundred seeds of the `all` mix took 68.5 s on 16 workers: about 11 s of a worker's time a run, not T2's 2.3 s, since radio storms (open question 9) are in a third of faulted runs. Each worker stayed under 1 GB.
- **A memory budget (T8).** Seventeen hunts of one seed each, run at once while T8 traced its first round, filled a 24 GB Mac and its swap. V8 collects lazily when it has room, so a worker shrinking a seed grew to 1.4 GB, though a run on the fixed code peaks at about 330 MB, and the same shrink held at about 690 MB with its heap capped at 640 MB. So each worker now runs with `--worker-heap` MB of heap (default 768), and the hunt starts only as many as fit in `--memory` (default half the machine's), counting 256 MB a worker besides its heap. It refuses `--workers` past that. A worker that runs out of heap stops the hunt and names the seed it was running. `--seeds` also takes seeds and ranges by commas, so chosen seeds are shrunk in the same pool, and `--json` keeps what each violation is about and what its run marked expected. The hunt then needs no other script to class its failures. The ask of Troupe in open question 2, keeping no message events, would cut a worker's memory about tenfold, and is worth more now.

**How many seeds.** The roadmap asks for a million. Milestone 2 measured an hour of the network on three nodes at about 15 s of wall time, so a twenty-minute run is about 5 s before Rehearsal records anything, and a million seeds on 17 workers about 80 hours. T2 measures a run as built. If a million seeds would take more than about 48 hours on 17 workers, a run of about 3 s, T2 shortens the run first, with a shorter rush or a shorter quiet tail, and only then cuts the count, never below 200,000, and the record says why.

**What T2 measured** (`npm run measure:run`, [0018](decisions/0018-the-plant-runs-in-rehearsals-world.md)): a twenty-minute run of the rush takes 2.27 s with no faults, and with Rehearsal's own faults its median is 2.31 s. A million seeds on 17 workers is about 38 hours, inside the 48, so the run stays twenty minutes, eight of them quiet, and the hunt stays a million seeds. Two things stand in the way of that figure. The radio storm of open question 9 makes a fifth of faulted runs four to eight times dearer, which would put a million at 71 hours, so T8 fixes it before its first round. And each history is about 93 MB, 97% of it message events, which open question 2 raises with Troupe.

**Hunting in rounds.** Each failing seed is shrunk, traced from its history, its failing run recorded for the site (below), fixed, and kept as a regression plan in `test/rehearsal/found.ts`, which `found.test.ts` replays with every invariant checked. A fix changes timing, which moves the failures, so each round runs again from seed 1, until every mix and mode passes its share of the million. Decision record 0021 tells the hunt, with a table of every bug as Troupe's 0043 has.

**In CI,** `npm run hunt -- --seeds 1..100` on each mix, every planted bug's seed, and `found.test.ts`. T5's job runs every mix in both modes, each tenth seed twice, with `--known` set to that mix's and mode's summary from T5's hunt (`docs/decisions/data/0021-t5/`), so CI stays green on what the hunt has found until T8 fixes it, and fails on anything new. T8 drops `--known` once its last round passes.

### Planted bugs

An invariant that never fails proves nothing. As Troupe's 0040 did, each invariant is shown to catch what it's there for: a one-line bug, planted only through the scenario's `planted` option, is found from random seeds, shrunk, and replayed, by the invariant expected to catch it. Candidates, one or more per invariant:

| Bug | What it does | Caught by |
| --- | --- | --- |
| `no-conflict-check` | The interlocking sets a route without checking for conflicts | `noConflictingRoutes`, `noCollision` |
| `points-unlocked` | A set route doesn't lock its points. **T6:** nor do the trains on them: points move whatever route holds their section, or train stands on it | `noPointsUnderTrain`, `noRunThrough` |
| `clears-on-occupied` | A signal clears with a section of its route occupied | `noUnsafeAuthority`, `noCollision` |
| `releases-at-head` | A section is released when the train's head leaves it, not its tail | `noCollision`, `noUnsafeAuthority` |
| `trusts-old-occupancy` | A restarted area takes its journal's last occupancy as known, not unknown | `noCollision`, `noUnsafeAuthority` |
| `deadline-from-answer` | The train measures its deadline from the answer, not its report | `noUnsafeAuthority`, `noCollision` |
| `no-single-line-claim` | The dispatcher sets routes onto the single line without claiming it | `timetableRecovers` |
| `keeps-leftover-routes` | The dispatcher never cancels a route left set by a train run through while its area was down | `noRoutesLeftLocked` |

- **The planted code is reachable only from the scenario's `planted` option,** which the site never sets. The definitions take an internal `planted` name, as Troupe's internals do, and the public entry doesn't export it. **T6:** each folder declares its own bugs (`src/interlocking/planted.ts`, `src/train/planted.ts`, `src/dispatcher/planted.ts`), so the fences stay as they are. Each definition takes them as a second, `internals` argument, as `nodeSetup` does, and an area's model carries its bug, so the rules stay pure. `createNetwork` builds its members' config field by field, and `src/index.ts` exports none of it.
- **A planted bug's hunt,** `npm run hunt -- --planted <bug>`, stops at the first seed whose run breaks an invariant that catches the bug and passes without it, and shrinks it. Its seed and line go in `test/rehearsal/planted.ts`, which a test replays. A bug some fix makes harmless is recorded as tolerated, with the test that shows why, as Troupe's `gossip-backwards` is. **T6:** Troupe's `rehearse` takes a baseline scenario only through its internals, so the hunt checks the baseline itself, with public calls: on the seed before shrinking, and on the shrunk line after, shrinking for the counted invariant alone, with every other ignored. Troupe's baseline also applies at each step of a shrink. If a shrink keeps landing on plans that fail without the bug too, a public `baseline` is the ask to raise with Troupe.
- **Their failing runs are recorded** for the site, so a visitor can watch what each rule is there to prevent. **T6** records each bug's line in `test/rehearsal/planted.ts`. Their trimmed histories, which need T7's `samples` notes and `--record`, are written in T7.
- **A planted line names its bug.** A scenario with `planted` gives Troupe its version as `<commit>+planted=<bug>`, so every line it prints carries the bug (open question 10). `--replay` reads it and plants the bug again. The site never plants, so the same line there runs clean, and Troupe's replay says the line came from another version.
- **Every fix moves the lines.** A change to what runs draw, or when, such as each of T8's fixes, changes the seeds and the lines. They're recorded again with `--planted`, never edited by hand, as Troupe's 0040 says of its own.
- **What T6's hunts found,** up to 1,000 seeds each in contract mode, at d2c04b7 with T6's changes. Four were found, shrunk, and replay clean without their bug. Four were found in none of their seeds, and are tolerated, each with the test that shows why ([0019](decisions/0019-safety-is-judged-on-the-plants-record.md) has the numbers):

  | Bug | Mix | Result |
  | --- | --- | --- |
  | `no-conflict-check` | railway | Seed 1, `noConflictingRoutes`, 21 faults shrunk to none |
  | `points-unlocked` | railway | Tolerated: a train the area knows is held by its route's lock or its own train lock, both checked before the points' locks |
  | `clears-on-occupied` | railway | Seed 13, `noUnsafeAuthority`, 22 faults shrunk to one radio cut |
  | `releases-at-head` | railway | Tolerated: on every layout it changes no answer to `setRoute` and no aspect, since the route stays set until its tail leaves |
  | `trusts-old-occupancy` | nodes, all | Tolerated: a restarted area has its points unknown and refuses routes until the field's first full report |
  | `deadline-from-answer` | railway | Tolerated: an authority that outlives the area's lease covers only track still locked for the train |
  | `no-single-line-claim` | railway | Seed 2, `timetableRecovers`, 21 faults shrunk to none |
  | `keeps-leftover-routes` | nodes | Seed 2, `noRoutesLeftLocked`, 39 faults shrunk to node-1 cut off for 3.3 s |

  `points-unlocked` as the table first had it, dropping only the check for a route holding the points, can't be reached: the conflict table refuses every such route first, since two routes that need a set of points in different positions conflict. It drops the check for a train standing on them too, and still isn't found. That leaves `noPointsUnderTrain` and `noRunThrough` with no planted bug found (open question 11).
- **`--replay` builds its scenario with the railway mix,** so a line with the railway's own faults replays. T5's had no mix, which declares none of them, and refused `clears-on-occupied`'s radio cut. A replay runs the line's plan and draws nothing, so the mix changes nothing else.

### Runs drawn from their history

The panel draws a `PanelView`, built by one function from what the railway recorded ([0017](decisions/0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). A Rehearsal run records the same things, in another form, so it draws with the same function:

- **The plant** from its notes, replayed to the moment drawn, and the trains from the last `sample` at or before it.
- **Each area's and the dispatcher's state** from the history's `journal` entry, each event timed by the `db` append that stored it, folded with their own `onEvent` and drawn with `statusOf`.
- **Which node holds each area and train** from the `db` entries for `shards.acquire` and `shards.release`, and the `start` and `stop` entries, so a shard whose holder has stopped draws as nothing running. **T7:** from each node's own `shardAcquired` and `shardReleased` events instead, with `spawned` for which shard each entity is on, since the `db` entries can't say who holds a lease (open question 12).
- **The nodes** from `start` and `stop`, and the run's faults from `fault` entries, for the timeline's marks.

`viewAt(history, layout, t)` in `src/worker/` reads these into the same parts milestone 3's live view builds from, and hands them to the same function. So live views, the timeline's past views and a replay's views can't drift apart. A test checks that a replay's view at every sampled time equals the view built from the run's live objects at that moment, read by an observer in the world, as milestone 3's T7 checked the timeline. Decision record 0020 records it, and updates 0017.

**Recorded runs** are histories trimmed to what `viewAt` reads, written by `npm run hunt -- --replay '<line>' --record <file>` with samples on, to `docs/decisions/data/0021-runs-<date>/<bug>.json`, each with its line. A test checks a trimmed history draws the same as the whole one, and the site's build fails if one is missing or malformed. As Troupe's 0044 does, this keeps the planted bugs out of the site's code.

### Replay on the panel

- **A line, pasted or in the link.** The panel's header gets "Replay a line". A link carries a line in its fragment, `/#replay=<line>`, so it never reaches CloudFront's logs, and the write-up links each failure that way.
- **The worker runs it.** It replays the line with `railwayScenario({ samples: true })` and Rehearsal's `run({ replay })`, posting progress as the run goes, then serves views from the history with `viewAt`. Rehearsal's module loads in the worker only, so the page's bundle still has none of Troupe (milestone 3, T1). A shrunk line ends soon after its violation, so most replays are short. T7 measures a twenty-minute run in Chromium, and if it takes longer than about 10 s, the worker plays views as they come instead of waiting for the end.
- **The panel plays it, read only,** as it draws the past (milestone 3, T7): no routes, no faults, no Kill or Start. The timeline spans the whole run, with a mark for every fault in the plan, Rehearsal's and the railway's, and every violation. It plays from the start at the chosen speed, and stops at the first violation, drawn where it happened, with the invariant's message in the log. The visitor can scrub on past it, to the end of the run.
- **Where a violation is drawn.** Signal Box's invariants return the objects each violation is about (sections, points, signals, trains, an area) beside the message they give Rehearsal. The worker runs them on the history again to get them, which is cheap, since they're pure.
- **A line from another commit** plays with a notice that it may not reproduce, and if its violation doesn't happen, the log says so at the moment it should have. **T7:** at the end of the run, since a line names its violation but not its time. A shrunk line ends soon after it.
- **Recorded runs** play the same way, from their trimmed history, fetched when chosen.

The protocol grows `{ type: 'replay'; line }` and `{ type: 'recorded'; url }` to the worker, and `{ type: 'replaying'; doneMs; untilMs }` and `{ type: 'replayed'; seed; plan; violations; expected; untilMs }` back, then milestone 3's `view` and `past` messages. **T7:** `replayed` carries the run's span (`from`, `to`) in place of `untilMs`, its marks, its mode, the recorded violation and whether it reproduced, a commit the line names that isn't the site's, and `replayFailed` for a line that can't be replayed. Decision record 0016 is updated: a live run is its seed and script, and a rehearsed run is its replay line, and the panel plays both.

### The hunt page

- **`/hunt/`**, plain HTML as the how-it-works page is, with the hunt's numbers by mix and mode (seeds, runs, faults drawn, violations, time), each bug it found with what went wrong, the invariant that caught it, its seed, its fix and the commit, and each planted bug with what it breaks. Each entry has "Watch it", which opens the panel on its recorded run.
- **The how-it-works page** gets a section on Rehearsal: the plant judged apart from the control system, the faults, the invariants, and what a replay line is.
- **The README** gets `npm run hunt` under Develop, and a short "Rehearsal" section linking the page and 0021.
- **PostHog** gets `replay_opened`, with whether it was a line or a recorded run, and the bug's name for a recorded one.

## Tasks

Do these in order. Each one ends with passing tests.

| Task | Status | Commit |
| --- | --- | --- |
| T1. One wiring, and the ask of Troupe | Done | 5f834f4 |
| T2. The scenario on Troupe's world | Done | 3f15e00 |
| T3. Safety invariants | Done | 799354b |
| T4. Faults of the railway's own | Done | 7047ae2 |
| T5. Liveness, mixes and `npm run hunt` | Done | e6cf6d7 |
| T6. Planted bugs | Done | 7bfa7e5 |
| T7. Runs drawn from their history, and replay on the panel | Done | fe1059d |
| T8. The hunt | Done | bfc16f9 |
| T9. The hunt page and the write-up | Done | 758c820 |

### T1. One wiring, and the ask of Troupe

- `src/sim/`: split `createNetwork` into the world and each member's setup, and build the network from them
- Write the ask in Troupe's roadmap, under "Later ideas", as an ask from Signal Box: the world, `setup` given it, own faults on the world, and `recovers` judging owners by the types each member hosts
- The Troupe change itself is built in Troupe, in its own session, and released as a minor version
- Decision record 0018, Proposed

**Done when:**

- [x] Every existing test passes unchanged, the site's e2e suite among them.
- [x] A test builds a node and the plant's member from their setups on hand-made clusters, and each hosts only its own types.
- [x] The ask is in Troupe's roadmap.

### T2. The scenario on Troupe's world

Waits for Troupe's release with the world.

- Bump `@kylewillett/troupe` to it, and read its record for the world before building on it
- `src/rehearsal/`: `railwayScenario`, the world, the plant's member as a client, and the plant's notes
- `timetables/network-rush.json`
- Measure a run's cost and its history's size, with no faults and with the `all` mix, and set the run's length and the hunt's size from them

**Done when** tests cover:

- [x] A run with no faults ends the rush timetable, every working calling where it should, with no incident in the plant's notes.
- [x] The same seed gives the same history twice, byte for byte, and another seed's faults give another.
- [x] Killing every node in turn, by a plan, leaves the plant stepping throughout: it ticks every 100 ms from the run's start to its end, and its notes show trains moving while each node is down. (The plant notes what changes, not every tick, so the ticks are seen by an observer in the world.)
- [x] A partition that cuts the plant's member off drops the lamps to danger and brakes the cab trains, and the plant goes on stepping. When it heals, the railway runs on.
- [x] `recovers` passes a run with no faults.

### T3. Safety invariants

- `noCollision`, `noPointsUnderTrain`, `noRunThrough`, `noOverrun`, `noUnsafeAuthority`, `noConflictingRoutes`
- Each returns the objects a violation is about, beside its message
- Decision record 0019, Proposed. Update 0001 and 0011.

**Done when** tests cover:

- [x] Each invariant, on hand-written histories, finds what it's for, at the right time, and passes the near misses: a train entering a section the tick after another leaves it, points thrown the tick after a train clears them, a shortening refused under approach locking, authority to a signal with a train just beyond it.
- [x] Each skips notes and entries it doesn't use.
- [x] `noCollision` and `noPointsUnderTrain` find their fact from occupancy alone, with the plant's incident left out of the history.
- [x] Every test history of milestones 1 to 3 that ends with no incident passes every invariant, run through a scenario with no faults.

### T4. Faults of the railway's own

- `src/plant/`: each kind as a recorded plant input, the radio actor's loss and delay, the points motor's sticking and the field's lost detection, and late braking in the train model
- `railwayFaults(layout)`: each kind's `draw`, `lastingMs` and weight. A function of the layout, not a constant, since the draws pick sections and points from it, and late braking's bound is its shortest overlap
- `noOverrun`'s expected overruns under late braking

**Done when** tests cover:

- [x] Each fault, put in a plan by hand, does what the table says while it lasts, and stops when it ends, with each beginning and end in the plant's notes.
- [x] Each fails to the safe side on its own: no safety invariant fails, on the rush timetable, with each kind drawn at ten times its rate. All but one seed, which found a bug in the interlocking's release rather than in the fault: a repaired track circuit releases a route to the edge of the layout ahead of its train. It's pinned as found for T8 (open question 9).
- [x] A train braking late overruns its authority within the bound, and `noOverrun` marks it expected; one planted to brake at a lower rate than the bound allows fails it.
- [x] A fault on a train that has left the railway, or before any train is on it, does nothing, and says so in the notes.

### T5. Liveness, mixes and `npm run hunt`

- `timetableRecovers` and `noRoutesLeftLocked`, with `withinMs` set from a measured run with no faults
- Troupe's `oneLiveInstance` and `recovers` in the list, in order
- The mixes, and `scripts/hunt.ts`
- The first 10,000 seeds of each mix in contract mode, each failure kept for T8. At about 11 s of a worker's time a run, fifty thousand runs take nine or ten hours on this machine, so the sweep runs after T5's commit and lands in a commit of its own, its summaries in `docs/decisions/data/0021-t5/`. The first 100 seeds of each mix in both modes, which CI knows, are in T5's commit. It ran from 14:26 to 21:51 on 15 workers, 7.4 hours for the fifty thousand. Seeds failing, of 10,000: `all` 3,879, `nodes` 4,097, `network` 2,223, `railway` 2,111 and `heavy` 5,139, near the shares the first 100 gave. `timetableRecovers` fails most (1,296 to 3,789 a mix), then `noOverrun` (45 to 1,404), `noRoutesLeftLocked` (418 to 547) and `noRunThrough` (107 to 343). Two the first 100 never showed fail a few seeds. `noUnsafeAuthority` fails six, always u1's cab showing authority to T_J6 across points T_P2 or L_P1 lying against it: `nodes` 2332 and 5441, `network` 749 and 8891, `railway` 1097 and `heavy` 1685. `noConflictingRoutes` fails one, `network` 2135, with area single showing proceed for L_S1-L_S3 over L_T3 while it's locked for u1. `oneLiveInstance`, `recovers`, `noCollision` and `noPointsUnderTrain` fail none. T6 was being written in the same checkout while the sweep ran, so only `all` ran at e6cf6d7: `nodes` and `network` ran at d2c04b7 with T6's changes in progress, and `railway` and `heavy` at 7bfa7e5, each summary saying which. Re-run at d2c04b7, seeds 1 to 300 of those four gave the same failures, the same seeds with the same messages at the same times, and the seven seeds above fail there the same way, so they're T5's findings.

**Done when** tests cover:

- [x] Each liveness invariant, on hand-written histories, finds a train that never moves again and a route left locked, and marks a train stranded where no approach reaches as expected (`test/rehearsal/liveness.test.ts`).
- [x] `npm run hunt -- --seeds 1..100 --determinism-every 10` runs on every mix in both modes, and its two runs of each tenth seed match. On 15 workers each took 37 to 88 s, and in all ten every seed run twice gave an identical history. Seeds failing, of 100, by mix in contract and then chaos mode: `all` 41 and 39, `nodes` 32 and 32, `network` 21 and 20, `railway` 20 and 20, `heavy` 54 and 49. `timetableRecovers` fails most of them (14 to 38 a mix), then `noOverrun` (none in `railway`, up to 21 in chaos `heavy`), `noRoutesLeftLocked` (1 to 7) and `noRunThrough` (1 to 5). `oneLiveInstance`, `recovers`, `noCollision`, `noPointsUnderTrain`, `noUnsafeAuthority` and `noConflictingRoutes` fail none. 20 to 52 seeds a mix have violations marked expected, mostly late braking. `nodes` and `railway` draw no network faults, so their chaos runs are their contract runs. The summaries are in `docs/decisions/data/0021-t5/`, which CI's `--known` reads.
- [x] A failing seed is shrunk, and `npm run hunt -- --replay '<line>'` reproduces it (`test/rehearsal/shrink.test.ts`). Seed 16 of the `all` mix, in contract mode, fails `noOverrun`: "Train u2 passed the end of its authority, signal L_S6". `--max-shrink-runs 200` shrank it from 43 faults to two partitions, a 2.9 s one of node-1 at 6.1 s and a one-way 7.2 s one between node-3 with the plant's member and the rest at 233.4 s, in 201 runs and 11 minutes on one worker, and `--replay` reproduced it in 5 s. It's kept for T8 with the rest of what the hunt finds.
- [x] CI runs the short hunt on every mix, in both modes (`.github/workflows/ci.yml`'s `hunt` job).

### T6. Planted bugs

- The planted names, reachable only through the scenario's `planted` option
- `--planted` in the hunt script, and `test/rehearsal/planted.ts`
- Each bug's failing run recorded

**Done when:**

- [x] Every planted bug is found from random seeds by an invariant it lists, shrunk, and its line replays in `planted.test.ts`, or is shown harmless since a fix, with the test that shows it. Four found, by `noConflictingRoutes`, `noUnsafeAuthority`, `timetableRecovers` and `noRoutesLeftLocked`, each shrunk to one fault or none. Four tolerated, with their tests in `test/interlocking/planted.test.ts`, `test/train/computer.test.ts` and `test/rehearsal/tolerated.test.ts`.
- [x] The site can't plant a bug: nothing in the worker's protocol reaches the `planted` option, and a planted bug's line, replayed without its bug as the site would, runs clean. `test/rehearsal/planted.test.ts` checks that no file in `src/worker/` or `site/src/` names one, that the app's entry exports none, and that each found line runs with no violation without its bug.

### T7. Runs drawn from their history, and replay on the panel

- `src/worker/`: `viewAt` from a history, `replay` and `recorded` in the protocol, and progress
- The rehearsal's `samples` notes
- `site/src/panel/`: "Replay a line", the `#replay=` fragment, playing to the first violation, the violation drawn, and the plan's marks
- Decision record 0020, Proposed. Update 0016 and 0017.
- **As T7 built it.** `replayOf(history, plan)` and `viewAt` in `src/worker/replay.ts`, `createReplayRun` in `src/worker/replay-run.ts`, and recorded runs in `src/worker/recorded.ts`, exported as `signal-box/replay`, which the worker loads as a chunk of its own the first time a run is replayed. The line's reader and the history's trim are in `src/rehearsal/`. Holders come from the nodes' shard events, not the database's (open question 12). A whole twenty-minute run replays in 2.3 s in Chromium, so the worker waits for the end, and the page plays the views, asking for one a frame ([0020](decisions/0020-a-run-is-drawn-from-its-history.md) has the numbers). The four found planted bugs' runs are recorded in `docs/decisions/data/0021-runs-2026-12-15/`, at 24dec80 with T7's changes, and each reproduced.

**Done when** tests cover:

- [x] A replay's view at every sampled time equals the view built from the run's live objects then.
- [x] A history with samples, less its `sample` notes, is the history without them.
- [x] A trimmed history draws the same as the whole one.
- [x] In Chromium, a line opened from a link plays on the panel to its end, with a mark for each fault of its plan.
- [x] In Chromium, a planted bug's recorded run plays on the panel and stops at its violation, drawn where it happened, and a scrub goes past it.
- [x] The page's main chunk still contains no Troupe, no Zod and no simulation.

### T8. The hunt

- Rounds across every mix and both modes to the size T2 set, each failure shrunk, recorded, fixed and kept in `test/rehearsal/found.ts`. The last is 10,000 seeds, not the 100,000 first planned, which would take about four days on this machine ([0021](decisions/0021-the-hunt.md))
- Raise with Troupe whatever the hunt finds that's Troupe's, rather than working around it here
- Decision record 0021 with the table of bugs and the numbers, raw data in `docs/decisions/data/`

**Done when:**

- [x] The last round passes on every mix and mode, with no violation, and every tenth thousand seed checked for determinism.
- [x] Every bug found is in 0021, with its seed, what went wrong, its fix and its recorded run, and `found.test.ts` replays each plan with every invariant checked.

### T9. The hunt page and the write-up

- `/hunt/`, the how-it-works section, the README, and `replay_opened`
- Deploy
- Records 0018 to 0021 move to Accepted with their evidence, and 0015 is updated
- **As T9 built it.** `site/hunt/index.html`, written by hand, with the last round's numbers by mix and mode, the 28 bugs the hunt found in plain words, split into those that let a train go further than it should and those that left the railway stuck, the four planted bugs found and the four tolerated, and a line to paste. Each "Watch it" opens `/?speed=16#recorded=<name>`. `test/site/hunt-page.test.ts` checks the page against the data: one entry and one link for every recorded run, each entry's invariant, seed, mode and shrunk plan its run's own, each fix's commit, and the numbers the last round's summaries. The how-it-works page has a Rehearsal section, and the README a Rehearsal section and the hunt's commands. PostHog gets `replay_opened`, `{ kind: 'line' }` or `{ kind: 'recorded', bug }`, never the line itself.
- **No line the deployed commit's hunt prints fails** (T8 left it failing no seed), and the site can't plant a bug, so the line to paste is made by hand: T4's case, u2 braking late by 400 m, twice the shortest overlap, which `noOverrun` must fail. `npm run hunt -- --replay` fails it on the deployed commit, and the site's replayer stops at the overrun. It names no commit, so it plays without a notice on whatever the site runs.
- **Two gaps T7 left, found playing every recorded run** ([0020](decisions/0020-a-run-is-drawn-from-its-history.md)). In six runs the violation fell after the last sample, so the panel stopped short of it and drew nothing broken: a replay's span now runs on to its last violation. And three runs, `left-by-lapse`, `set-for-lapsed` and `overran-in-route`, were recorded before the invariants came to expect a train that overran waiting for a signaller, so the site's invariants found nothing to stop at: a recorded run's own violation now stays a violation, and the log says the invariants now expect it.

**Done when:**

- [x] On `signalbox.kylewillett.com`, every entry on `/hunt/` plays its recorded run on the panel. Deployed at 758c820, `npm run test:e2e:live` follows each of the 32 "Watch it" links and each run stops at its violation, drawn (`e2e/hunt.spec.ts`).
- [x] A line the deployed commit's hunt fails, u2 braking late by twice the shortest overlap, replays on the site and stops where it went wrong. (Reworded: the fixed code's hunt prints no failing line, above.) At 758c820, `npm run hunt -- --replay` reproduces its `noOverrun` violation at L_S8, and on the deployed site the pasted line stops there, with u2 drawn as broken.
- [x] The hunt page reads on a phone, and its "Watch it" links say the panel needs a wider screen (`e2e/phone.spec.ts`).
- [x] The README's commands work as written. Run at 758c820's tree: both examples with their options, `npm run schema` (no change), `npm run hunt -- --seeds 1..1000` (1,000 runs, none failing, 348 s on 12 workers), the README's `--replay` line (reproduced), the site, lint, typecheck, test, coverage, build and `test:e2e`, and the deploy. `test/readme.test.ts` checks every script it names exists, and that its line is the hunt page's.

## Definition of done

- [x] T1 to T9 are complete.
- [x] `npm run lint`, `typecheck`, `test`, `coverage`, `build` and `test:e2e` all pass, locally and in CI, with the short hunt.
- [x] Line coverage is at least 90% for `src/`: 98.3% at 758c820.
- [x] `src/` builds with no Node or DOM types, imports no Node built-ins, and reads no time or chance except through what it's handed, the world included.
- [x] `plant/` and the control system's folders never import each other, or `src/rehearsal/`.
- [x] The hunt has run its full size on the fixed code with no violation: 100,000 runs, as T8 set it ([0021](decisions/0021-the-hunt.md)).
- [x] Records 0018 to 0021 are written and Accepted.

## Decision records

| Record | Proved by |
| --- | --- |
| 0018. The plant runs in Rehearsal's world, on simulation time, and its member is a client that faults can cut off but never stop | T1's ask, and T2 |
| 0019. Safety is judged on the plant's record, noted into the run's history; the journals are checked only for what the interlocking decided | T3 and T6 |
| 0020. A run is drawn from its history by the panel's own view function, so a replay line and a recorded run play on the panel | T7 |
| 0021. The hunt: 100,000 runs pass on the fixed code, and what it found | T8 |

Updates: 0001 (the invariants judge the plant's notes, and read both sides without being imported by either), 0003 (Accepted with Rehearsal's evidence: the same seed, the same history), 0011 (authority judged on the cabs, expected overruns, and stranded trains), 0015 (in the hunt, the plant's member is a client and is faulted), 0016 (a rehearsed run is its replay line), 0017 (views from a Rehearsal history, by the same function).

## Open questions

1. **What Troupe settles for the world.** The ask is the intent, not an API. If Troupe finds a better shape, such as a third kind of member that hosts types and is never killed, T2 builds on that instead, and 0018 says what Troupe chose and why. If Troupe can't take it on soon, the fallback is to pause this milestone, not to keep the plant in `setup` and accept trains that stop for a restart.
2. **What a run costs.** Rehearsal keeps a `delivered` event for every message to an entity, and the railway sends many: each area's field reports every 500 ms, every cab's drive, every radio message. **Measured in T2:** they're 97% of a run's history, 93 MB of it with no faults, and on the eight-train rush recording them took a quarter of the run's wall time (3.24 s against 2.45 s without). None of Signal Box's invariants read them. Raised with Troupe, in its roadmap under "Later ideas": a way for a scenario to keep message events for some entity types only, or none. The hunt fits its budget without it, but every history is held whole in a worker, and the determinism check compares two of them. **T5:** a radio storm's history is past V8's longest string, so Rehearsal's `determinismEvery`, which compares `JSON.stringify` of the whole of each, would throw on one. The hunt checks determinism by a digest taken entry by entry instead. Worth raising with Troupe beside the message events: a comparison that doesn't need the whole history as one string.
3. **A signaller's workload.** The plant's member could also run a workload: a signaller setting and cancelling routes by hand, as a visitor does on the site. Its operations would bring `acknowledgedWritesKept` and `failoverWithin` into play, and it would rehearse the signaller beside the dispatcher (0014). It would also make liveness much harder to judge, since a signaller can hold up trains on purpose. Left out unless T5 finds the hunt too narrow without it.
4. **The field's reports in chaos mode.** A field report has only what changed since the last one ([0010](decisions/0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)). Chaos mode reorders frames within a connection, so a section that went clear and then occupied could reach its area occupied and then clear, and stay believed clear until the next full report. Troupe says safety must hold in chaos mode too. If the hunt finds this, the likely fix is a sequence number on each report, and 0010 is updated.
5. **Timings to vary.** Milestones 1 and 2 made every timing an option so the hunt could vary them: `ttlMs`, `marginMs`, `holdMs`, `cabHoldMs`, the field's cycle, approach and overlap release. The hunt runs the site's timings. T8 should run one round with tight ones (a short `ttlMs`, a long field cycle) to look for orderings the defaults hide, and 0021 says what it found. **T8:** `npm run hunt -- --timings tight` runs a 45 s `ttlMs` and a 1.5 s field cycle. On 1,000 seeds of each mix in each mode, no safety invariant broke, and three runs left a route locked behind a train that overran at the edge of an area ([0021](decisions/0021-the-hunt.md)).
6. **A visitor's run as a replay line.** A live run on the site is its seed and script, not a Rehearsal plan, and runs with the plant as the first seed rather than a client. Turning one into a line would mean running the site on Rehearsal's world. Not planned. A visitor who breaks something on the site can't share it as a line yet.
7. **Seeds in the visitor's browser.** Troupe's Rehearsal page runs festival night's seeds in a worker as the visitor watches (Troupe's 0044). Signal Box's runs are much heavier, seconds each rather than milliseconds, so a visitor would see a few a minute. The hunt page shows the hunt's numbers instead. Revisit if T2's cost comes in far under estimate.
8. **Drift past the authority's margin.** Rehearsal's drift faults reach 2%, and the authority's margin covers about 8% (milestone 2, T6), so no drawn run tests the margin's edge. A hand-made plan with a drift of 10% for a minute should show `noUnsafeAuthority` fail, and that's worth a test in T3, with the violation marked expected past the margin, as Troupe's `oneLiveInstance` does past the lease's. **T3 moved it to T5.** Marking the violation expected means knowing which node drifted while it held which train's computer, from the history's `start`, `fault` and `shards.acquire` entries, which is the cluster's story rather than the plant's. T5, which brings in drift with the mixes, writes the plan and the marking together. **T5 found no marking is needed.** A drift of 10%, slow or fast, on each node in turn for five minutes of the rush breaks no safety invariant (`test/rehearsal/drift.test.ts`), nor did twelve minutes on four seeds. An authority that outlives its lease covers only track its area still holds for the train, by its routes and by occupancy, so nothing is given to another train until the train has gone. The margin keeps a computer's view of its lease honest, but trains are kept apart without it ([0011](decisions/0011-movement-authority-is-a-lease.md)).
9. **What T2's measuring found, for the hunt.** Fifty seeds with Rehearsal's own faults, before any invariant exists, turned up three things, and T4's tests a fourth. T2 leaves them alone, so T5 and T8 can find them by their invariants and record their failing runs before the fixes:
   - **A radio storm.** In 11 of 50 seeds (1, 7, 9, 14, 17, 32, 42, 45, 46, 47, 50), a train holding a refused version of an authority sees the area repeat that same version in reply to its next report. The computer takes it for a new one, refuses it again and reports at once. That's a ping-pong over the radio with no wait in it, and each `renew` starts another, so messages grow without bound, past 70,000 a minute through the quiet tail. It costs a run up to 18 s and an 810 MB history. A liveness bug, and a cost one: T8 fixes it before its first round. **T8: fixed.** A computer started again while its train stood inside the 20 m stand-off counted less than no room to the authority it was registered with, refused it though standing, and reported again at once each time the area repeated it (`radio-storm` in [0021](decisions/0021-the-hunt.md)). **Found by `timetableRecovers` (T5).** In the first hundred seeds of the `all` mix, 28 fail it, most with the railway standing still from the end of the faults at 720 s to the end of the run, and the radio carrying close to a million messages over those eight minutes (seed 2).
   - **Overruns with nothing on the display.** 12 of 50 seeds record `authorityOverrun` with `display: null`. The computer stops showing any authority once its deadline passes, while the train is still moving, under drift and clock jumps. Likely `noOverrun`'s first finding in T3 or T5, and maybe 0011's margin at work.
   - **A repaired track circuit releases a route ahead of its train (T4).** With track circuits failing at ten times their rate, alone, on the rush, seed 1: route `J_S8-J_J7` runs to the edge of the layout, has no overlap, and locks only `J_T16`. It was set for u2 at 519 s, and `J_T16`'s track circuit failed to occupied at 534 s. When it was repaired at 652.7 s, the section read clear, and sectional release took that for the train leaving the layout: "the last section of a route with no overlap … releases when it goes clear, which it can only do once every section before it has released behind the train". A failed circuit breaks that assumption. The junction released the route with u2 at 20 m/s two sections short of it, and took its authority away. u2 braked with nothing on its cab, which `noOverrun` caught at 655.6 s, and ran on into a section no longer locked for it. A wrong-side failure of the interlocking, not of the fault: the likely fix is to release that last section only once a train has been seen entering it from the section behind. T4 leaves it alone, pinned in `test/rehearsal/fail-safe.test.ts`, so T8 records its failing run before fixing it. **T8: fixed.** The last section of a route to the edge releases on reading clear only once no train holding authority through the route still has a step behind it that isn't known clear (`repaired-track-circuit` in [0021](decisions/0021-the-hunt.md)). T8's `blank-cab` fix had already stopped u2 braking with nothing on its cab. Round 1 found the same thing for any section: two failed track circuits, the one ahead still failed and the front repaired, look like a train leaving the front. No section now releases while a train holding authority through its route still has a step behind it that isn't known clear, or last reported its head in a neighbour's track, off its steps (`two-failed` in [0021](decisions/0021-the-hunt.md)).
   - **Slow recovery after a blackout.** A 20 s partition of the plant's member at 30 s delays the last train by about 70 s and a branch train by nine minutes. The junction lost its indications while a train left it, so it never saw it leave, and held its route until the train's authority from it lapsed. Fail-safe as 0010 means, but `timetableRecovers`, at about 5 minutes, would flag it. T5 decides whether it's a bug or the limit it marks expected. **T5: neither, as `timetableRecovers` judges.** The railway never stands still for longer than 295 s in that run, inside the seven minutes: the branch train is late because it's put behind others at the junction, not stuck, and every working ends. The scenario test passes it with every invariant.
10. **A planted bug in a replay line (T6).** A line carries Troupe's `plant` for Troupe's own planted bugs, and refuses to replay on a scenario that doesn't plant the same one. Signal Box's planted bugs are the scenario's, not Troupe's, so a line has nowhere to name one, and `--replay` would replay a planted bug's line without its bug. T6 decides how a line says which bug it was found with: in the scenario's `version`, say, as `<commit>+<bug>`, which the replay already compares, or by asking Troupe for a field a scenario may fill. **T6: in the version,** as `<commit>+planted=<bug>`, which needs nothing from Troupe. `--replay` plants the bug a line names, and the site, which never plants, replays it clean.
11. **Invariants no planted bug has caught (T6).** The outcome asks that each invariant be shown catching what it's for. `noPointsUnderTrain` and `noRunThrough` aren't yet: `points-unlocked`, their bug, is tolerated, since every train the area knows is held by a lock checked before the points' own. `noRunThrough` does fail, in 37 of the 1,000 railway seeds, with or without a bug, and T8 takes those up. A bug past every lock, such as a signal that clears before its points are detected, would show both, and is a candidate for T8 or milestone 5. Milestone 5 should also look at `trusts-old-occupancy`'s window: three of the junction's routes have no points, so a restarted junction could clear one on its journal's occupancy before the field's first report, over the train it was set for.
12. **Who held a lease, from a history alone (T7).** Rehearsal records the database's `journal.append`, `shards.acquire` and `shards.release`, but not `shards.renewAll` or `remember`, and an acquire answers `ok` whether or not it got the lease. So a history can't say which node held a shard from its database entries. T7 takes the holders from each node's own `shardAcquired` and `shardReleased` events and its `spawned` events' paths, `/system/sharding/<type>/<shard>/<id>`, which say which shard each entity is on. A node cut off by a partition draws as holding its shards until it says its lease ran out, by its own clock, and the store may have granted the lease to another node first. The panel then lags the store by up to a lease. Raised with Troupe, in its roadmap under "Later ideas": record `renewAll` in the history, with whether each lease was granted, and export `shardOf` (or `entityOf`) and `decodeReplay` from the Rehearsal entry, so a scenario needn't parse paths or decode a line by hand. `src/rehearsal/line.ts` reads a line's base64url JSON itself meanwhile.
