# 0032. The panel is drawn from the real cluster by the plant's process, over the worker's own protocol, and shows only what a real run can do

- **Status:** Accepted
- **Date:** 2026-12-24
- **Milestone:** 7

## Context

The railway runs as processes ([0031](0031-the-railway-runs-as-processes.md)), and says what happens in its logs. The point of the project is safety you can watch, and the panel and the close-up already draw the railway from what it recorded, asking the control system nothing ([0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md)). On the site, a worker runs the railway and draws it. A real cluster has no one process that runs it all, can't be paused or wound back, and isn't the page's to kill.

## Decision

- **The plant's process draws the panel.** Everything a view is built from is in its reach: its own record, the areas' and the dispatcher's journals in Postgres, and the leases there. `createWatchedRun` in `src/worker/` builds views with the live run's own `recordReader`, `buildView`, log lines and commands, for a railway it doesn't pace. What the two share is in `teller.ts`, `works.ts` and `lines.ts`, so there's one of each.
- **It speaks the worker's protocol:** `ready`, `view` and `log` out, `command` in. So the page is the site's own `App`, given a connection to a server in place of one to a worker.
- **`ready.can` says what the run can do,** and the page offers nothing else. A watched run has no speeds, no timeline, no replay and no Backstage in the page. In their place, the nodes list has the command that kills or starts each process, and a link to the Backstage it serves itself. A command the run can't carry out is logged as ignored, never dropped in silence.
- **A node is what the cluster says it is.** A killed one is unreachable, then dead, as membership learns it. Its areas keep its name, marked unreachable, until the cluster gives it up or another node takes their leases.
- **A view goes out with each of the plant's ticks,** ten a second, with the journals as last read. The close-up interpolates between views by when they arrive ([0029](0029-the-scene-draws-the-plant-from-the-views.md)), so one that waited for Postgres would make its trains stutter.
- **The panel reads on connections of its own,** four at most, so it never keeps the member's lease renewals waiting. It reads the journals on each tick, one read at a time, and the leases, which take dozens of queries, at most twice a second.
- **Server-sent events out, JSON posts in,** on `node:http`, as Troupe's Backstage server does (its 0023). A page that connects is sent `ready`, the log so far and the latest view. Each event that adds to the log carries the run's id and how many lines there have been, and the browser sends the last one it had when it reconnects, so a page that was cut off gets only the lines it missed and keeps what it had. One that comes back to another run starts over. Views are whole, so a page that's behind skips them, and one with over 1 MB unread is dropped, to connect again when it can.
- **Nothing but this machine's own browser, on this page, can work the railway.** The server refuses any `Host` header that isn't a name for its address, which stops DNS rebinding. It sends no CORS headers, and takes only `application/json`, which another site's page can't send without asking first. Compose publishes it on 127.0.0.1.
- **The page is built apart from the site,** by `npm run cluster:page` from `site/cluster/`, for the image and the tests. The site's build never carries it, and it loads no analytics.

## Alternatives considered

| Option | Why not |
| --- | --- |
| A member of its own for the panel | One more process and one more vote in membership, and it would have to be sent the plant's record, which the plant's process has |
| A WebSocket | It needs a dependency, or a protocol written here, and reconnecting written by hand. Commands are rare and small, and `EventSource` reconnects by itself and says where it was |
| A second panel, for a cluster | It would drift from the site's, and what the site shows is worth trusting on a real run because it's the same code |
| Keep a history, so the timeline works | The history is an hour of checkpoints in the plant's process, to wind back a view of a railway that runs on regardless. The judge reads the whole record after the fact |
| Let the page kill nodes | The process that serves it would need Docker's socket, which is the whole machine |
| Read the leases on every tick | Dozens of queries, ten times a second, to show what changes when a node goes |

## Evidence

Accepted. The panel was watched through T6's kills, and CI drives it in Chromium on real processes on every push.

On an Apple M5 Pro with Node 26.12.1, Postgres 18 in Docker and Playwright's Chromium (2026-12-24):

- **One railway, one set of views.** `test/worker/watched-run.test.ts` runs the same railway watched and live, in one process on virtual time, and compares 1,500 ticks of views. They're equal, but for the rate and the speed.
- **In Chromium, on real processes** (`npm run test:e2e:cluster`), on `network-hour`: the panel draws the railway and 1T01 runs. With the dispatcher off, a route set by hand clears T_S4 and 2W00 takes it. 1T01 stops with its radio cut, and runs on once it's restored. The close-up has 1T01 on the junction's board while the panel has it in the junction.
- **A node killed with `kill -9`:** the signal its area held at proceed drops to danger, the node shows unreachable, then dead, and its area is on another node. The other node can take the area before the cluster gives the dead one up, since the lease runs out first. The log then says the area moved, rather than that it went down and failed over.
- **Through T6's kills** ([0033](0033-what-a-failover-costs-the-railway.md)), a page left open showed each of the first 16: the node unreachable about 6 s after, its area on another node, the node dead at about 15 s, and alive again once started. In 9 of them the area had no interlocking for a moment, up to a second, between its lease running out and another node taking it. After that the browser had put the page in the background, which slows its timers, so the last four weren't followed as closely.
- **A page that's cut off** for a moment and reconnects has the same log, line for line, as one that never was.
- **In Docker,** `npm run cluster:smoke` reads the panel's page, and its stream until it's sent the train.
- **The plant keeps its ticks.** Over 30 minutes of `network-hour` with two pages open, `npm run measure:ticks` counted 17,756 ticks. None came over 200 ms late, where 1 in 1,000 may, and the worst was 16 ms late. The project's test suite and a run of the cluster in Docker shared the machine for part of it, which could only have made it worse. Each minute is in [`data/0032-ticks-2026-12-24.json`](data/0032-ticks-2026-12-24.json).

`test/cluster/server.test.ts` covers the server: hosts refused, commands that are too long, not JSON or not commands, paths outside the page's folder, pages that fall behind and pages that come back.

## Consequences

- **The panel is served from the process the railway depends on.** What it costs is measured above, and the plant says each minute how many of its ticks came late, so a panel that slows it shows in the log.
- **If the plant's process dies, the page says it can't reach the railway,** and keeps the last view. That's also the truth about the railway ([0031](0031-the-railway-runs-as-processes.md)).
- **A slow or lost database leaves the plant's side of the view live** and the interlocking's as it last was. The plant's log says so once.
- **An incident doesn't stop a real railway,** as it does the site's. The page says it happened, and the trains run on.
- **Anyone at this machine can work the railway from the page.** It has no sign-in, as Backstage hasn't.
- **The dispatcher's refusals aren't in the page's log.** They're in the log of the node it runs on, and the narrator tells them.
- A page that isn't built is answered with how to build it, and the railway runs on without a panel if its port is taken.
