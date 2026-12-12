# 0008. The simulation runs in a Web Worker

- **Status:** Proposed
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

The demo runs everything in the browser, with no server: the cluster, the plant and the dispatcher. On the page's main thread they'd compete with the panel and the 3D scene for every frame, and a busy moment in the simulation would stutter the view.

## Decision

From milestone 3, the cluster, the plant and the dispatcher run in a Web Worker. The page sends it commands and faults, and it sends back the plant's state and the interlocking's events each frame. Backstage's inspector protocol crosses the same boundary. Milestone 1's dev view runs on the main thread, since it's for development only.

To keep this open, `src/` builds with no Node or DOM types and imports no Node built-ins, from milestone 1.

## Alternatives considered

| Option | Why not |
| --- | --- |
| The main thread, as Troupe's and Steadfast's demos run | Fine for their small demos, but a railway with a dozen trains and a 3D scene needs the frame time. |
| A server | The demo must run with no backend, as Troupe's and Steadfast's do. |

## Evidence

Proposed. T0's build config (no Node or DOM types) and lint rules (no Node built-ins or globals in `src/`) keep `src/` able to run in a worker. Milestone 3's spec first checks that Troupe's core runs in a worker unchanged, then proves this decision with the demo.

- **Milestone 3, T1 (2026-12-12):** the plant, three nodes, network-hour and the dispatcher run in a worker in Chromium, from `src/` unchanged, built by Vite from `site/`. `e2e/live.spec.ts` (since T4, `e2e/panel.spec.ts`) drives the built page, and `e2e/bundle.spec.ts` checks the page's main chunk holds no Troupe core, no Zod and nothing from `src/`. The worker keeps up with about 600× to 825× real time on an Apple M5 Pro ([0016](0016-the-demos-railway-runs-on-virtual-time-paced-from-real-time.md)). T8's frame budget, with Backstage open, is what moves this to Accepted.

## Consequences

- Everything that crosses to the page must be structured-cloneable, which the field's JSON messages already are.
- Debugging in a worker is harder, so the dev view stays on the main thread.
