# 0006. Layouts are sized for the signalling, not for a renderer

- **Status:** Proposed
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

Proposed. Milestone 1 builds the three layouts at this size. Milestone 2 joins them into the demo network, and proves this when the network shows every behaviour above with 6 to 12 trains.

- **Milestone 2's T2 (2026-12-11):** the demo network, `layouts/network.json`, is 47 sections in three areas, with 25 signals and 41 routes: a double junction, a single line with a passing loop and two single-line stretches, and a terminus, joined at two boundaries. Its trains come in T8.

## Consequences

- Rehearsal's runs stay quick enough for a hunt of a million seeds.
- The SVG panel draws the whole network without help, and the 3D view needs only one area at a time (0007).
