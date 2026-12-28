# Milestone 7: Hardening: a real cluster, mutation testing and the write-up

Source: [roadmap](roadmap.md), Milestones → 7.

## Outcome

Everything so far has run in one process, on virtual time. The hunt judged it there, 281,000 runs in milestone 4 and about 200,000 more in milestone 5, and the demo shows it there. This milestone takes the same railway out of the simulator, tests the tests that vouch for it, and tells the story. And:

- the railway runs as separate Node processes, three nodes and the plant, on Troupe's TCP transport and Postgres, in Docker. A reader starts it with one command, kills a node with another, and watches on the panel as its areas' signals drop to danger, its trains run on inside the authority they hold, and its areas come back on the other nodes
- what a failover costs the railway is measured over repeated kills of real processes: how long until an area answers from another node, how long its signals stay at danger, and whether any train was brought to a stand
- a real run is judged as a rehearsed one is, by the same safety invariants on the plant's record and the areas' journals
- mutation testing breaks the interlocking's rules one at a time and asks two questions: do the unit tests notice, and would the hunt's invariants have noticed on their own? It breaks the invariants too, since an invariant that passes a run it should fail makes every passing seed worthless
- Little Railway's ten failing seeds, carried from milestone 6, are each fixed or named as a limit, and the hunt has run its full size on the code as it finally stands
- a write-up on the demo site tells the whole story, for a reader who has never seen a signal box

**Demo at the end:** `npm run cluster:up` starts the railway in Docker, with the panel at `http://127.0.0.1:7080`. `npm run cluster:kill -- node-2` kills a node. The write-up is at `signalbox.kylewillett.com/design/`.

## Scope

In scope:

- Little Railway's ten failing seeds of 1 to 100 in the `network`, `heavy` and `lies` mixes ([milestone 6](milestone-6.md), open question 11), and those mixes on Little Railway in CI
- One clock epoch across processes, and what a node has to be told that it now reads from shared memory
- `cluster/`: a node and the plant as Node processes, on TCP and Postgres, configured by environment
- The plant's process keeping its railway when its place in the cluster is lost
- Judging a real run with the hunt's safety invariants
- Docker Compose with three nodes, the plant and Postgres, a kill-a-node script, a narrated log, and a smoke test in CI
- The panel and the close-up drawn from the real cluster
- Failover measured over repeated kills, in the cluster's terms and in the railway's
- Stryker on the interlocking's rules and on the invariants, and the invariants run against broken rules
- The hunt's last round, on both railways
- The write-up, the README, and the site
- Decision records 0031 to 0034, and updates to 0001, 0003, 0015, 0017, 0021, 0025 and 0026

No ask of Troupe is foreseen. Everything the real cluster needs is on its public entry points: `cluster/tcp`, `cluster/postgres`, `persistence/postgres` and `backstage/server`.

Out of scope:

| Item | Why |
| --- | --- |
| More than one machine | One Docker host is enough to show separate processes, a real network stack and a real database. What a second machine adds is clocks that disagree, which T2 tests by moving them apart (open question 2) |
| The real cluster on the public site | The site has no backend, by design (the roadmap, "Why it exists"). The cluster is for a reader who clones the repo |
| Node faults other than a kill, on the real cluster: pauses, partitions, slow disks | Rehearsal draws those by the thousand, and replays them. Real processes show that what Rehearsal simulates is what really happens, for the fault that's easiest to believe |
| Running the real cluster faster than real time | A lease's expiry is judged on Postgres's clock, so nodes on faster time would measure something that isn't the product (open question 1) |
| A signaller's workload in the hunt | Not planned. It needs moves on sight, which is a milestone of its own (open question 3) |
| Mutating the plant, the train's computer, the dispatcher or the actor that wires the interlocking's rules together | The rules and the invariants are what the claim rests on (open question 5) |

### Changes from the roadmap

- **Little Railway's seeds come first.** Fixing them may change the interlocking's rules, and everything after them measures those rules.
- **The hunt runs once more at the end.** The roadmap doesn't ask for it. But T1 and T7 can both change the interlocking, and the site's claim is about the code as it stands, not as it stood in milestone 5.
- **The panel is drawn from the real cluster.** The roadmap asks only for the processes and a script. Without the panel, a reader would see log lines, when the point of the project is safety you can watch. Milestones 3 and 6 built the views so that this would need nothing new of them.
- **Mutation testing asks two questions, not one.** The roadmap's outcome is that "the invariants catch broken interlocking rules". That isn't what Stryker does by default, which is to run the unit tests. Both are worth knowing, and they answer different doubts ("Mutation testing").

## Design

### Repo shape

```
cluster/                      the railway as processes: Node code, not under src/'s rules
  env.ts                        what a process reads from its environment, checked, naming what's wrong
  clock.ts                      the real scheduler, on one epoch for every process
  database.ts                   the pool, the journal, the shard store and the run's row
  railway.ts                    the timetable and its layout, and what every member is set up with
  member.ts                     one incarnation of a process in the cluster
  record.ts                     the plant's record on disk
  log.ts                        what a process says, as JSON lines
  node.ts                       a node: the areas, the trains' computers and the dispatcher
  plant.ts                      the plant: the railway, its member, and the panel's server
  server.ts                     serves the panel, and its messages to and from the page
  recent.ts                     the leases, as the panel reads them: at most twice a second
  ticks.ts                      whether the plant keeps its ticks, told each minute
  tell.ts                       what a process says for the narrator: its journal, and the railway's trains and signals
  compose.ts                    reads docker compose logs, back in the order written
  story.ts                      the story those lines tell, in words
  narrate.ts                    tells the processes' JSON logs as a story
  judge.ts                      the safety invariants, on a real run
  Dockerfile
docker-compose.cluster.yml    three nodes, the plant and Postgres
docker-compose.test.yml       Postgres alone, for the tests and the measurements
src/
  sim/        + a member's own view of the world, moved from rehearsal/
  worker/     + the watched run: the panel's protocol for a railway it doesn't drive
site/
  cluster/    the page for the real cluster, built for the plant's server and never deployed
  design/     the write-up
scripts/
  cluster.ts, cluster-smoke.ts, smoke-checks.ts, cluster-numbers.ts, failover-cost.ts
  mutate.ts                     do the unit tests notice a broken rule: Stryker, on two targets
  mutate-railway.ts, railway-sample.ts   would the hunt have: a sample of them, rehearsed
test/
  multiprocess/  real processes on Postgres: npm run test:cluster
```

- **`cluster/` reaches `src/` only as `signal-box`** and `signal-box/rehearsal`, as `scripts/` and `examples/` do. The fences gain it, with a planted import in `test/lint-fences.test.ts`.
- **`src/` still runs on any runtime.** Sockets, `pg`, the environment and the clock are all in `cluster/`.
- **`pg` is a dev dependency,** as in Troupe. The site and `src/` never import it, and the image installs it.
- **The members are set up by the code the hunt runs.** `node.ts` calls `nodeSetup` and `plant.ts` calls `plantMemberSetup`, as `createNetwork` and Rehearsal's `setup` do ([0018](decisions/0018-the-plant-runs-in-rehearsals-world.md)). There's no second wiring of the railway to get wrong.

### What sharing a process has hidden

Two things in the control system hold only because every member has shared one process, or one simulation. T2 finds out whether there are more.

**The clocks share an epoch.** Troupe's scheduler reads `performance.now()`, and its contract says "only differences between readings matter". In a real process that counts from when the process started, so two processes' readings have nothing to do with each other. Signal Box compares them. A train's report carries `sentAt`, on its computer's clock, and the area works out from it how old the report is, and so how far the train may have run since. [0025](decisions/0025-the-emergency-stop.md) says the clocks must agree to within `staleAfterMs`, 2 s, "which a real cluster (milestone 7) has to keep". On process clocks they wouldn't come close:

- **A report that looks old** gives its train a long reach, and an occupied section within a train's reach is taken for the train itself. A computer on a node restarted ten minutes after the area's would have its area take an obstruction ahead of the train for the train, and not stop it. That fails to the wrong side.
- **A report that looks new** when it isn't, from a node that started before the area's, is trusted to say where its train is now, however long it waited in a buffer. That's what `sentAt` was added to prevent: a train stopped for itself, for good, or a suspicion cleared on old news.
- **A report's `seq`** is a clock reading too, so that a computer started again never reuses a number an earlier run of it sent. On a clock that starts again with the process, it could.

Rehearsal wouldn't find this. Its clocks drift and jump, but they all start together.

So every process runs on a scheduler whose `now()` is `performance.timeOrigin + performance.now()`, in whole ms: the wall clock as the process started, and monotonic after that, as Troupe needs. It's handed to `createActorSystem`, the plant and the journal's `clock`, so an event's timestamp, the plant's record and every actor's `ctx.now()` can be compared ([0003](decisions/0003-every-source-of-time-and-chance-is-injected.md)). Nothing in `src/` changes. And since the rule is now something a deployment can break, each process checks it: it compares its clock with Postgres's as it starts and every minute after, and exits, saying why, if they're more than 250 ms apart. That keeps any two processes within 500 ms, which is where T2 found it starts to go wrong, not the 2 s 0025 had said.

**When the timetable started.** The dispatcher needs the timetable's time 0, and `nodeSetup` takes it as `startsAt`, a function that reads the world. A node in its own process has no world to read. So the plant's process writes the run's facts, once, to a `run` row in the database beside the journal: an id, the seed, the commit, the timetable, how long a cab holds, and time 0 once every node is up. A node reads the row before it hosts anything, and `startsAt` answers from it. The plant wakes the dispatcher every 5 s, so a node that hasn't yet seen time 0 does nothing and is woken again. A node that comes back after a kill finds the row already there, which it must, since a remembered dispatcher starts without being woken.

The row, rather than a new event in the dispatcher's journal or a field on `wake`, because either of those would change what every rehearsed run does, and every replay line in `test/rehearsal/found.ts` with it.

### The plant as a process

- **It hosts what its member always has:** the fields, the cabs and the radios ([0015](decisions/0015-the-plant-is-a-cluster-member-of-its-own.md)), with the plant stepping on the process's own clock, at real time.
- **The railway outlives its member.** The plant's member can be downed: kill all three nodes and it's a side of one, which never keeps the cluster (Troupe's 0042). A node that's downed exits, and Compose starts it again. The plant's process can't do that, since the trains would go with it. It ends the member, joins again as a new one on the same railway, and the railway runs on meanwhile, with its trains braking to a stand as their cabs hear nothing. Rehearsal already does this with `incarnationView`, which moves from `src/rehearsal/` to `src/sim/`, so both use one.
- **A plant that dies ends the run.** The railway is the physical world, and nothing brings that back from a journal. Its container doesn't restart, and starting it again on a database that has a run in it is refused, with a message that says to run `cluster:down` first: the journals would describe a railway that no longer exists.
- **It keeps the record.** The plant's record is what a run is judged on, so the process writes each entry to a file as it happens, and `judge.ts` reads the file.

### Docker Compose

```bash
npm run cluster:up                  # build, start, and follow the narrated log
npm run cluster:kill -- node-2      # kill -9, through docker compose kill
npm run cluster:start -- node-2     # start it again
npm run cluster:judge               # the safety invariants, on the run so far
npm run cluster:down                # remove it all, the database included
```

It follows Troupe's festival night and Steadfast's cluster, so a reader who has seen one knows this one:

- **One image for every process,** built from this checkout, on Node 26.
- **`init: true` and `restart: on-failure`** for the nodes: a downed node exits 1 and comes back, and one you kill stays down until you start it.
- **Only the panel and Backstage are published,** on 127.0.0.1: the panel on 7080, and each member's Backstage on 7081 to 7084. Nodes prove a shared secret to each other on the compose network (Troupe's 0027).
- **The timetable is `network-hour`,** repeating, at real time, with Troupe's default membership and leases, as the site runs.
- **The narrator** tells what a signaller would want to know: routes set, trains handed from area to area, a node gone, what it held and where that came back. The rest is in `docker compose logs`.

### The panel on the real cluster

The panel is drawn from what the railway recorded, never by asking the control system ([0017](decisions/0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). On the real cluster all of that is still in reach of one process, the plant's: its own record, the areas' journals in Postgres, and the shard leases there. So:

- **A watched run** in `src/worker/` speaks the protocol the live run does, `ready`, `view` and `log` out and `command` in, for a railway it doesn't pace. It uses the live run's own `recordReader`, `buildView` and log lines, so the parts they share move out of `live-run.ts` rather than being written twice.
- **The plant's process serves it:** the built page, views as server-sent events, and commands as POSTs, on `node:http`, as Troupe's Backstage server does (its 0023), so there's no new dependency. A view goes out with each of the plant's ticks, ten a second, which is what the close-up needs to move smoothly ([0029](decisions/0029-the-scene-draws-the-plant-from-the-views.md)).
- **The page is `site/cluster/`,** the same `App` with a connection to a server in place of a worker. It's built only for the image. `npm run deploy` never carries it, since on the public site there'd be nothing behind it.
- **What it leaves out, it says.** `ready` says what the run can do, and the panel shows only that. There's no speed control, no pause, no timeline and no replay, since real processes can't be paused or wound back. Whether a node is up comes from membership, so a killed one shows as unreachable first and dead later, as the cluster itself learns it. The kill button gives the command to run instead, since a process that could kill containers would need Docker's socket. Setting routes, the dispatcher's switch and every fault of the railway's own work as on the site.
- **The dispatcher's refusals aren't in its log.** The live run hears them through the logger in its own process ([0014](decisions/0014-the-dispatcher-is-one-entity-with-a-fixed-id.md)). Here they're in the node's log, and the narrator tells them.
- **Backstage** is each process's own page, linked from the nodes list.

### Judging a real run

The invariants read a run's history: the plant's record as the world's notes, and the journals. A real run has both. `judge.ts` builds a history of those from the plant's record and Postgres, and runs `safetyInvariants` on it. It adds an append for each event, at the timestamp its node stored it with, since the invariants take an event's time from its append, and one without is timed 0: an area would be judged on what it believed at the end of the run. What it can't supply is the simulator's own entries, such as when a node paused, which `beyond.ts` reads to mark a violation `expected`. So a real run judged this way can be found wanting where a rehearsed one would be excused, never the reverse, and unless someone made a fault from the panel there's nothing to excuse.

Liveness, `liesNoticed` and Troupe's own invariants need the simulator's end of run and its faults, so they stay with the hunt.

### What a failover costs

`npm run cluster:numbers -- --kills 20` runs the processes on this machine, on Postgres in Docker, as Troupe's bench and Steadfast's numbers do, kills each node in turn with `kill -9`, starts it again, and waits for the shards to settle before the next. Since every process shares an epoch, the kill, the journals and the plant's record are on one timeline, and each number is read from what was recorded:

| Number | Read from |
| --- | --- |
| Kill to an area back: its first event from another node | The area's journal |
| Kill to its first signal cleared again, and how long each of its signals was at danger that had been at proceed | The plant's record of its lamps |
| Kill to the dispatcher, and each train's computer, back | The line the node it starts on writes. The dispatcher journals nothing as it starts |
| How long each cab braked on its own, hearing no computer | The plant's record of its cabs |
| Trains brought to a stand by the kill, and for how long | The plant's lines, against where each train stands in an hour with no kills, on virtual time |
| Authorities that lapsed, emergency stops, and incidents | The journals, and the plant's record |

What to expect: Troupe measured 10.4 to 11.0 s at the median and 11.7 s at worst over 60 kills, and Steadfast 11.5 s at worst, and an area needs a full report from its field besides, which comes within half a second of it subscribing. The target is every area back within 15 s. A movement authority lasts 60 s, so a kill shouldn't cost any train its authority. The table is the roadmap's lease parallel in numbers: 10 s of one lease, inside 60 s of the other.

### Mutation testing

Stryker, set up as Troupe's 0047 has it: `npm run mutate` through `scripts/mutate.ts`, targets with only their own tests, the TypeScript checker, a floor per target, and on demand rather than on every push.

**1. Do the tests notice?** Two targets:

| Target | What it mutates | Its tests |
| --- | --- | --- |
| `rules` | `src/interlocking/`'s pure rules: `authority`, `correspondence`, `emergency`, `fold`, `fringe`, `release`, `suspicion` and `trains`, about 4,300 lines | `test/interlocking/`: 260 tests, 5 s |
| `invariants` | What a run is judged by, in `src/rehearsal/`: `safety`, `lies`, `journal`, `liveness`, `beyond`, and `areas`, `notes` and `causes` (added by T7), which they read through, about 4,500 lines | The rehearsal tests that work on histories built by hand, about 3 s for the six main files |

That's nearly three times the code Troupe mutated, which made 2,321 mutants. So it expects some 6,000, and Troupe's rule, that every survivor is killed or listed with why, may not fit. Survivors are taken in this order:

- **Those that could be wrong-side are each killed, or shown to be equivalent.** In `rules`, that's a mutant that lets something happen the rule forbids: a section released, a route set, a suspicion cleared, a stop not sent. In `invariants`, it's one that passes a run it should fail, or marks more `expected`.
- **The rest are counted by class,** with an example of each in the record: a rule made stricter, a message's words, a log line, an equivalent.

**2. Would the hunt have noticed?** The unit tests know the rules. The invariants know only what must never happen on the railway. So a third target, `railway`, breaks a rule, runs rehearsed runs of the whole cluster, and asks only the invariants. The planted bugs did this by hand, for the rules their author thought of ([milestone 5](milestone-5.md), T7). This does it for a sample nobody chose:

- 300 mutants of `rules`, drawn from a seed, spread over its files by their size, from those that compile and that question 1's tests kill. A mutant no unit test notices is question 1's business.
- Each runs up to 20 seeds, 10 of `all` and 10 of `lies`, half of each in each mode, which the sound code passes, and stops at its first violation.
- Each ends as **caught**, with the invariant that caught it; **stopped**, when the run threw, hung or stalled, which anyone hunting would see but no invariant said; or **missed**. Every missed one is read, and put down as safe (the railway is only slower or more careful), unreached (the rule matters, but 20 seeds never brought it into play), or a gap in the invariants, which is a finding, and gets fixed.

The number that comes out isn't a score to push to 100. It says how far to trust 100,000 passing runs, and the write-up quotes it whichever way it falls.

A rehearsed run takes about 2.5 s and peaks at about 330 MB, so `railway` runs with few enough runners to fit the hunt's memory budget ([milestone 4](milestone-4.md), "A memory budget"), and T7 measures it on 20 mutants before drawing 300.

### The write-up

`/design/` on the demo site, one page to be read from top to bottom, for someone who has never seen a signal box and may never have heard of an actor. The how-it-works page explains the parts, and the hunt page lists the bugs. This tells why it's built as it is, and how anyone would know it works. Its spine:

1. **Two trains and one track.** What a signal box is for, and the one thing it must never do.
2. **What it can't see.** The plant and the control system, and why safety is judged on the first (0001, 0019).
3. **Permission that runs out.** The movement authority and the shard lease, side by side, as the same idea twice (0011, and Troupe's 0029). This is the centre of the piece.
4. **When in doubt, stop.** Failing safe, and what it costs (0009, 0010).
5. **Breaking it on purpose.** The hunt, told through three bugs, each with its run to play: one that let a train too far, one that stopped the railway for good, and one that took a lie to find.
6. **When the railway lies.** One lie caught, and the limits: what no interlocking can catch, and what real railways do about it (0022).
7. **Is the judge any good?** Planted bugs and mutation testing, with question 2's number.
8. **Out of the simulator.** Real processes, what sharing a process had hidden, and what a failover costs.
9. **What it isn't.** Not a real railway's rules, no certified anything, and what was left out.

- **It's built from the records,** and links each claim to the one it rests on. Every number in it is one a record holds, and a test reads both.
- **It shows rather than tells,** with the panel's own pictures and links that play a run, and diagrams only where the panel can't show it: the two leases on one timeline is the one it can't do without.
- **It's Kyle's voice.** The draft is written here, and Kyle edits it before it's deployed.

## Tasks

Do these in order. Each one ends with passing tests.

| Task | Status | Commit |
| --- | --- | --- |
| T1. What the hunt finds on Little Railway | Done | 5488dfb |
| T2. One clock, and what a node must be told | Done | e97545a |
| T3. The railway as processes | Done | 0eab38b |
| T4. Docker Compose, and killing a node | Done | 33a3eae |
| T5. The panel on the real cluster | Done | 390543c |
| T6. What a failover costs | Done | e1992fa |
| T7. Mutation testing | Done | 5afc723 |
| T8. The hunt's last round | Done | f0e09a1 |
| T9. The write-up and the site | In progress: live, and waiting for a reader new to it | |

### T1. What the hunt finds on Little Railway

Milestone 6's open question 11 traced ten failing seeds to four causes. Take them a cause at a time, recording each failing run before its fix, as milestones 4 and 5 did:

- **A train strikes something on the line** (`heavy` 18). First, whether b1's report should have cleared BT6 of suspicion, since if it shouldn't, that's a wrong-side bug and not a limit
- **A lie isn't noticed under a train the area has forgotten** (`heavy` 24, 32, 34, 57 and 75, `lies` 37)
- **The diamond's other half stays suspect** (`network` 35, `heavy` 30)
- **A train is refused by its own lock** (`lies` 1)
- 1,000 seeds of each mix in each mode on Little Railway once those are fixed, and what they find
- Little Railway's rows for every mix in CI's hunt. Update 0021 and 0026

**Done when:**

- [x] Each of the ten seeds is fixed, with its line in `test/rehearsal/found.ts`, or marked `expected` by a limit in `beyond.ts`, with a test that the limit is no wider than its reason.
- [x] The network's seeds 1 to 100 still pass on every mix in both modes, and every planted bug is still found or tolerated as before.
- [x] 1,000 seeds of each mix in each mode on Little Railway give no violation that isn't `expected`.
- [x] CI's hunt runs every mix on both railways, and passes.

**As built:**

- **The ten seeds held seven bugs and one stated limit, not four causes.** Shrinking and the rounds found three bugs more: a train beside the diamond, a train past its signal with a lie ending under its tail, and an emergency stop forgotten with the authority it was under. [0026](decisions/0026-the-hunt-for-wrong-side-failures.md) lists each with its seeds.
- **`heavy` 18 is a limit, not a wrong-side bug.** b1's report was right to clear BT6: b1 wasn't there, and nothing the area has could say a tree was. It took no second fault on the track circuit, as milestone 6 guessed. `unseenUnheard` missed it because it marked no obstruction the area had seen come.
- **The rounds widened the limits more than they found bugs.** Each widening is one the journal or the plant's record shows, with its near misses, in [0022](decisions/0022-any-one-lie-and-what-is-beyond.md).
- **A new journaled event, `trainSeenIn`,** says a train reported from a section the area took for empty, and the area's state gained `lapsedStops`, so its snapshot's version is 9.
- **The recorded runs** are in `docs/decisions/data/0026-little-railway/`. T9 put them on `/hunt/`. One is of the limit, `tree-cleared-by-report`.

### T2. One clock, and what a node must be told

Before any process is built, on the in-process network, where it's quick to try:

- Show what goes wrong first: a test that gives one node's system a clock that starts at its own zero, as a process's does, and records what the area makes of its trains' reports
- `cluster/clock.ts`: the real scheduler on the shared epoch, and the check against Postgres's clock
- Every reading that crosses from one member to another, listed in 0003 with what it's compared with, by reading each message in `src/field/`, `src/interlocking/protocol.ts`, `src/train/` and `src/dispatcher/protocol.ts`
- Clocks apart by 1 s, 2 s, 10 s and an hour, each way, on each node in turn, over the rush, with a node killed partway
- `incarnationView` moved to `src/sim/`, with Rehearsal using it from there
- Update 0003 and 0025

**Done when** tests cover:

- [x] With a node's clock on its own zero, the area misjudges its trains' reports, both ways: one test has a train run on toward an obstruction it should be stopped for, and one has an old report trusted as new.
- [x] Two processes started 5 s apart read clocks within 50 ms of each other.
- [x] With clocks up to 2 s apart, no safety invariant fails over the rush and the timetable finishes. With something falling on the line, one fails from between 500 and 750 ms apart, as 0025 records, and a train is still stopped at 500 ms.
- [x] A process whose clock is more than 250 ms from the database's exits, and says why. The database's clock is a stand-in here, and T3 repeats it on Postgres.
- [x] Every replay line in `test/rehearsal/found.ts` still gives the verdict it did.

**As built:**

- **2 s was wrong.** 0025 said the clocks may be `staleAfterMs` apart. That covers a train's clock ahead of its area's, and not the area's ahead of the train's, which is the wrong side: at 1 s apart a train struck something it's stopped for on one clock. The spec's own runs, the rush with a node killed, would have passed all the same, since nothing falls on the line in them. So the check is 250 ms, not 1 s (open question 2).
- **The plant's clock counts too, not only the nodes'.** A report is as old as the cab's reading in it, which is the plant's. So an area is out if its own node is, whichever node the train's computer is on.
- **`createNetwork` takes `clockOf`,** the clock each member's start reads, and `offsetScheduler` in `src/sim/` makes one. Nothing gives it but the tests and `npm run measure:clocks`.
- **Nothing in what a run executes has changed** but where `incarnationView` lives.

### T3. The railway as processes

- `cluster/`: `env.ts`, `database.ts` with the run's row, `node.ts` and `plant.ts`, without the panel's server yet
- The plant's member joining again on the same railway once it's downed
- `judge.ts`
- `docker-compose.test.yml`, on port 5442, beside Troupe's 5440 and Steadfast's 5441
- `test/multiprocess/`, and `npm run test:cluster`, with a CI job that has Postgres
- The fence for `cluster/`
- Decision record 0031, Proposed. Update 0001 and 0015

**Done when** tests cover, on real processes and Postgres:

- [x] Three nodes and the plant form a cluster, the timetable starts, and a train runs from one area into the next on its own.
- [x] A node killed with `kill -9` has its areas, trains and dispatcher back on the others within 15 s, and one started again takes shards back.
- [x] A node stopped with SIGTERM hands over what it holds, and no signal its areas held at proceed is at danger for more than 5 s.
- [x] With all three nodes killed, every train comes to a stand inside its authority. Started again, they carry on with the same railway, and every train the kill stopped moves.
- [x] The plant refuses to start on a database that has a run in it, and says what to do.
- [x] A process whose clock is more than 250 ms from Postgres's exits, and says why (T2 tested it on a stand-in).
- [x] `judge.ts` passes each of these runs, and fails one whose record has been edited to put two trains in one section.

**As built:**

- **Nothing in `src/` changed,** so no rehearsed run did either.
- **"Every train moves" became every train the kill stopped.** u4 isn't due to move until 10 minutes into `network-hour`, and waiting for it would add that to every run in CI (decided 2026-12-23).
- **The judge reads the record from a file,** not from the plant, which has no server until T5. T4 runs the judge in the plant's container.
- **The judge's history has a third kind of entry,** each event's append. Without it every event is timed 0, and a real violation could be excused by what an area believed later.
- **The run's row says how long a cab holds** too. A node's trains' computers need it, and only the plant knows it.
- **The plant logs each train moving off and coming to a stand,** since its record has what a train passed and not how fast it went.
- **A node may log one or two failed starts of the dispatcher before the timetable starts.** They're harmless ([0031](decisions/0031-the-railway-runs-as-processes.md)). T4's narrator should leave them out.
- **What a sleep does isn't checked yet** (open question 8). It needs the laptop asleep for two minutes, so it follows in a commit of its own.

### T4. Docker Compose, and killing a node

- `cluster/Dockerfile`, `docker-compose.cluster.yml` and the `cluster:*` scripts
- `narrate.ts`
- `scripts/cluster-smoke.ts`: up, a train running, node-2 killed, its areas back, a train past a signal one of them cleared since, node-2 started, shards back on it, judged, down
- The smoke test in CI, in a job of its own

**Done when:**

- [x] From a clean clone with Docker and Node, `npm install` and `npm run cluster:up` have trains running, and the narrated log says so.
- [x] `npm run cluster:smoke` passes, locally and in CI, and fails if an area doesn't come back.
- [x] Nothing is published except on 127.0.0.1.
- [x] The narrated log of a kill, from the kill to the first train on a new route, reads as a story to someone who hasn't read the code. It's in the README.

**As built:**

- **The port decides who holds what.** Troupe places a shard by a hash of the nodes' addresses. On 2552, the default, node-3 has all three areas, and killing node-2 shows nothing. On 2563 each node has one: node-1 the junction, node-2 the single line and the dispatcher, node-3 the terminus. It's never published, so a reader needn't know it. The smoke test fails if node-2 holds no area.
- **The processes say more than T3's did,** so the narrator needs only their logs: each event a node journals, once it's stored, each change in what the dispatcher is refused, and from the plant, each signal passed, each lamp, each cab that brakes on its own and any incident. Nothing in `src/` changed.
- **`cluster:kill` takes a node's name and nothing else.** `docker compose kill` with no name kills the plant and Postgres too, which ends the run.
- **The judge runs in a container of its own,** with the plant's settings and the volume its record is on, not in the plant's. So a run whose plant has died can still be judged.
- **The Compose file says how long a stop may take,** 30 s. Docker's default is 10 s, but one machine's was found to be 1 s, which cut off a graceful leave. It takes well under a second for one node.
- **It stays on `network-hour`** (open question 1).
- **Backstage is served from T4,** since the Compose file publishes it. T5 links it from the panel.

### T5. The panel on the real cluster

- `src/worker/`: the watched run, with what it shares with the live run moved out of `live-run.ts`
- `cluster/server.ts`, and the page's connection to it in place of the worker
- `site/cluster/`, and the panel showing only what `ready` says the run can do
- Decision record 0032, Proposed. Update 0017

**Done when** tests cover:

- [x] A watched run and a live run of the same railway give the same views, on an in-process network, but for the rate and the speed.
- [x] In Chromium, against real processes: the panel draws the railway and its trains move, a route set by hand is set, a cut radio stops a train, and the close-up draws the same train where the panel does.
- [x] With a node killed, the panel shows its areas' signals drop to danger, the node unreachable and then dead, and its areas come back on another.
- [x] The page picks up where it was after the connection drops and comes back.
- [x] `npm run site:build` builds no `/cluster/` page, and the bundle tests for the site pass unchanged.
- [x] Over half an hour of the timetable, the plant's process keeps its ticks, no more than 1 in 1,000 over 200 ms late, with two pages open.

**As built:**

- **The half hour is `npm run measure:ticks`,** run by hand, with its result in `docs/decisions/data/`. CI holds the plant to the same limit over the minute or two of `npm run test:e2e:cluster`, which has a Playwright config and a job of its own.
- **A killed node's areas are often on another node before it's dead.** Their leases run out before the cluster gives the node up, so the panel goes from "node-2, unreachable" to the new node, sometimes with no interlocking for up to a second between them (T6 saw it). The log says the area moved.
- **The leases are read at most twice a second,** and the journals on each tick. The spec had a view a tick, and a read of the leases takes dozens of queries.
- **The plant says each minute how its ticks went,** in a `ticks` line. The narrator leaves it out.
- **A command could name `constructor` as a train.** The live run looked a train up in a plain object, so a made-up name that every object has got through to the plant. Found by the watched run's tests, and fixed for both.

### T6. What a failover costs

- `scripts/cluster-numbers.ts`, and `npm run cluster:numbers`
- Decision record 0033, with the raw data in `docs/decisions/data/`

**Done when:**

- [x] 20 kills on an Apple M5 Pro, each node in turn, with every number in the table above at the median and the worst, are in 0033 with the machine, the versions and the command.
- [x] Every area was back within 15 s of every kill, or 0033 says why not and what would change it.
- [x] No train's authority lapsed because of a kill, there was no incident, and `judge.ts` passes the whole run.
- [x] The how-it-works page's "about 10 seconds" is what was measured, or is corrected.

**As built:**

- **An area was back in 8.8 s at the median and 10.5 s at worst.** The page now says about 9 seconds, and a test holds it to the data.
- **Kills cost two trains a stand,** of 0.4 and 2.8 s, both just moving off. Most of what a kill costs is a cab braking for about 8 s until another computer drives it, so the table gained a row for that, and one for emergency stops, of which there were none.
- **Two rows couldn't be read where the table said.** The dispatcher journals nothing as it starts, and the plant's record of a cab says only when it fell to safe. Both are timed from the line the new node writes.
- **A stand counts against a kill only where the timetable never has that train stand** (decided 2026-12-24). Counting every train that stood after a kill would mostly have counted trains at their platforms.
- **The ports are fixed,** so each node has an area, as in Docker. It isn't in CI: `test:cluster` holds a kill to 15 s there.
- **Few signals were at proceed when a node died:** nine over 20 kills. 0033 says how many each number rests on.

### T7. Mutation testing

- `scripts/mutate.ts`, `vitest.mutate.config.ts`, `npm run mutate`, and a workflow run on demand
- `rules` and `invariants`: a first run recorded before any test is added, then the survivors worked through, wrong-side first
- `scripts/mutate-railway.ts`, `npm run mutate:railway`, and the `railway` target on its sample. The plan had it as a third Stryker target, with its runs in `test/mutation/`. But Stryker can't be told to try exactly the mutants a seed drew, and it says only that one was killed, not which invariant did it
- Decision record 0034

**Done when:**

- [x] Both targets' first and last scores are in 0034 by file, with a floor for each that `npm run mutate` fails below.
- [x] No survivor that could be wrong-side is left that isn't shown to be equivalent. The rest are counted by class.
- [x] The 300 sampled mutants are each down as caught, safe, unreached or a gap, with the count for each invariant that caught one. Every gap is closed, with a test.
- [x] Every bug mutation testing found in the rules or the invariants is fixed, and 0034 says what each was.
- [x] AGENTS.md says when to run it.

**As built:**

- **The tests notice more than they did:** `rules` went from 79.28 to 95.15 and `invariants` from 70.45 to 88.33, with floors of 95 and 88. 485 mutants are left, read and counted by class in 0034, and none is known to be wrong-side.
- **The invariants alone caught 89 of 300 broken rules,** or 40 in 100 of those that changed anything in 20 runs. 8 more stopped the run, 41 are safe, and 162 weren't brought to do harm. 84 of the 89 were caught because the railway stopped, not because trains met.
- **No bug in the interlocking's rules, and three in the judge,** all in what it marks `expected`. A doubt excused a railway standing still whatever began it, or if any fault was near. And two trains meeting could be excused as one train braking late. A doubt must now have a cause on the record, by the new `src/rehearsal/causes.ts`.
- **Every missed mutant's verdict is in a data file,** beside the outcomes, so anyone can disagree with one.
- **`railway` doesn't run on GitHub.** It takes 35 minutes on 12 workers here, and it's for when a judge changes. The Mutation workflow runs the other two.

### T8. The hunt's last round

On the code T1 to T7 leave:

- 5,000 seeds of each mix in each mode on the network, as milestone 5's last round ran, and 1,000 of each on Little Railway
- The numbers, on `/hunt/`, in the README and in 0021 and 0026

If a seed fails, it's fixed and the round starts again. The network's 60,000 runs took 7.8 hours in milestone 5, in the capped pool, so this is a night's run, alone on the machine.

**Done when:**

- [x] Both rounds finish at one commit with no violation that isn't `expected`.
- [ ] Nothing in `src/` that a run executes has changed since that commit when the milestone is done.

**As built:**

- **The round passed on its fourth try,** at 78cf50a: 72,180 runs, none failed. The first three failed 18 runs, 2 and 1. They held six bugs and four mistakes in the judge, all in [0026](decisions/0026-the-hunt-for-wrong-side-failures.md). None was two trains meeting.
- **Milestone 5's last round had met at least two of the six,** and marked them `expected`. T7's stricter judge is what showed them.
- **The second box is for the end of T9.** It's checked with `git diff` from 78cf50a, over the files in `src/` a run executes, the layouts, the timetables and the lockfile. If one of them has changed, the round runs again.
- **The six bugs' runs** are in `docs/decisions/data/0026-last-round-runs/`, and T9 put them on `/hunt/` with T1's. The page has the round's numbers, in place of milestones 4's and 5's.

### T9. The write-up and the site

- `site/design/`, linked from the panel, the how-it-works page and the README
- The README: the real cluster, the failover table, mutation testing, and its status, which still says milestones 1 to 5 are done
- The how-it-works page's "When a node dies", with the measured numbers and how to run it for real
- Deploy, and the live e2e suite
- Records 0031 to 0034 move to Accepted with their evidence

**Done when:**

- [x] The write-up is on `signalbox.kylewillett.com/design/`, reads well on a phone, and Kyle has edited it.
- [x] Every number in it matches the record it's from, by a test, and every run it links to plays.
- [ ] Someone who doesn't know the project has read it and can say what the authority and the lease have in common.
- [x] `npm run test:e2e:live` passes against the deployed site.
- [x] The README's commands work as written, the `cluster:*` ones among them, from a clean clone.

**As built, so far (2026-12-28).** The write-up is live, and the README and the records link to it. Kyle chose to publish it as drafted, with no edits. What's left is a reader new to the project.

- **The failover was measured again,** on the code the last round passed, since T8's fixes changed it: an area back in 9.1 s at the median and 11.2 at worst ([0033](decisions/0033-what-a-failover-costs-the-railway.md)). The write-up, the how-it-works page and the README give these numbers.
- **Every number in the write-up is tagged with where it's from,** and `test/site/design.test.ts` compares each with the data, the record's words or the code's own default. A digit with no tag fails, so an edit can't add one unchecked.
- **The hunt page has the milestone's 16 bugs and its new limit,** each with its run. Those on Little Railway play on its own page.
- **The panel links to the three pages there are to read,** on the site only. The real cluster's page has none of them to serve.
- **The live suite passed on its second run,** 161 tests, with 9 skipped that read the local build. The first run failed one, and the site wasn't at fault: Little Railway's replay test was the only one in the `scene` project to draw at full quality in software, which starved its page, so the railway hadn't started within 5 s. It draws at low quality now, as the others do.
- **The README's commands ran from a clean clone,** the `cluster:*` ones among them, `cluster:numbers` with 3 kills. CI ran lint, the tests, the build and the browser and cluster suites from a clean checkout of its own. Three weren't tried from the clone: `measure:ticks`, which takes half an hour and last ran in T5, `mutate` on the invariants, which ran in T7, and `deploy`, which ran from the working checkout.

## Definition of done

- [ ] T1 to T9 are complete.
- [ ] `npm run lint`, `typecheck`, `test`, `coverage`, `build`, `test:e2e`, `test:cluster` and `cluster:smoke` all pass, locally and in CI, with the short hunt on both railways.
- [ ] Line coverage is at least 90% for `src/`.
- [ ] `src/` builds with no Node or DOM types, imports no Node built-ins and no `pg`, and reads no time or chance except through what it's handed.
- [ ] The hunt's last round passed on the code as it stands.
- [ ] Both mutation targets are at or above their floors.
- [ ] Records 0031 to 0034 are written and Accepted.
- [ ] AGENTS.md's milestone table and the roadmap say the project is done, and what was left out.

## Decision records

| Record | Proved by |
| --- | --- |
| 0031. The railway runs as processes set up by the code the hunt rehearses, on one clock epoch, with the run's facts in the database and a plant that outlives its place in the cluster | T2 and T3 |
| 0032. The panel is drawn from the real cluster by the plant's process, over the worker's own protocol, and shows only what a real run can do | T5 |
| 0033. What a failover costs the railway, measured on real processes | T6 |
| 0034. Mutation testing asks whether the tests notice a broken rule, and whether the invariants would have without them | T7 |

Updates: 0001 (the plant in a process of its own), 0003 (every reading that crosses members, and the shared epoch), 0015 (the plant's member as a process, and joining again on the same railway), 0017 (views from a real cluster), 0019 (what a standstill's excuse must have begun with), 0021 and 0026 (Little Railway, and the last round), 0025 (how far apart the clocks may be).

## Open questions

1. **Real time is slow to watch.** At 1× a train takes minutes to cross an area, where the site runs at 4×. The first trains of `network-hour` start at once, so there's something moving within seconds, but a reader who kills a node may wait a while to see its area set a route. If T4 finds the demo dull, start it on `network-rush`, which has five trains on the railway within the first minute. Faster time isn't the answer, since the leases run on Postgres's clock. **Decided (2026-12-23):** it stays on `network-hour`. A train runs from the first seconds, and one passes a signal that was cleared again after the kill within about 20 s of it, if node-2 is killed in the first minute. `network-rush` runs once, so it would leave a reader with an empty railway after 20 minutes.
2. **Clocks on more than one machine.** On one Docker host every process reads the same clock. Across machines kept by NTP they'd differ by milliseconds. T2 found it takes between 500 and 750 ms to go wrong, not the 2 s 0025 allowed, and that it fails to the wrong side. The other way to judge a report is by a round trip the area timed itself, which is a change to the radio's protocol, and would mean another full hunt. **Decided (2026-12-23):** the protocol stays, and a process that finds itself 250 ms out exits, which keeps any two within 500 ms (0025).
3. **A signaller's workload.** Milestone 5's last round left a suspicion only a signaller could clear in about one in five seeds of `heavy` and `lies`, a train standing for good in some of them, and points out of correspondence for good in a quarter. Each is safe, and marked `expected`. A signaller in the hunt would clear them, and rehearse the panel's commands beside the dispatcher's. It needs moves on sight, which nothing in Signal Box has (milestone 3's open question 4), and liveness judged with a person who can hold trains on purpose (milestone 4's open question 3). That's a milestone, not a task. **Decided (2026-12-22):** left out, and the write-up's "What it isn't" says so.
4. **Whether the real cluster finds a bug the hunt couldn't.** The clocks are one, which 0025 foresaw. If T2 to T6 find others, each is worth more to the write-up than the failover table, and worth asking whether Rehearsal could have drawn it: clocks that start apart would be a fair ask of Troupe.
5. **The interlocking's actor, unmutated.** `interlocking.ts`, 1,180 lines, decides when the rules run: on a report, a restart, a timer. It's left out because its mutants need the slower tests and many would only change timing. If the `railway` target runs faster than expected, a sample of it is the first thing to add.
6. **How long `invariants` takes to work through.** `beyond.ts` alone is 1,548 lines of narrow rules, and each condition is a mutant that may survive. If the first run leaves more than about 300 wrong-side survivors, take `safety.ts`, `journal.ts` and `areas.ts` first, since the claim that no two trains meet rests on those, and set the floor for the rest where they stand.
7. **Postgres and a long run.** The journals only grow, as on the site (milestone 3's open question 5), and here there's no fresh run after 100 hours. At about 1,640 events an hour that's nothing to Postgres, and `cluster:down` clears it. Not planned.
8. **A laptop that sleeps.** A process's clock doesn't follow the wall clock once it has started, and may not count time asleep. Postgres's does follow it. So waking a laptop with the cluster running may put every process seconds or hours from Postgres, and each would exit at its next check: the nodes come back on fresh clocks, but the plant's exit ends the run. That's safe, but it would surprise a reader. The plant says plainly that the run is over, and why, if its clock is out (T3). What a sleep does on macOS and in Docker is still to be tested.
