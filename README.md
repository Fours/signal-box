# Signal Box

A railway signalling system on a [Troupe](https://github.com/Fours/troupe) cluster. Trains run on a simulated railway, the plant, and the control system keeps them apart: it sets routes, locks points, clears signals, grants each train permission to move, and releases the track behind it. Rehearsal then attacks it with faults, seed by seed, and checks against the plant that no two trains ever meet.

Troupe's own demos show a counter, a cart and a bank account. Signal Box puts the same guarantees under something people understand at a glance, where a broken invariant is a collision, not a wrong number. It's Troupe's second real user, after [Steadfast](https://github.com/Fours/steadfast).

**Try it in your browser: [signalbox.kylewillett.com](https://signalbox.kylewillett.com/)**, read [how it works](https://signalbox.kylewillett.com/how-it-works/), and see [what the hunt found](https://signalbox.kylewillett.com/hunt/). The write-up, [Permission that runs out](https://signalbox.kylewillett.com/design/), tells the design as one story.

[![The signalling panel: the demo network's three areas, lit by what each interlocking knows, with trains labelled by headcode and the log beside it](docs/images/panel.png)](https://signalbox.kylewillett.com/)

> **Status:** all seven milestones are built, and the last stays open until someone new to the project has read the write-up. The railway runs in one process, in a browser's Web Worker, and as real processes on Postgres. The hunt has found 67 bugs in it, none of them two trains meeting, each fixed and playable on the panel from a run recorded before its fix, and its last round, 72,000 seeds on the finished code, broke no rule. See the [roadmap](docs/roadmap.md), the specs for milestones [1](docs/milestone-1.md), [2](docs/milestone-2.md), [3](docs/milestone-3.md), [4](docs/milestone-4.md), [5](docs/milestone-5.md), [6](docs/milestone-6.md) and [7](docs/milestone-7.md), and the [decision records](docs/decisions/).

## Try it

Signal Box needs Node 26 (see `.nvmrc`).

```bash
npm install
npm run site
```

That serves the demo site with Vite, at the address it prints: the signalling panel, running the timetable `network-hour` on three nodes in a Web Worker, as the deployed site does. Everything runs in the page, with nothing behind it ([0016](docs/decisions/0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)).

- **Watch.** The clock shows the railway's time of day. Pause it, or run it from ¼× to 256×. Each run has a seed, shown at the top, and `?seed=` picks one.
- **Work it by hand.** Turn the dispatcher off, click an entrance signal, then an exit signal, to set a route, and click a set route's entrance to cancel it. The log says what the interlocking refused, and why.
- **Break it.** Kill a node and start it again, cut a train's radio from its popover, or fail a track circuit from a section's. Signals drop to danger and trains stop, and once the fault clears, every train starts again.
- **Make it lie.** Click a section to make its track circuit or axle counter read clear, or to drop something on the line, and click a set of points to stick or bypass their detection. A train on a section its area believes clear is drawn as a lie. Make one under a train standing on the single line, and the area marks the section suspect and holds every route over it at danger. Make the same lie on the junction, which has track circuits alone, with the train's radio cut and the junction's node killed, and the junction sets a route over a train it can't see: what no interlocking catches with the evidence it has.
- **Look back.** Drag the timeline under the panel to see it as it was at any moment of the last hour, then go back to live.
- **Look inside.** Open **Backstage** to see a node's actors, their state and their journals, and click an area or a train on the panel to select it there.
- **See it up close.** Under the panel, a 3D scene shows one area as it really is. Click an area's name to see it, or a train to follow it.

The panel is drawn from what the railway recorded, never by asking the control system ([0017](docs/decisions/0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). The [how-it-works page](https://signalbox.kylewillett.com/how-it-works/) has the key to its colours.

### The close-up

[![The panel above the close-up of the junction: train 1T01, hidden from the interlocking, stands on track tinted white, believed clear, with the lie marked in pink](site/src/how-it-works/close-up.jpg)](https://signalbox.kylewillett.com/)

The panel shows the railway as the interlocking knows it. The close-up under it shows the railway as it is: one area at a time, in 3D, in the hour before dawn, with its trains, its points throwing and its signals' lamps. Both are drawn from the same views, so they can't disagree about where a train is ([0029](docs/decisions/0029-the-scene-draws-the-plant-from-the-views.md)), and the close-up only watches. In the picture, a track circuit lies under 1T01, and **Show what the interlocking believes** tints the track white: locked in a route, and believed clear, with a train standing on it. Replays and recorded runs play in both views, and stop in both where they went wrong.

Drag to walk round a board, or use the arrow keys, with `+`, `−` and `0` for nearer, further and the whole board. It needs WebGL, and without it the panel works as before. Each area's board is laid out by hand in the layout file ([0028](docs/decisions/0028-the-scene-is-a-board-per-area-laid-out-as-data.md)), and its scenery came from Little Railway, a scene in another project of mine.

**[Little Railway](https://signalbox.kylewillett.com/little-railway/)** runs here too, at `/little-railway/`: two loops that cross at a diamond and over a bridge, [`layouts/little-railway.json`](layouts/little-railway.json), with two trains that lap for ever and take turns at the diamond.

### The examples

```bash
npm run example
```

[`examples/outcome`](examples/outcome) runs milestone 1's outcome on the double junction, on virtual time, and narrates it: the route request, the points moving and being detected, the signal clearing, a conflicting route refused, the train's progress section by section, each release behind it, and then the refused route setting. It exits 1 if the plant records any incident.

Then restart the interlocking mid-run:

```bash
npm run example -- --restart-at 40s
```

At 40 s the train is between S1 and S4, with S4 clear ahead of it. The area stops and starts again from its journal. Every signal goes to danger, the routes come back, and S4 clears again only once fresh indications from the field prove the way ahead is clear. Try other times: a restart while the train clears a section can leave that section locked, since nothing releases a lock on a guess, and the example then cancels the route so approach locking releases it.

### The network on three nodes

```bash
npm run example:network
```

[`examples/network`](examples/network) runs milestone 2's outcome: the timetable `network-hour` on the demo network, on three nodes of a Troupe cluster in one process, on virtual time. The log tells each route the dispatcher sets and each one it's refused, each authority granted, extended or shortened, each handoff at a boundary, each crossing at the passing loop, and each train turning round at the terminus. It takes about 15 s, and exits 1 if the plant records any incident or a working never ends.

Then kill a node mid-run:

```bash
npm run example:network -- --kill node-2 --at 20m
```

From 20 minutes in, once node-2 holds something, it dies as `kill -9` would: no goodbye, and no journal or shard store from that moment. Its areas' signals drop to danger on their own, any of its trains brake to a stand on their cabs, and its areas, trains and dispatcher start again on the other two nodes. The timetable carries on to its end. Try `node-1` or `node-3`, and other times.

### The railway in Docker

The same railway runs as real processes: three nodes and the plant, each its own Node process, on Troupe's TCP transport and Postgres, at real time ([0031](docs/decisions/0031-the-railway-runs-as-processes.md)). With Docker running:

```bash
npm run cluster:up
```

That builds the image, starts everything, and follows its log, told in plain words. The signalling panel is at [127.0.0.1:7080](http://127.0.0.1:7080): the site's own, with the close-up under it, drawn from the real cluster ([0032](docs/decisions/0032-the-panel-on-the-real-cluster.md)). Set routes, cut radios and fail track circuits on it as on the site. Real processes can't be paused or wound back, so it has no speeds and no timeline. The timetable is `network-hour`, repeating. The first train moves off within about ten seconds, and node-2 runs the single line's interlocking and the dispatcher. From another terminal, kill it as `kill -9` would:

```bash
npm run cluster:kill -- node-2
```

On the panel, node-2's signals drop to danger, and it goes from unreachable to dead as the cluster gives it up, with its area back on another node. This is what one kill looked like in the log, about 50 s after the start, from the kill to the first train on a new route:

```
  55.7s  node-2 is killed. It ran the single line’s interlocking, the dispatcher and the computer driving 2W00.
  57.3s  2W00 hears nothing from the computer driving it, so its brakes stay on.
  57.4s  Signals L_S1 and L_S7 drop to danger, with nothing from the single line’s interlocking to hold them clear.
  60.5s  The others notice that node-2 has stopped answering.
  64.4s  The computer driving 2W00 is back, on node-1, 8.7 s after node-2 went.
  64.4s  The dispatcher is back, on node-3, 8.7 s after node-2 went.
  65.0s  The single line’s interlocking is back, on node-3, 9.2 s after node-2 went. It has its routes, from its journal, and clears no signal until the railway reports.
  65.0s  Signal L_S1 clears again: the way past it is known to be safe.
  65.0s  Signal L_S7 clears again: the way past it is known to be safe.
  66.0s  2W00 is driven again, by its computer on node-1.
  67.4s  The dispatcher keeps single-track stretch SL2 for 2W00, so nothing meets it there.
  67.4s  The terminus sets a route from signal T_S4 to signal L_S8.
  70.5s  node-2 has been silent too long, and is out of the cluster.
  70.5s  The terminus lets 2W00 run as far as signal L_S8, where the single line begins.
  70.5s  The single line agrees to take 2W00 on from the terminus, before it gets there.
  71.2s  2W00 moves off.
  71.5s  The dispatcher asks for a route from signal L_S8 to signal L_S2 for 2W00, and is refused: it conflicts with the one from signal L_S1 to signal L_S3. It keeps asking.
  72.7s  1T01 passes signal L_S7, into the single line, cleared since node-2 went.
  79.3s  2W00 passes signal T_S4.
```

1T01 never stopped. It runs on **movement authority**, permission from an area to go so far, until a time, and what it held outlasted the failure. The signals ahead of it did drop, since a signal shows proceed only while something keeps telling it to. Then:

```bash
npm run cluster:start -- node-2   # start it again: it takes back its share
npm run cluster:judge             # judge the run so far, by the hunt's own safety invariants
npm run cluster:logs              # follow the log again
npm run cluster:down              # remove it all, the database included
```

- **Kill what you like, but the plant.** With all three nodes gone, every train brakes to a stand inside its authority, and runs on once they're back. The plant is the railway itself, so if its process ends, so does the run, and `cluster:up` won't start another until `cluster:down` has removed the last one.
- **Look inside.** Each process serves Troupe's Backstage: the plant at [127.0.0.1:7081](http://127.0.0.1:7081), and node-1 to node-3 on 7082 to 7084. The panel links to each. Nothing else is published, and nothing beyond this machine.
- **`npm run cluster:smoke`** does all of the above and checks it, as CI does. It takes about two minutes once the image is built.

### What a killed node costs

`npm run cluster:numbers` kills a node, waits, starts it again and kills the next, and reads what each kill cost from what the railway recorded. Over 20 kills with `kill -9`, on one Apple M5 Pro ([0033](docs/decisions/0033-what-a-failover-costs-the-railway.md)):

| Seconds after the kill, or for how long | Median | Worst |
| --- | --- | --- |
| The area running on another node | 9.1 | 11.2 |
| The dispatcher running on another node | 9.2 | 10.0 |
| A train's computer running on another node | 9.4 | 10.0 |
| A signal at danger that had been at proceed | 8.0 | 9.3 |
| A cab braking on its own, hearing no computer | 8.1 | 9.9 |

No train's authority ran out, and there was no incident. One train was brought to a stand that wouldn't have stood there anyway, for 4.6 s. The node's lease lasts 10 s and the train's authority 60 s, so a train runs through the gap on what it already holds.

## The network

The demo network, [`layouts/network.json`](layouts/network.json), joins milestone 1's three layouts into one railway of 47 sections in three areas:

- **`junction`:** a double-track main line from the west, and a branch from the south joining it on the flat at a diamond.
- **`single`:** east of the junction the two lines close to one, which runs through a passing loop, with a single-line stretch each side of it.
- **`terminus`:** the single line opens out to three platforms at buffer stops.

Each area is an interlocking of its own. Where two meet, a boundary signal faces into each, and a route may end at it. Its overlap runs on into the neighbour, which locks it only by its consent ([0013](docs/decisions/0013-areas-meet-at-the-fringe.md)).

**The timetable**, [`timetables/network-hour.json`](timetables/network-hour.json), is data, checked by its own schema, as layouts are: 8 trains and 12 workings over an hour. Trains enter at the edges, call at the loop, cross there, turn round at the terminus and leave. The **dispatcher** runs it ([0014](docs/decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). It asks each area to set routes ahead of each train, holds a train whose route conflicts with another's by asking again on its next poll, and claims a single-line stretch for one train before it asks for a route onto it, so two trains never wait for each other face to face. It has no power a signaller lacks: it sets and cancels routes, and tells trains to change ends.

**On a cluster** ([0015](docs/decisions/0015-the-plant-is-a-cluster-member-of-its-own.md)), the plant is a member of its own, hosting each area's field and each train's cab and radio. Three nodes host the areas, the trains' computers and the dispatcher, as Troupe sharded entities that journal to one shared store. Kill a node, and what it held starts on the others once its shards' leases run out.

## Movement authority is a lease

A train driven from its cab doesn't read the signals. Its on-board computer runs on **movement authority**: permission from the area to run up to an end, a signal, a boundary or the edge of the railway, until a deadline ([0011](docs/decisions/0011-movement-authority-is-a-lease.md)).

- The computer reports over the radio every few seconds, and the area answers with the authority it holds for the train and a lease of 60 s. The train measures its deadline from when it sent the report, less a margin, so it's always earlier than the area's.
- The authority grows only as routes ahead clear, and the area journals each grant before the train hears of it. Cancelling a route shortens the authority, and the area keeps the route locked until the train agrees it can stop short.
- The computer keeps to a braking curve that stops the train at its end of authority, or by its deadline, whichever comes first. If renewal stops, because the radio is cut or the area or the computer has died, the train brakes to a stand within the authority it already holds. If the computer itself dies, the cab brakes on its own after 2 s.
- At a boundary, the next area accepts the train before its authority reaches the boundary signal, so the train runs from one area into the next without stopping.

**Why a lease:** it's the same idea that keeps one live instance of each Troupe entity. The area may only count an authority over once its lease has run out on its own clock, and the train stops by the lease's end on its clock, with a margin for the clocks drifting apart. So a train never holds authority the area has given to someone else, whatever dies, and the two clocks are never compared. The computer keeps nothing of its own ([0012](docs/decisions/0012-a-trains-computer-keeps-nothing.md)): it starts again on any node and learns what it may do from the area, and where it is from the cab.

## Rehearsal

Killing a node by hand shows the railway survives one failure. The hunt looks for the ones nobody thought of. It runs the railway and its cluster under [Troupe](https://github.com/Fours/troupe)'s Rehearsal: twenty minutes of the morning rush, [`timetables/network-rush.json`](timetables/network-rush.json), on three nodes, on simulated time, under faults drawn from a seed. Nodes are killed, paused and cut off, the network drops, delays and reorders messages, clocks drift and disks hang, and the railway has faults of its own: radios that drop and delay, points that stick or lose detection, track circuits that fail, and trains that brake late. The plant runs in Rehearsal's world, beside the cluster, where no fault can stop it ([0018](docs/decisions/0018-the-plant-runs-in-rehearsals-world.md)).

After every run, invariants judge what happened on the plant's own record, never on what the control system believed ([0019](docs/decisions/0019-safety-is-judged-on-the-plants-record.md)): no two trains on the same track, no points moved under a train, no train past its authority, no cab showing authority over another train's track, the railway moving again once the faults end, and nothing left locked for a train that has gone.

```bash
npm run hunt -- --seeds 1..1000
```

That runs seeds 1 to 1,000 of the `all` mix across worker processes, every core but one that fits in half the machine's memory, and prints a summary. A failing seed is shrunk to the fewest faults that still break it, and printed as one line that replays it:

```bash
npm run hunt -- --replay 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MzczMTAsIndvcmxkIjoibGF0ZUJyYWtpbmciLCJtcyI6ODU0NzIsImRhdGEiOnsidHJhaW4iOjcsImV4dHJhTSI6NDAwfX1dLCJ1bnRpbE1zIjoyMDAwMDAsInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub092ZXJydW4iLCJtZXNzYWdlIjoiVHJhaW4gdTIgcGFzc2VkIHRoZSBlbmQgb2YgaXRzIGF1dGhvcml0eSwgc2lnbmFsIExfUzgifSwidmVyc2lvbiI6IjEuOC4wIn0'
```

That one is a run the code can't pass, made by hand, since the fixed code fails no seed the hunt draws: train u2 braking late by 400 m, twice the shortest overlap, overruns L_S8. Paste a line into **Replay a line** on the panel, or open it as `https://signalbox.kylewillett.com/#replay=<line>`, and the run plays there, drawn by the same code as the live railway, and stops where it went wrong ([0020](docs/decisions/0020-a-run-is-drawn-from-its-history.md)). `--mix` picks the faults (`all`, `nodes`, `network`, `railway`, `heavy`, or `lies`, the wrong-side failures of milestone 5), `--mode chaos` lets the network reorder messages, `--planted <bug>` hunts for a bug planted on purpose, and `--railway little-railway` hunts Little Railway instead. CI hunts seeds 1 to 100 of every mix, in both modes, on both. The options are at the top of [`scripts/hunt.ts`](scripts/hunt.ts).

The hunt ran in rounds, each failure shrunk, recorded, fixed and kept as a regression in [`test/rehearsal/found.ts`](test/rehearsal/found.ts), until a round of 10,000 seeds of each of milestone 4's mixes in both modes broke no invariant. The last round, on the finished code, ran 5,000 seeds of every mix in both modes on the network and 1,000 on Little Railway: 72,180 runs, and none broke one. It took four tries, which found six more bugs ([0026](docs/decisions/0026-the-hunt-for-wrong-side-failures.md)). [The hunt page](https://signalbox.kylewillett.com/hunt/) lists each bug, in plain words, with a link that plays its run on the panel, and [0021](docs/decisions/0021-the-hunt.md) has the numbers.

### Wrong-side failures

```bash
npm run hunt -- --seeds 1..1000 --mix lies
```

That runs a thousand seeds of lies: track circuits and axle counters that read clear, points' detection stuck or bypassed, and obstructions on the line, with kills, pauses and partitions of the nodes beside them. A lie the area had evidence against and missed fails the seed, judged by `liesNoticed` within 3 s, and so does any train that strikes what lies in its way. A lie no interlocking could catch is a named limit, marked expected with why ([0022](docs/decisions/0022-any-one-lie-and-what-is-beyond.md)). The summary counts each kind of lie, how many hid something, and how many were noticed or beyond a limit. In the last round, 44,791 lies hid something. 44,108 were noticed in time, and the other 683 were each beyond a limit ([0026](docs/decisions/0026-the-hunt-for-wrong-side-failures.md)). The hunt page's "Wrong-side failures" plays each lie before and after its fix, each bug found, and each limit.

### Is the judge any good?

A hunt that passes is worth what its judge is worth. `npm run mutate` breaks the interlocking's rules and the hunt's invariants one small change at a time, with Stryker, and asks whether the unit tests notice. They notice 95.16% of the rules' mutants and 88.46% of the invariants', and the survivors have been read ([0034](docs/decisions/0034-mutation-testing.md)). `npm run mutate:railway` asks the harder question: with no unit tests, would the hunt have noticed? It rehearses 300 of the broken rules in 20 runs each.

```bash
npm run mutate -- --target rules   # about 12 minutes
npm run mutate:railway             # then this, about 35 more
```

It caught 69 of the 300. The rules overlap, so with one broken another usually still keeps the trains apart: 66 of the 69 were caught because the railway stopped for good, and 110 of the 228 missed changed nothing at all in 20 runs. So a passing hunt says no fault drawn so far has beaten the rules, not that each rule is right, which is what the unit tests are for. The work found no fault in the rules and three in the judge, all in what it excused. With those fixed, the hunt's next round found bugs an earlier one had marked as expected.

## The dev view

```bash
npm run dev
```

It opens a rough SVG view of a built-in layout, for building and checking layouts, with the railway on the page's main thread for debugging ([0008](docs/decisions/0008-the-simulation-runs-in-a-web-worker.md)). It isn't the signalling panel, which is the site's.

- Pick a layout. Sections are red where the plant has a train, green on a route whose signal has cleared, white on a route that's set or releasing, amber while approach locked, and dashed while the area doesn't know.
- Click an entrance signal, then an exit signal, or the square at the end of the track a route runs to, to set a route. Right-click an entrance to cancel its route. Refusals show beside the view, with their reasons.
- Place a train at any signal. The lineside driver drives it, stopping at signals at danger.
- Run time at 1× to 20×, restart an area, and watch the plant's record, with incidents in red.

Pick **Demo network, timetable network-hour, on three nodes** to run the timetable on a cluster in the page, with Troupe's default membership and leases:

- Trains are labelled by headcode, with a blue line to their end of authority, as their computers hold it.
- The nodes list says which node holds each area, each train's computer and the dispatcher. **Kill** a node and watch its signals drop to danger, its trains brake, and what it held come back on the others. **Restart** it and it rejoins, and takes shards back.
- Turn the **dispatcher** off to set routes by hand, as on the built-in layouts. Trains still enter on the timetable, and wait at their first signal until a route clears ahead of them.

## Develop

```bash
npm run lint        # ESLint, with the import and runtime fences in eslint/fences.js, then Prettier
npm run typecheck   # the editor config, the build config with no Node or DOM types, and dev/
npm test
npm run coverage    # enforces 90% lines on src/
npm run build       # tsc → dist/
npm run schema      # build, then write layouts/layout.schema.json from the Zod schema
npm run site        # the demo site, served by Vite from site/
npm run site:build  # the demo site, built to site/dist/
npm run measure:clocks  # build, then find how far apart the cluster's clocks may be before a train strikes something
npm run measure:scene  # build the site, then time the close-up's frames on this machine's GPU
npm run shot:scene  # build the site, then draw the close-up's pictures on this machine's GPU
npm run shot:design # build the site, then draw the write-up's pictures of the panel
npm run test:e2e    # build the site, then drive it in Chromium with Playwright, on a desktop and a phone
npm run postgres:up   # Postgres in Docker, on port 5442, for test:cluster. postgres:down removes it
npm run test:cluster  # build, then run the railway as real processes on Postgres, at real time: about 2 minutes
npm run test:e2e:cluster  # build, then drive the panel in Chromium on the railway as real processes: about 2 minutes. Needs Postgres
npm run measure:ticks  # half an hour of that, with two pages open, to see that the plant keeps its ticks
npm run cluster:smoke  # run the railway in Docker, kill a node, and judge the run: about 2 minutes
npm run cluster:numbers  # kill 20 nodes one after another as real processes, and time what each kill cost: about 11 minutes. Needs Postgres
npm run mutate      # do the unit tests notice a broken rule? Stryker on the interlocking's rules and on the invariants
npm run mutate:railway  # would the hunt have? 300 of those broken rules, each rehearsed in 20 runs. Needs a `rules` report first
npm run hunt        # build, then hunt seeds across worker processes: -- --seeds 1..100 --mix railway
npm run deploy      # build the site and publish it to signalbox.kylewillett.com (DEPLOY.md)
```

`npm run test:e2e` needs Playwright's Chromium once: `npx playwright install chromium`. After a deploy, `npm run test:e2e:live` runs the same tests against the deployed site. [DEPLOY.md](DEPLOY.md) has the one-time setup.

| Folder | What's in it |
| --- | --- |
| `src/layout/` | The layout format: types, Zod schema, checks, and routes, overlaps and conflicts derived from the track |
| `src/field/` | The messages between the plant and the control system |
| `src/plant/` | The railway itself, and the field actor that fronts it |
| `src/interlocking/` | The interlocking: a persistent Troupe actor per area, with fringe locks, trains and their authority |
| `src/train/` | The on-board computer: a train's driver, on its movement authority |
| `src/timetable/` | The timetable format: types, Zod schema and checks |
| `src/dispatcher/` | The dispatcher, which runs a timetable |
| `src/worker/` | The live run behind the site, and the watched run behind the real cluster's panel: pacing on virtual time, commands and the script, views built from the record, the timeline's history, and Backstage's bridge. It names no worker globals |
| `src/sim/` | Wires the plant and the control system together: on one system (`createSim`), or as a cluster in one process (`createNetwork`), each member set up by the same code Rehearsal uses, and `scaledScheduler` for faster than real time |
| `src/rehearsal/` | The railway as a Rehearsal scenario: its world, the railway's own faults, the fault mixes, the safety and liveness invariants, the planted bugs, and reading a replay line |
| `cluster/` | The railway as processes: the plant's and a node's, on TCP and Postgres, the server of its panel, the judge of a real run, the narrator of its log, and the Dockerfile. Node code, not under `src/`'s rules |
| `layouts/` | The built-in layouts, as JSON: a double junction, a passing loop, a terminus, the demo network that joins them, and Little Railway. The last two have a 3D board for each area |
| `timetables/` | The built-in timetables, as JSON |
| `site/` | The demo site, on Vite and React: the panel at `/`, `little-railway/`, `how-it-works/`, `hunt/`, the write-up at `design/`, the close-up in `src/scene/`, and the worker's shell, the only file that touches the worker's globals. `cluster/` is the real cluster's page, which the plant serves and the site never carries |
| `e2e/` | Playwright tests of the built site, and in `cluster/`, of the panel on real processes |
| `dev/` | The dev view, on Vite and React |
| `examples/` | `npm run example` and `npm run example:network` |
| `scripts/` | The hunt, the mutation runs, the schema's writer, the memory, run-cost and failover measures, the `cluster:*` commands and their smoke test, and the deploy |

Three rules hold everywhere, and lint enforces them:

- **The plant and the control system are kept apart** ([0001](docs/decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)). `src/plant/` never imports the control system, `src/interlocking/`, `src/train/` or `src/dispatcher/`, and none of them imports it. They meet only through the field, the cab and the radio. Safety is judged on the plant's record, never on what the interlocking believes.
- **`src/` runs on any runtime.** No Node built-ins, no `process`, no DOM, since the site runs it in a Web Worker.
- **Time and chance are injected** ([0003](docs/decisions/0003-every-source-of-time-and-chance-is-injected.md)). The same seed gives the same run, which is why the tests and the example run on virtual time.

## Glossary

These are the terms the code, the logs and the views use.

**The railway**

- **Section:** a length of track whose occupancy is detected, by a track circuit or axle counters. The interlocking only knows where trains are through these.
- **Joint:** where sections meet. A route ends at a signal's joint, or at a joint at the edge of the layout.
- **Points:** a switch between two tracks, with a toe and two legs, normal and reverse. A motor throws them, and they're detected in a position only once they lie in it. Points may move only when the track over them is clear and no route holds them.
- **Crossing:** two tracks that cross on the flat, at a diamond. Its two sections share one track circuit, so a train on either occupies both.
- **Signal:** shows danger (red) or proceed. A signal shows proceed only while a route from it is set and locked, and every section on that route is clear.
- **Area:** the part of a layout one interlocking controls. A route never crosses an area's boundary.
- **Boundary signal:** a signal at the joint between two areas, facing into one of them. A route in the area behind may end at it, and its overlap runs on into the neighbour.
- **Fringe:** a neighbour's sections that an area's approaches and overlaps run over. The area reads them, but never commands anything there.
- **Fringe lock:** an overlap in a neighbour, locked by the neighbour at the wanting area's request, restated every cycle. A boundary route's signal clears only while its fringe lock is held.
- **Single-line stretch:** track trains use both ways, with nowhere to pass. The dispatcher claims one for a train before it sets a route onto it.
- **Passing loop:** two tracks side by side on a single line, where two trains going opposite ways cross.

**Routes and locking**

- **Route:** a path from an entrance signal to an exit signal, or to the end of the track. Setting it moves and locks its points, and locks its sections. Two routes that share a section or set points differently conflict, and only one can be set. Most routes are derived from the track; a layout lists the rest by hand.
- **Setting:** each time a route is set counts as a new setting, so a late timer or message for an old one is ignored.
- **Overlap:** a short distance past the exit signal that must also be clear and locked, in case a train overruns it. It's released once the train has stood at the exit long enough, or has gone on.
- **Approach:** the sections behind an entrance signal where a train may have seen it clear.
- **Approach locking:** once a signal has shown proceed, cancelling its route doesn't release the route until a time has passed, since a train may already be braking for it, or running on it.
- **Sectional release:** the sections behind a train are freed as it clears them, so the next route can set sooner.
- **Releasing:** a route whose signal has cleared and something it relied on has stopped being true, usually because the train has entered it. Its signal never clears again for that setting.
- **Residual lock:** a section a train cleared while its area was down. The area never saw it go from occupied to clear, so it stays locked until someone cancels the route, and approach locking then releases it.

**The system**

- **Plant:** the simulated railway: what's really there, and where each train really is. Only tests, the plant's record and the dev view read it directly.
- **Field:** the only way between the plant and the control system. The interlocking reads **indications** (section occupancy, points detection, signal lamps) and sends **controls** (throw points, show an aspect).
- **Field cycle:** every 500 ms the field sends a full report, and the interlocking re-sends every output. A signal not commanded for 2 s drops to danger on its own, so a dead interlocking's signals fall safe.
- **Stale indication:** an object the interlocking hasn't heard about for 2 s. It becomes unknown, and unknown counts as occupied, so the signals it protects go to danger.
- **Interlocking:** the control system for one area: a persistent Troupe actor that journals what it learns and what it decides. On restart it keeps its routes but forgets what it knew about the railway, and every signal stays at danger until fresh indications prove it may clear.
- **Lineside driver:** the plant's stand-in for a person in the cab. It drives at line speed, sees signals 400 m off, and stops short of any at danger. Timetabled trains are driven by their on-board computers instead.
- **Cab:** the plant's controls on a train: a speed demand, a brake, and a display of the end of authority. A cab nobody drives for 2 s brakes on its own.
- **Radio:** the plant's channel between a train and the areas. The plant owns it, so the hunt can cut, delay and drop its messages.
- **On-board computer:** a train's driver in the control system, one per train, as a sharded entity. It learns where its train is from the cab's odometry, and what it may do from the area.
- **Headcode:** a working's name, such as `1T01`, shown on the train.
- **Working:** one journey in a timetable: where a train starts, the routes it takes, where it calls and for how long, and the working it forms next.
- **Call:** a stop at a signal for a dwell, such as at a platform or the loop.
- **Changing ends:** a train turning round where it stands, its head becoming its tail, as at a terminus platform.
- **Dispatcher:** the control system's timetable runner: one entity that sets routes ahead of trains, holds them, and claims single-line stretches.
- **Node:** one member of the cluster that hosts the control system. A killed node's entities start on the others.
- **The record:** the plant's own log of every change and every incident, judged on the truth, never on a sensor.
- **Incident:** something that went wrong on the railway: a **collision**, **points moved under a train**, a **run-through** (a train passing trailing points set against it), a **derailment** (passing facing points that are moving), a **SPAD**, or an **authority overrun**.
- **SPAD:** a signal passed at danger.
- **Authority overrun:** a cab train running past the end of authority its cab shows, or moving while it shows none.
- **Movement authority:** permission for a train to travel up to a point, the end of authority, until a deadline. A lease the area grants and the train renews.
- **End of authority:** where a train's authority ends: a signal, a boundary signal into the next area, or the edge of the railway.
- **Handoff:** a train passing from one area to the next. The next area accepts it, and grants it authority, before it reaches the boundary.
- **Wrong-side failure:** a failure that makes things less safe, such as a track circuit that shows clear while a train is on it. The plant's lies are wrong-side failures.
- **Axle counter:** a second detector beside a section's track circuit, on the single lines, that counts trains in and out. Either detector reading occupied counts, and one that loses its count reads occupied until it's reset, which the area asks for only once the track circuit agrees the section is clear.
- **Suspect:** a section whose going clear the area can't explain: its train not seen to move on, a train's report still putting it there, or its two detectors disagreeing. A suspect section counts as occupied.
- **Correspondence:** points detected where the area last sent them. Points detected anywhere else are out of correspondence, and count as undetected.
- **Obstruction:** something on the line that isn't a train. Track circuits detect it and axle counters don't.
- **Emergency stop:** what an area sends a train whose way ahead goes bad. The train brakes at once, at its emergency rate, and can't refuse it.

**Rehearsal**

- **Seed:** the number every chance in a run is drawn from: its faults, and when they land. The same seed gives the same run, byte for byte.
- **Fault mix:** which kinds of fault a seed draws, and how often: `all`, `nodes`, `network`, `railway`, `heavy` or `lies`.
- **Invariant:** something that must hold in every run, judged after it on the plant's record. A violation the railway can't defend against, such as late braking inside the shortest overlap, is marked **expected**, with why.
- **Limit:** a lie or an obstruction no interlocking could catch with the evidence it had, such as both of a section's detectors lying at once. Each is named in `src/rehearsal/beyond.ts`, and marks a violation expected only when the run's record shows its conditions.
- **Shrinking:** taking faults out of a failing run's plan, one at a time, while it still fails, to find the fewest that break it.
- **Replay line:** one string with a run's seed, network mode, faults and violation, as the hunt prints it. It replays the run exactly.
- **Planted bug:** a one-line bug that only the hunt can switch on, to show an invariant catches what it's there for.
- **Recorded run:** a run's history, trimmed to what the panel draws, saved before its bug was fixed, so the site can still play it failing.

**Timings.** Points take 3 to 5 s to throw, approach locking holds for 120 s, overlaps for 30 s, and indications go stale after 2 s. Authority lasts 60 s from each renewal, which comes every 5 s, and the dispatcher polls every second. They're plausible, not any real railway's, and they're options so the hunt can vary them (`--timings tight`).

## License

MIT
