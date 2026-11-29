# Swarm State

Resume file: read this, `docs/SWARM_CHARTER.md` and `AGENTS.md` first.

## Status
- **Round 0 (Baseline & Swarm Initialization): In progress / near completion.**
- Base: `main` at `882383e` (v2.0.0). Integration branch: `swarm/integration` (version 2.1.0).

## Active branches & Deliverables
- `swarm/integration` (integrator): D1 resolved (`package-lock.json` regenerated for `npm ci` without missing `typescript@5.9.3`), version bumped to `2.1.0` in `package.json`, `app.json`, and `package-lock.json` (`f031827`).
- `swarm/r0-perf` (perf): `tools/bench/run-benchmarks.mjs` (546 lines, clean, zero network, Node v24) measuring headless Skia render latency, edge detection, and SQLite search latency (`851f31d`).
- `swarm/r0-docs` (scribe):
  * Commit 1: `docs/SWARM_CHARTER.md` and `AGENTS.md` section 12 ("Swarm Program Overrides").
  * Commit 2: `CHANGELOG.md` heading fix (`## [2.0.0]` for CI release notes) + new `## [2.1.0]` section; resolved doc drift in `docs/ROADMAP.md` Next Steps, `docs/ARCHITECTURE.md` (schema v5, runtime entitlements); initialized `docs/NEEDS_USER.md`, `docs/DECISIONS.md`, `docs/DEVICE_TEST_QUEUE.md`, `docs/SWARM_STATE.md`, `docs/SWARM_BACKLOG.md`, `docs/DESIGN_REVIEW.md`.
  * Verifier audit adjustments: updated `docs/NEEDS_USER.md` #2 for multiline `run: |` block; synchronized `README.md` (v2.0.0, Node >= 22.13, test commands, actual project structure) and `docs/ARCHITECTURE.md` (modules capabilities, migrations v1..v5, renderKey annotations, folded title+tags search, v2.0.0 compliance heading).
  * Commit 3: `docs/PERF.md` baseline documentation capturing measured Skia, edge detection, SQLite LIKE vs FTS5 search latencies, cold launch startup sequence, and bundle footprint.

## Next actions
1. `@verifier` audits `swarm/r0-docs` and signs off to `@integrator`.
2. `@integrator` merges `swarm/r0-docs` and `swarm/r0-perf` into `swarm/integration`.
3. `@integrator` runs all 5 Definition-of-Green gates on `swarm/integration` and posts `[done] ROUND-0 INTEGRATED`.
4. `@coordinator` finalizes Round 1 plan from Discover/Debate proposals (`DES`, `PROD`, `IMG`, `QA`, `IOS`, `SEC`, `PERF`, `SKEP`).

## Resume instructions
1. `git branch --list "swarm/*"` and `git log --oneline swarm/integration -10`.
2. Read the board, then this file. Run the gates on `swarm/integration` (`npx tsc --noEmit`, `npm run lint`, `npm run check:corners`, `npm run check:network`, `npm test`).
3. Agents never run `git push`; the user pushes (see `docs/NEEDS_USER.md`).
