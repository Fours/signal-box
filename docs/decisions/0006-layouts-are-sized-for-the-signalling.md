# 0006. Layouts are sized for the signalling, not for a renderer

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

It's tempting to size the railway for spectacle: a big network, lots of trains. But every section and train makes tests and Rehearsal's runs slower, and a panel harder to read, without showing more of what the interlocking does.

## Decision

A layout is as large as the signalling it shows needs. The demo network needs area boundaries, a junction with conflicting routes, a single line where routes can deadlock, a terminus, and enough trains to keep them busy: roughly 40 to 80 sections in two or three areas, with 6 to 12 trains. Variety comes from several layouts, each built for a scenario, more than from one large one.

Milestone 1's built-in layouts are a double junction, a passing loop and a terminus, of 12 to 16 sections each. Milestone 2 joins them into the demo network.

## Alternatives considered

| Option | Why not |
| --- | --- |
| One large network, a few hundred sections | Slower runs in milestone 4's hunt, a panel too dense to read, and no more signalling shown. |
| One small layout for everything | Can't show area handoff, single-line deadlock and terminus conflicts at once. |

## Evidence

Accepted. Milestone 1 built the three layouts at this size, and milestone 2 joined them into the demo network, which shows every behaviour above with 8 trains.

- **Milestone 2's T2 (2026-12-11):** the demo network, `layouts/network.json`, is 47 sections in three areas, with 25 signals and 41 routes: a double junction, a single line with a passing loop and two single-line stretches, and a terminus, joined at two boundaries. Its trains come in T8.
- **Milestone 2's T8 to T10 (2026-12-11):** network-hour runs 8 trains and 12 workings over it. In one hour they cross at the loop, turn round at the terminus, hand off at both boundaries, and wait at the diamond and the single line. The hour takes about 2 s of wall time in one process, and 13 to 15 s on three nodes, on an Apple M5 Pro with Node 26.12.1. That's quick enough to run the whole hour in CI: four times in `test/network.test.ts`, twice in `test/example-network.test.ts`, and twice in CI's own `npm run example:network` steps, with and without `--kill node-2 --at 20m`.

## Consequences

- Rehearsal's runs stay quick enough for a hunt of a million seeds.
- The SVG panel draws the whole network without help, and the 3D view needs only one area at a time (0007).
