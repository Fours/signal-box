# 0004. An app, not a library

- **Status:** Accepted
- **Date:** 2026-12-09
- **Milestone:** 1

## Context

Troupe and Steadfast are libraries, published to npm, with API reports, journal fixtures across versions and CI on every Node LTS line. Signal Box is a demonstration of Troupe on a problem people understand. Carrying a library's obligations would cost time without anyone benefiting.

## Decision

Signal Box is an app. It's `"private": true` and never published. The interlocking is an internal package with a clean boundary (0001), but its API can change whenever the app needs it to. CI runs on one Node, the one in `.nvmrc`, and `engines` claims only that one.

A later milestone can publish part of it if it finds a reason, such as a layout format others want.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Publish the interlocking as a library | Nobody has asked for one, and a published API would freeze choices milestones 2 to 5 are likely to revisit. |
| CI on Node 22, 24 and 26, as Troupe and Steadfast run | Those versions protect users who install a library. Nobody installs an app, and `src/` runs in a browser from milestone 3, so it would triple CI time for a promise nobody depends on. |

## Evidence

**T0 (2026-12-09):** `package.json` is private, with `engines` at `>=26`, matching `.nvmrc`. `.github/workflows/ci.yml` runs lint, typecheck, test, coverage and build on the Node in `.nvmrc` alone.

## Consequences

- No API reports, changelog or release process. The spec and the decision records are the documentation.
- Widening `engines` and CI is a small change if the project ever becomes something others install.
