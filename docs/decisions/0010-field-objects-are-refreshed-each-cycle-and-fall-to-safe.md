# 0010. Field objects are refreshed each cycle, and fall to safe when they stop hearing

- **Status:** Proposed
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

An interlocking can die or be cut off at any moment: its node killed, its messages lost. A signal it left at proceed would stay at proceed, and a train could run onto a route nobody is protecting any more. Real signalling avoids this with cyclic telegrams: object controllers expect to hear from the interlocking constantly, and go to their safe state when they don't.

## Decision

Messages across the field are cyclic both ways:

- The field reports every indication of an area every 500 ms, as well as each change as it happens.
- The interlocking re-sends every output each cycle: the aspect of each of its signals, and the position each locked set of points must hold.
- A signal that hasn't been commanded for `holdMs` (2 s) drops to danger by itself. Points hold where they are, as real points do.
- An area that hasn't heard about an object for `staleAfterMs` (2 s) treats it as unknown: occupied, undetected, at danger.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Send changes only | Fewer messages, but a lost message or a dead interlocking leaves the field as it was, which may be unsafe. |
| The plant watches the interlocking's health and sets signals to danger | The plant would need to know about the control system, breaking 0001, and real signals don't know why their controller went quiet. |

## Evidence

Proposed. Milestone 1 proves it in T3 (a signal drops to danger after `holdMs`), T5 (cyclic full reports) and T8 (a dead area's signals fall to danger and an approaching train stops, and a section the field stops reporting turns its signal to danger).

- **T3 (2026-12-09):** a signal at proceed drops to danger `holdMs` after its last command, and holds at proceed while the command is repeated each cycle, in `test/plant/signals.test.ts`. Points stay where they lie.
- **T5 (2026-12-10):** the field actor sends each subscriber a full report when it subscribes and every `cycleMs` after, and each change on the tick it happens, in `test/plant/field-actor.test.ts`. A signal commanded once through the field drops to danger `holdMs` later, and the subscriber is told. Full reports run off the plant's ticks, so a plant that stops goes silent rather than repeating its last report.

## Consequences

- Losing the interlocking is safe by construction, before any recovery runs.
- The timings are plausible, not taken from any real railway. They're options, so milestone 4's hunt can vary them.
- Constant traffic across the field, which milestone 4's radio and network faults can delay and drop.
