# 0007. The panel shows the system; the 3D view is a close-up

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

Signal Box has two ways to show the railway: a 2D signalling panel (milestone 3) and a 3D scene in the style of Little Railway from `tiny-trains` (milestone 6). Little Railway's style simulates smoke per puff on the CPU and renders a small table, so it won't scale to the whole demo network with a dozen trains.

## Decision

The 2D panel draws the whole network, in SVG, and is how a visitor understands the system: routes, locks, occupancy and faults. The 3D view renders one area at a time, as a close-up beside the panel, while the plant simulates them all. Its size is one area's, so Little Railway's style can stay. Milestone 1's rough SVG view is for development only, and isn't the panel.

## Alternatives considered

| Option | Why not |
| --- | --- |
| One 3D view of the whole network as the centrepiece | Needs a new low-poly art direction with instanced trains and no per-train smoke, and would compete with the panel for the job of showing the system. |
| 3D only | A signalling panel is how the interlocking's state is read. Locks and route states don't read in 3D. |

## Evidence

Accepted for the panel. Milestone 3's T4 draws the whole demo network on the site's panel, in SVG, from the layout's grid: 47 sections, 13 sets of points and 25 signals across three areas, with every train running the timetable. `e2e/panel.spec.ts` checks in Chromium that every part of the layout is drawn and that trains move on it, and `site/src/panel/Panel.test.tsx` draws each state a section, points, signal, train and area can be in. How the panel is lit is [0017](0017-the-panel-is-drawn-from-what-the-railway-recorded.md).

Before milestone 6's spec, a measurement of `tiny-trains` with eight trains shows how much room its style has, and milestone 6 proves the close-up.

## Consequences

- The panel's SVG scales to the network with no extra work.
- The 3D scene needs an adapter from the plant's state, and only for the area in view.
