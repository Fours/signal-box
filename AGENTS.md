# AGENTS.md

Guidance for coding agents working in this repo.

## Project

Signal Box is a railway signalling system on a Troupe cluster (`@kylewillett/troupe`, in `../troupe`). Trains run on a simulated railway, the plant, and the cluster keeps them apart: it sets routes, locks points, clears signals and grants each train permission to move. Rehearsal then attacks it with faults and checks against the plant that no two trains ever meet. It's a portfolio project for product engineer roles, and Troupe's second real user after Steadfast (`../steadfast`).

- An app, not a library ([0004](docs/decisions/0004-an-app-not-a-library.md)): `"private": true`, never published.
- Full plan: [docs/roadmap.md](docs/roadmap.md)
- Milestone specs: `docs/milestone-N.md`. **Work only on the current milestone.** Don't build features from later milestones early, but don't block them either.
- Task status lives in the table at the top of each spec's "Tasks" section. When a task's "Done when" passes, mark it Done there and tick its `- [ ]` boxes in the same commit as the code. Fill in the Commit column with the short hash of the task's commit in the next commit, since a commit can't contain its own hash. When every task is done, update the milestone's row below and tick the spec's "Definition of done".

| # | Milestone | Status |
| --- | --- | --- |
| 1 | The interlocking in one process: layouts, the plant, routes, locking and release | Done — [spec](docs/milestone-1.md) |
| 2 | Trains, movement authority, the dispatcher, and areas across nodes | Done — [spec](docs/milestone-2.md) |
| 3 | The signalling panel and the demo site | Done — [spec](docs/milestone-3.md) |
| 4 | Rehearsal: safety invariants on the plant, railway faults, and the hunt | Done — [spec](docs/milestone-4.md) |
| 5 | Wrong-side failures and defence in depth | Done — [spec](docs/milestone-5.md) |
| 6 | A 3D close-up of one area | Done — [spec](docs/milestone-6.md) |
| 7 | Hardening: a real cluster, mutation testing, and the write-up | Done — [spec](docs/milestone-7.md) |

All seven are done, and no milestone is planned after them. The [roadmap](docs/roadmap.md#what-was-left-out) says what was left out.

## Stack

- Node 26 (`.nvmrc`), TypeScript in strict mode, ESM. CI runs Node 26 only: nobody runs an app on another.
- `@kylewillett/troupe` as a dependency
- Vitest for tests, ESLint and Prettier

## Commands

```bash
npm install
npm run lint        # ESLint, with the fences in eslint/fences.js, then Prettier
npm run typecheck   # the editor config, then the build config with no Node or DOM types
npm test
npm run coverage    # enforces 90% lines on src/
npm run build       # tsc → dist/
npm run schema      # build, then write layouts/layout.schema.json from the Zod schema
npm run postgres:up   # Postgres in Docker, on port 5442, for test:cluster. postgres:down removes it
npm run test:cluster  # build, then run the railway as real processes on Postgres, at real time: about 2 minutes
npm run test:e2e:cluster  # build, then drive the panel in Chromium on the railway as real processes: about 2 minutes. Needs Postgres
npm run measure:ticks # half an hour of that with two pages open, to see that the plant keeps its ticks. Run by hand
npm run cluster:numbers # 20 nodes killed one after another as real processes, and what each kill cost the railway. Needs Postgres, and about 11 minutes. Run by hand
npm run cluster:up    # the railway in Docker, with its panel on 127.0.0.1:7080 and its log narrated. cluster:kill -- node-2 kills a node, cluster:down removes it all
npm run cluster:smoke # the railway in Docker, end to end: node-2 killed and started again, and the run judged. About 2 minutes
npm run mutate      # do the unit tests notice a broken rule? Stryker on the interlocking's rules and on the invariants. -- --target rules or invariants for one, --only <file>:<from>-<to> for a few lines
npm run mutate:railway # would the hunt have? 300 of those broken rules, each rehearsed in 20 runs. Needs a `rules` report first
npm run hunt        # build, then hunt seeds across worker processes: -- --seeds 1..100 --mix railway
```

Before you say a task is done, run lint, typecheck, test, coverage and build, and make sure they all pass.

Run `npm run mutate` too when a change touches the rules in `src/interlocking/` or the invariants in `src/rehearsal/`, with `--target` for the one it touches, before the commit. It fails below the target's floor ([0034](docs/decisions/0034-mutation-testing.md)). It isn't in CI: the Mutation workflow runs both targets on demand. A survivor that lets the railway do something a rule forbids, or an invariant pass what it should fail, needs a test or a reason it's equivalent. A floor only goes up. Run `npm run mutate:railway` when an invariant or a limit in `beyond.ts` changes what it excuses, or before a milestone closes.

## Working with Troupe

- Troupe lives in `../troupe` and is on npm. Read its README and `docs/decisions/` before designing around how it behaves. Its rules hold here too: state is a plain value, one message at a time per actor, `tell` never throws, and time and chance are injected.
- If Signal Box needs something Troupe doesn't have, don't work around it here. Write down what's missing in the spec's open questions, and raise it, so it can be added to Troupe properly.
- Depend on Troupe's public entry points only, never on files under its `src/`.

## Rules that must hold

- **The plant and the control system are kept apart** ([0001](docs/decisions/0001-the-plant-and-the-control-system-are-kept-apart.md)). `src/interlocking/` and `src/plant/` never import each other. They meet only through the field's messages in `src/field/`. Safety is judged on the plant's record, never on what the control system believes. `eslint/fences.js` enforces the imports, and `test/lint-fences.test.ts` proves it.
- **`src/` runs on any runtime.** No `node:*` imports, no `process` or `Buffer`, and no Node or DOM types in the build, since `src/` runs in a browser's Web Worker from milestone 3.
- **Time and chance are injected** ([0003](docs/decisions/0003-every-source-of-time-and-chance-is-injected.md)). Read time through the scheduler the code was handed or `ctx.now()`, schedule through it or actor timers, and draw chance from the random stream it was handed. Never `Date.now()`, `new Date()`, `performance.now()`, `setTimeout`, `setInterval` or `Math.random()` in `src/`.
- **The interlocking's fold is pure** ([0009](docs/decisions/0009-the-interlocking-journals-what-it-knows-and-what-it-decided.md)). `onEvent` does no I/O and reads no time or chance. What the area should do next, and what it should command, is derived from state.
- **Fail safe.** Anything the interlocking doesn't know counts as occupied or undetected, and every signal it isn't sure of is at danger ([0010](docs/decisions/0010-field-objects-are-refreshed-each-cycle-and-fall-to-safe.md)).
- **Layouts are data** ([0005](docs/decisions/0005-layouts-are-data.md)). No layout is built in code. Each is a JSON file in `layouts/`, checked by the schema. After changing the Zod schema in `src/layout/schema.ts`, run `npm run schema` and commit the JSON Schema with it.
- Invalid options throw when they're passed in, never later.

## Decisions

Record design choices in `docs/decisions/`, as its README says. When a decision changes, update its record in the same commit as the code.
