# 0031. The railway runs as processes set up by the code the hunt rehearses, with the run's facts in the database and a plant that outlives its place in the cluster

- **Status:** Accepted
- **Date:** 2026-12-23
- **Milestone:** 7

## Context

Every run so far has been in one process, on virtual time: the hunt's, the site's and the tests'. That's where the claim that no two trains ever meet has been judged. Taking the railway out of the simulator is only worth something if it's the same railway. But a node in a process of its own has no world to read the timetable's start from, the plant can't be restarted as a node can, since the trains would go with it, and a real run has no simulator to write its history.

## Decision

`cluster/` runs the railway as Node processes, on Troupe's TCP transport and Postgres: the plant, and as many nodes as `SEEDS` names. It reaches `src/` only as `signal-box` and `signal-box/rehearsal`, and a fence enforces it.

- **There's no second wiring.** `node.ts` calls `nodeSetup` and `plant.ts` calls `plantMemberSetup`, as `createNetwork` and Rehearsal's `setup` do ([0018](0018-the-plant-runs-in-rehearsals-world.md)), on the same defaults.
- **One clock epoch,** checked against Postgres's before a process joins and every minute after ([0003](0003-every-source-of-time-and-chance-is-injected.md)).
- **The run's facts are a row in the database,** beside the journal: an id, the seed, the commit, the timetable, how long a cab holds, and the timetable's time 0. The plant's process writes it once. A node hosts nothing until it's there. Time 0 is written once every member is up, 2 s before it comes, so every node has read it by the time the dispatcher is woken for it.
- **The railway outlives its member, and not its process.** A plant's member that's downed ends, and joins again as a new one on the same railway, through a view of its own. A plant whose process dies has ended the run, and one started on a database with a run in it is refused, by the row's key, and says to run `cluster:down`.
- **A node that's downed exits 1,** to be started again as a new incarnation. SIGTERM hands over what it holds first.
- **The plant writes its record to a file as it happens,** a tick at a time, before anything acts on it. `judge.ts` reads the file and the journals into a history, and runs the hunt's own safety invariants on it. Each event is timed by the timestamp its node stored it with, as an append in the history, since the invariants ask what an area believed when.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Time 0 as an event in the dispatcher's journal, or a field on `wake` | It would change what every rehearsed run does, and so every replay line in `test/rehearsal/found.ts` |
| A node computes how long a cab holds from the defaults | It's a fact about the plant, which a node never holds. Two copies of the sum could differ, and a computer that waits too long for its cab drives a train nobody hears |
| The plant's process exits when it's downed, as a node does | The trains go with it. Killing the three nodes would end the run, which is just when a reader wants to see it survive |
| A node as the first seed, so the plant never forms a cluster on its own | With two members lost of four, the side with the first seed carries on. A node that's killed can't be the one that decides. The plant is the one process nobody kills |
| The plant serves its record to the judge | It needs a server, which T5 adds for the panel. A file outlives the plant, so a run that ended badly can still be judged |
| A history of the notes and the journal alone, as this milestone's spec first had it | Every event would be timed 0, so a limit in `beyond.ts` would be judged on what the area believed at the end of the run, not at the time. A real violation could be excused by it |

## Evidence

Accepted. T5 put the panel on it ([0032](0032-the-panel-on-the-real-cluster.md)), CI runs it as processes and in Docker on every push, and 20 kills on the code the hunt's last round passed cost no train its authority ([0033](0033-what-a-failover-costs-the-railway.md)). One thing isn't known: what a laptop that sleeps does to a run, on macOS and in Docker (the spec's open question 8).

On an Apple M5 Pro with Node 26.12.1 and Postgres 18 in Docker, `npm run test:cluster` (2026-12-23), on `network-hour` with Troupe's default membership and leases. These are a few runs. The measurement is [0033](0033-what-a-failover-costs-the-railway.md)'s:

| What was done | What happened | Seen |
| --- | --- | --- |
| Started the plant and three nodes | u1 ran from the junction into the single line, 65 s after time 0 | 4 runs, the same as on virtual time |
| `kill -9` on a node | Each area journaled that it was back, and each train's computer and the dispatcher started on another node, 7.9 to 10.9 s after the kill. The limit is 15 s | 6 kills |
| SIGTERM to a node | It left in about 30 ms, with all it held started elsewhere by then. Its signals at proceed went to danger and back within one of the plant's ticks. The limit is 5 s | 5 stops, one of them with three signals at proceed |
| `kill -9` on all three nodes | Both running trains stood 30 to 31 s after, with no incident. The plant's member was downed, and in the cluster again as a new one, 20 to 21 s after. Both trains ran on 6 s after the nodes were started again | 4 runs |

- **A second plant is refused,** and leaves the run and its record as they were. A process 400 ms from Postgres's clock, either way, exits 1 and says so, and a plant that does leaves no run behind: `test/multiprocess/refused.test.ts`.
- **The judge passes both long runs,** and fails one whose record was edited to put a second train into a section.

**In Docker** (T4, 2026-12-23), on the same machine with Docker 29.4.1, by `npm run cluster:up` and `npm run cluster:smoke`:

- `kill -9` on node-2, which held the single line's area, the dispatcher and a train's computer: all of it was back on the other two 7.5 to 9.2 s after, over 4 kills. The signals the area held at proceed dropped to danger about 2 s after the kill, and cleared again as it came back. The train running towards them never stopped.
- The judge, in a container of its own, passed each run it was asked to.
- With the other two nodes killed as well, `cluster:smoke` fails, naming what never came back.

## Consequences

- **A run is only as good as its plant's process.** Its clock doesn't follow the wall clock, so a machine that sleeps may end the run at the plant's next check. It says so as it exits (the spec's open question 8).
- **A plant cut off from nodes that are still up** would down itself and, as the first seed, form a cluster of its own if it still couldn't reach them within 5 s. The nodes would carry on in theirs, hearing nothing from the plant, so its lamps fall to danger and its trains stand: safe, and stuck until the nodes are started again. On one machine's network that hasn't been seen, and no test makes it happen.
- **Before the timetable starts, a node may log that it couldn't start the dispatcher.** The plant's member wakes it every 5 s from its first tick, and before time 0 there's nothing for it to run. The wake is dropped, and the next one starts it.
- **The judge can find a real run wanting where it would excuse a rehearsed one,** since nothing tells it a node was paused or cut off. It never excuses more.
- **Who holds what depends on the nodes' addresses,** which Troupe hashes to place each shard. In Docker they're chosen so each node has an area (`docker-compose.cluster.yml`). A change of name or port moves them.
- `pg` is a dev dependency. `src/` and the site never import it.
