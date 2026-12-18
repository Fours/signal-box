# 0009. The interlocking journals what it knows and what it decided, and forgets what it knows on restart

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

Each area is a Troupe persistent actor (0002), so its state is the fold of its journal. It must remember its decisions across a restart: which routes it set, whether a signal has shown proceed, what's been released. But its knowledge of the railway goes stale the moment it stops: a train may have moved while it was down. A persistent actor's state changes only through its events, so sensor readings either go in the journal or live outside the state.

## Decision

The area journals both what it learned and what it decided:

- **Indications** (`indicated`), only when they change what the area believes. A cyclic report that changes nothing persists nothing.
- **Decisions**: a route set, a signal cleared, a route cancelled, a section, overlap or route released.
- **`started`**, persisted on every recovery, whose fold sets every indication to unknown. So a restarted area remembers its routes, treats every section as occupied and every set of points as undetected, and keeps its signals at danger until fresh indications arrive. It refuses to set a route until the field's first full report. It keeps every suspicion, and what came into each section, as milestone 5 has them ([0023](0023-a-section-is-believed-clear-only-when-its-clearing-is-explained.md)), and where it last threw each set of points, with any doubt of their detection ([0010](0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)): forgetting what it knew is safe, since unknown counts as occupied, but forgetting a suspicion would trust a section it had reason to doubt. A route whose signal had cleared stays cleared across the restart: its `signalCleared` is journaled already, so its signal may show proceed again once fresh indications prove the route clear, and cancelling it still applies approach locking.

**The journal never lags the lamp:** `signalCleared` is persisted before the field is told `proceed`, so after any crash the area knows whether a train may have seen the signal clear, and applies approach locking.

**Nor the authority** (milestone 2, [0011](0011-movement-authority-is-a-lease.md)): `authorityGranted` is persisted in the same append as the `signalCleared` that allows it, before the train hears, so after any restart the area knows how far every train may think it can go. What it decides about trains is journaled: registering, granting, shortening, the train's answer, `trainStopped`, `trainLeft`, `authorityLapsed`, and `trainResumed`, taking a train up again inside a route (milestone 4, T8). Renewals and positions aren't, since they're kept per run, as when each object was last heard is.

Outputs, the aspect each signal should show and where each set of points should lie, are derived from state and never journaled.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Journal decisions only, and keep indications outside the state | Indications would sit in mutable memory outside Troupe's model, and the timeline milestone 3 scrubs through couldn't show what the area knew when it decided. |
| Keep the last indications across a restart | The area would act on a railway that may have changed while it was down. That's a wrong-side failure built in. |
| Journal outputs too | They're a function of state, so journaling them adds nothing but a chance to disagree. |

## Evidence

Accepted. Milestone 1 proved it in T6 (`signalCleared` before `proceed`, unchanged reports persist nothing, a pure fold), T7 (releases journaled as decisions) and T8 (a restart after every event of the outcome test ends as an uninterrupted run would, with every signal at danger until a full report).

- **T6 (2026-12-10):** in `test/interlocking/interlocking.test.ts`. A relay between the area and the field, and a journal that logs each append once it's written, show `signalCleared` persisted before the field is told `proceed`. Twenty full reports that change nothing persist nothing. Folding a train's run twice gives equal states, and every prefix folds to a JSON value. Outputs are derived from state alone: after each persist the area sends what differs between the state before and after. A cleared route that stops being clear moves to `releasing` in the fold, so the signal can't clear twice for one setting.
- **T7 (2026-12-10):** in `test/interlocking/release.test.ts` and `test/outcome.test.ts`. Releases are decisions, journaled in the same append as the indication that caused them, right after it, and worked out by pure functions of the state before and after. Timers are never journaled: which should be running is derived from state, and each carries the route's setting, so one from an earlier setting finds nothing to do.

- **T8 (2026-12-10):** in `test/outcome-restarts.test.ts` and `test/interlocking/recovery.test.ts`. The outcome runs once, then once for each of its 29 events, restarting the area on the same journal right after that event. Every run ends as the first did, with no incident, and every start commands every signal to danger and none to proceed before the field's first full report reaches it. A restart during approach locking holds the route for the full `approachReleaseMs` from the restart. A route a train ran through while the area was down keeps its locks until it's cancelled, then approach locks, since nothing releases a lock on a guess. A snapshot equals the fold of the events before it, and an area recovered from one reports the same routes and locks as one that replays every event. Troupe's `onSignal` can't persist, so `started` is persisted by a `start` message the area tells itself on `recoveryCompleted`. Messages that waited in the mailbox during recovery run before it, so until `started` is persisted the area refuses `setRoute`, puts `cancelRoute` back in its mailbox, and ignores the rest: they'd act on what it knew before.
- **Milestone 2, T3 (2026-12-11):** what a neighbour says it holds locked for this area is knowledge too, journaled as `fringeHeld` only when it changes what the area believes, and forgotten by `started` ([0013](0013-areas-meet-at-the-fringe.md)). A boundary route's signal shows proceed only while the area knows its overlap is held, so outputs stay a function of state. The locks an area holds for its neighbours, `fringeLocked` and `fringeReleased`, are decisions, kept across a restart, and persisted before the neighbour is told. `AREA_SNAPSHOT_VERSION` is 2.
- **Milestone 2, T5 to T9 (2026-12-11):** the journal never lags the authority. `authorityGranted` is persisted in the same append as the `signalCleared` that allows it, and before the train hears, so an area that restarts after granting still knows what it granted. A train's last report is kept beside the state, per run, never journaled, and forgotten on restart like an indication ([0011](0011-movement-authority-is-a-lease.md), `test/interlocking/authority.test.ts`). On three nodes, an area recovered on another node from the shared journal answers its trains again with the same authority versions (`test/network.test.ts`).
- **Milestone 5, T4 (2026-12-17):** what an area suspects is a decision, journaled as `sectionSuspect` and `suspicionCleared` and kept by `started`, and what came into each section is folded from the indications it journals already ([0023](0023-a-section-is-believed-clear-only-when-its-clearing-is-explained.md)). The reports it decides from stay per run. An area restarted over a suspect section still holds it suspect, and one restarted over a section a train was in when it went down doesn't trust it clear unexplained, in `test/interlocking/suspicion.test.ts`. `AREA_SNAPSHOT_VERSION` is 6.
- **Milestone 5, T5 (2026-12-17):** where the area last threw each set of points is folded from the events it journals already, after each one, from the throws its state calls for, so it can't lag the command. A throw is a command, as a lamp is, and needs no event of its own. `started` keeps it, and any doubt of the points' detection, and says the area checks correspondence (`correspondence: true`), so a journal from before T5 is folded as the area then believed its points. A throw the area was waiting to see drop out when it went down is trusted if it comes back to find the points detected where they were sent, since the drop-out may have come while it was away, in `test/interlocking/correspondence.test.ts`. `AREA_SNAPSHOT_VERSION` is 7.

## Consequences

- The journal grows with traffic: 29 events for the outcome's one train over two routes, so roughly 15 per train per route. Snapshots every 500 events keep recovery to at most 500 events replayed (the spec's open question 5).
- When each object was last heard, for staleness, and whether a full report has arrived since the start, aren't journaled. They live beside the state, per run, and only the verdict, `indicationsLost`, is journaled (the spec's open question 3). Troupe has nowhere better for them yet, and Signal Box has asked it for one.
- A train that runs right through a cleared route while its area is down, before the area saw it enter, leaves the route cleared and clear, so its signal shows proceed again after the restart. That's on the safe side: the route is still locked, its points detected and its sections clear.
- Recovery is always conservative: an area never clears a signal on what it knew before it stopped.
