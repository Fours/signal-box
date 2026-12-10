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

## Consequences

- Everything that crosses to the page must be structured-cloneable, which the field's JSON messages already are.
- Debugging in a worker is harder, so the dev view stays on the main thread.
