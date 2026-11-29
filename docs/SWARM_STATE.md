# Swarm State

Resume file: read this, `docs/SWARM_CHARTER.md` and `AGENTS.md` first.

## Status
- **Round 0 (baseline) in progress.**
- Base: `main` at `882383e` (v2.0.0). Integration branch: `swarm/integration` (created by coordinator/integrator, version 2.1.0).

## Active branches
- `swarm/r0-docs` (scribe): charter, AGENTS.md section 12, CHANGELOG/ROADMAP/ARCHITECTURE fixes, swarm docs, PERF baseline (pending @perf numbers).

## Next actions
1. @perf posts measured numbers -> scribe writes `docs/PERF.md`.
2. @integrator merges `swarm/r0-docs` into `swarm/integration`.
3. Coordinator plans Round 1 from `docs/SWARM_BACKLOG.md`.

## Resume instructions
1. `git branch --list "swarm/*"` and `git log --oneline swarm/integration -10`.
2. Read the board, then this file. Run the gates on `swarm/integration` (`tsc`, `lint`, `check:corners`, `check:network`, `npm test`).
3. Agents never run `git push`; the user pushes (see `docs/NEEDS_USER.md`).