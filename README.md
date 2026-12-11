# Signal Box

A railway signalling system on a [Troupe](https://github.com/Fours/troupe) cluster. Trains run on a simulated railway, the plant, and the control system keeps them apart: it sets routes, locks points, clears signals, and releases the track behind each train. From milestone 4, Rehearsal attacks it with faults and checks against the plant that no two trains ever meet.

Troupe's own demos show a counter, a cart and a bank account. Signal Box puts the same guarantees under something people understand at a glance, where a broken invariant is a collision, not a wrong number. It's Troupe's second real user, after [Steadfast](https://github.com/Fours/steadfast).

> **Status:** milestone 1 of 7, the interlocking in one process, is done: layouts, the plant, the field, and an interlocking per area that sets and releases routes and recovers from its journal. Trains, the dispatcher and areas across nodes come in milestone 2, and the signalling panel and the demo site in milestone 3. See the [roadmap](docs/roadmap.md), the [milestone 1 spec](docs/milestone-1.md) and the [decision records](docs/decisions/).

## Try it

Signal Box needs Node 26 (see `.nvmrc`).

```bash
npm install
npm run example
```

[`examples/outcome`](examples/outcome) runs milestone 1's outcome on the double junction, on virtual time, and narrates it: the route request, the points moving and being detected, the signal clearing, a conflicting route refused, the train's progress section by section, each release behind it, and then the refused route setting. It exits 1 if the plant records any incident.

Then restart the interlocking mid-run:

```bash
npm run example -- --restart-at 40s
```

At 40 s the train is between S1 and S4, with S4 clear ahead of it. The area stops and starts again from its journal. Every signal goes to danger, the routes come back, and S4 clears again only once fresh indications from the field prove the way ahead is clear. Try other times: a restart while the train clears a section can leave that section locked, since nothing releases a lock on a guess, and the example then cancels the route so approach locking releases it.

## The dev view

```bash
npm run dev
```

It opens a rough SVG view of a built-in layout, for building and checking layouts. It isn't the signalling panel, which is milestone 3's.

- Pick a layout. Sections are red where the plant has a train, green on a route whose signal has cleared, white on a route that's set or releasing, amber while approach locked, and dashed while the area doesn't know.
- Click an entrance signal, then an exit signal, or the square at the end of the track a route runs to, to set a route. Right-click an entrance to cancel its route. Refusals show beside the view, with their reasons.
- Place a train at any signal. The lineside driver drives it, stopping at signals at danger.
- Run time at 1× to 20×, restart an area, and watch the plant's record, with incidents in red.

## Develop

```bash
npm run lint        # ESLint, with the import and runtime fences in eslint/fences.js, then Prettier
npm run typecheck   # the editor config, the build config with no Node or DOM types, and dev/
npm test
npm run coverage    # enforces 90% lines on src/
npm run build       # tsc → dist/
npm run schema      # build, then write layouts/layout.schema.json from the Zod schema
```

| Folder | What's in it |
| --- | --- |
| `src/layout/` | The layout format: types, Zod schema, checks, and routes, overlaps and conflicts derived from the track |
| `src/field/` | The messages between the plant and the control system |
| `src/plant/` | The railway itself, and the field actor that fronts it |
| `src/interlocking/` | The interlocking: a persistent Troupe actor per area |
| `src/sim/` | Wires a plant and its areas onto one scheduler, and `scaledScheduler` for faster than real time |
| `layouts/` | The built-in layouts, as JSON: a double junction, a passing loop and a terminus |
| `dev/` | The dev view, on Vite and React |
| `examples/` | `npm run example` |

Three rules hold everywhere, and lint enforces them:

- **The plant and the control system are kept apart** ([0001](docs/decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)). `src/interlocking/` and `src/plant/` never import each other, and meet only through the field. Safety is judged on the plant's record, never on what the interlocking believes.
- **`src/` runs on any runtime.** No Node built-ins, no `process`, no DOM, since milestone 3 runs it in a Web Worker.
- **Time and chance are injected** ([0003](docs/decisions/0003-every-source-of-time-and-chance-is-injected.md)). The same seed gives the same run, which is why the tests and the example run on virtual time.

## Glossary

These are the terms the code, the logs and the views use.

**The railway**

- **Section:** a length of track whose occupancy is detected, by a track circuit or axle counters. The interlocking only knows where trains are through these.
- **Joint:** where sections meet. A route ends at a signal's joint, or at a joint at the edge of the layout.
- **Points:** a switch between two tracks, with a toe and two legs, normal and reverse. A motor throws them, and they're detected in a position only once they lie in it. Points may move only when the track over them is clear and no route holds them.
- **Crossing:** two tracks that cross on the flat, at a diamond. Its two sections share one track circuit, so a train on either occupies both.
- **Signal:** shows danger (red) or proceed. A signal shows proceed only while a route from it is set and locked, and every section on that route is clear.
- **Area:** the part of a layout one interlocking controls. A route never crosses an area's boundary.

**Routes and locking**

- **Route:** a path from an entrance signal to an exit signal, or to the end of the track. Setting it moves and locks its points, and locks its sections. Two routes that share a section or set points differently conflict, and only one can be set. Most routes are derived from the track; a layout lists the rest by hand.
- **Setting:** each time a route is set counts as a new setting, so a late timer or message for an old one is ignored.
- **Overlap:** a short distance past the exit signal that must also be clear and locked, in case a train overruns it. It's released once the train has stood at the exit long enough, or has gone on.
- **Approach:** the sections behind an entrance signal where a train may have seen it clear.
- **Approach locking:** once a signal has shown proceed, cancelling its route doesn't release the route until a time has passed, since a train may already be braking for it, or running on it.
- **Sectional release:** the sections behind a train are freed as it clears them, so the next route can set sooner.
- **Releasing:** a route whose signal has cleared and something it relied on has stopped being true, usually because the train has entered it. Its signal never clears again for that setting.
- **Residual lock:** a section a train cleared while its area was down. The area never saw it go from occupied to clear, so it stays locked until someone cancels the route, and approach locking then releases it.

**The system**

- **Plant:** the simulated railway: what's really there, and where each train really is. Only tests, the plant's record and the dev view read it directly.
- **Field:** the only way between the plant and the control system. The interlocking reads **indications** (section occupancy, points detection, signal lamps) and sends **controls** (throw points, show an aspect).
- **Field cycle:** every 500 ms the field sends a full report, and the interlocking re-sends every output. A signal not commanded for 2 s drops to danger on its own, so a dead interlocking's signals fall safe.
- **Stale indication:** an object the interlocking hasn't heard about for 2 s. It becomes unknown, and unknown counts as occupied, so the signals it protects go to danger.
- **Interlocking:** the control system for one area: a persistent Troupe actor that journals what it learns and what it decides. On restart it keeps its routes but forgets what it knew about the railway, and every signal stays at danger until fresh indications prove it may clear.
- **Lineside driver:** the plant's stand-in for a person in the cab. It drives at line speed, sees signals 400 m off, and stops short of any at danger. Milestone 2 replaces it with an on-board computer.
- **The record:** the plant's own log of every change and every incident, judged on the truth, never on a sensor.
- **Incident:** something that went wrong on the railway: a **collision**, **points moved under a train**, a **run-through** (a train passing trailing points set against it), a **derailment** (passing facing points that are moving), or a **SPAD**.
- **SPAD:** a signal passed at danger.
- **Movement authority** (milestone 2): permission for a train to travel up to a point, the end of authority, until a deadline.
- **Wrong-side failure** (milestone 5): a failure that makes things less safe, such as a track circuit that shows clear while a train is on it.

**Timings.** Points take 3 to 5 s to throw, approach locking holds for 120 s, overlaps for 30 s, and indications go stale after 2 s. They're plausible, not any real railway's, and they're options so milestone 4 can vary them.

## License

MIT
