# 0033. A node killed costs the railway its signals for about 8 s and its trains some speed, and no train its authority

- **Status:** Accepted
- **Date:** 2026-12-24
- **Milestone:** 7

## Context

Signal Box rests on two leases. An area runs on a node for as long as the node holds its shard's lease, 10 s. A train runs for as long as it holds its movement authority, 60 s ([0011](0011-movement-authority-is-a-lease.md)). If the first is short enough inside the second, a node can die without any train losing its permission to move. The hunt tests that on virtual time, and [0031](0031-the-railway-runs-as-processes.md) saw it hold over a few kills of real processes. This measures it.

## Decision

**The timings stay as they are:** Troupe's defaults for leases and membership, a 60 s authority, and 2 s before a signal or a cab that hears nothing falls to safe. Every area is back well within the 15 s this milestone set, and nothing measured is worth a shorter lease, which would drop a node's areas after a shorter stall (Troupe's 0031).

`npm run cluster:numbers` measures it, by hand rather than in CI, where `npm run test:cluster` holds a kill to the same 15 s. How it measures:

- **One railway through every kill:** the plant and three nodes as processes, on `network-hour` at real time, with the panel served. Each node in turn is killed with `kill -9`, started again 20 s later, and the shards left to settle before the next.
- **Fixed ports,** since Troupe places shards by the nodes' addresses. On these, each node has one area: node-1 the junction, node-2 the single line and the dispatcher, node-3 the terminus, as in Docker. On ports drawn at random, a kill may land on a node with no area.
- **A drawn wait of up to 3 s before each kill,** so it lands anywhere between two renewals of the node's leases. That's what decides how long a failover takes.
- **Each number is read from what was recorded,** on the one clock every process shares: the plant's record, the areas' journals, and the processes' lines. `scripts/failover-cost.ts` works them out, and `test/scripts/failover-cost.test.ts` tests it.
- **A stand is put down to the kill only where the timetable never has that train stand,** by an hour of it run through on virtual time with no node killed. A train that stood in one of its usual sections with its cab braking on its own is counted apart, as early.
- **It fails** if an area takes longer than 15 s, an authority lapses, there's an incident, or the judge fails the run.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Count every train that stands after a kill | Trains call, cross and turn round all through the hour. On virtual time, 4 to 6 trains stood within 20 s of one of 20 kills, nearly all where they would have anyway |
| Several railways at once, to finish sooner | Each would see only the timetable's first few minutes, and they'd share the machine they're measured on |
| Wait for a busy moment before each kill | A train is moving for most of every hour as it is, and choosing the moment would choose the result |
| A shorter lease, for a shorter failover | Troupe's 0031 weighed it: about 4 s sooner, for half the stall a node can survive. Here the 10 s already cost no train its authority |

## Evidence

Accepted. The milestone's last round (T8) passed on this code, and the kills were measured again on it, since T8's fixes changed the interlocking. This is that run. T6's, before them, is under it.

**Setup:** Apple M5 Pro (18 cores, 24 GiB), macOS (Darwin 25.4.0), Node 26.12.1, Troupe 1.9.0, Postgres 18.7 in Docker, at commit `f0e09a1` with no uncommitted changes. The command is `npm run cluster:numbers -- --kills 20`, on 2026-12-26. It ran for 10.5 minutes.

**Raw data:** [`data/0033-failover-2026-12-26.json`](data/0033-failover-2026-12-26.json), with every kill.

**Results,** over 20 kills: seven each of node-1 and node-2, and six of node-3. Times are in seconds.

| What | How many | Median | Worst |
| --- | --- | --- | --- |
| Kill to an area answering from another node | 20 | 9.1 | 11.2 |
| Kill to the dispatcher running on another node | 7 | 9.2 | 10.0 |
| Kill to a train's computer running on another node | 19 | 9.4 | 10.0 |
| Kill to the first signal clearing again | 5 kills | 9.8 | 11.2 |
| A signal at danger that had been at proceed | 7 signals | 8.0 | 9.3 |
| A cab braking on its own, hearing no computer | 19 | 8.1 | 9.9 |
| A train brought to a stand by the kill | 1 | 4.6 | 4.6 |

- **No authority lapsed, no train was sent an emergency stop, and there was no incident.** The judge passed the whole run, on 441 entries of the plant's record and 445 events.
- **The one train that stood** was 2W00, leaving its platform at the terminus, 6.3 s after node-3 was killed: it had only just moved off, so it was slow enough to stop. Three more stopped early in a section they stand in anyway. The other cabs were on trains already standing, or on trains that slowed and ran on.
- **Nine signals were at proceed in a killed node's areas,** over the 20 kills. Seven dropped and cleared again. The other two were passed by a train first, which puts them to danger anyway.
- **The plant kept its ticks:** none of 5,921 came over 200 ms late.
- **T6's run,** 20 kills on 2026-12-24 at `390543c`, before T8's fixes, came to much the same: an area back in 8.8 s at the median and 10.5 at worst, a signal at danger for 7.4 and 8.4, and a cab braking for 8.3 and 9.6. It stopped two trains, for 0.4 and 2.8 s ([`data/0033-failover-2026-12-24.json`](data/0033-failover-2026-12-24.json)).

An area is back when its lease has run out and its journal is read. The lease has 7 to 10 s left at the kill, and the areas took 7.5 to 11.2 s.

## Consequences

- **The two leases, in numbers:** 11.2 s at worst to replace the node, inside the 60 s a train may run on what it holds. The rest is room for a second failure.
- **What a kill costs is time.** A cab brakes 2 s after its computer goes, and runs on when another takes over. A train at line speed loses speed. One just moving off may stop.
- **The signal numbers rest on few signals.** A signal is at proceed only while a route is set for a train that hasn't reached it, so most kills found none. The areas' times rest on all 20.
- **How late trains ran isn't measured.** The numbers say how long brakes were on, not what that did to the timetable.
- **It's one machine,** where a network never drops a message. On a real network a failover could take longer, and the rule that keeps it safe is the same: nobody has a lease until the last holder's has run out.
- The how-it-works page, the write-up and the README give these numbers, and `test/site/` and `test/readme.test.ts` hold them to the newest data file.
