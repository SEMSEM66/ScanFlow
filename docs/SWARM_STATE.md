# Swarm State

Resume file: read this, `docs/SWARM_CHARTER.md` and `AGENTS.md` first.

## Status
- **Round 0 (Baseline & Swarm Initialization): COMPLETED and INTEGRATED** (`swarm/integration @ 5c307d8`).
- **Round 1 (Core Hardening, Pipeline & Polish): IN PROGRESS.**
- Base commit for Round 1: `5c307d8`. Target version: `2.1.0`.

## Active Branches & Ownership (Round 1)
- `swarm/r1-sec-sandbox` (`@r1-sec-sandbox`): PathGuard traversal/fragment hardening, safe logging, owner auth on sensitive settings, QR authority & Unicode BiDi spoofing defense (`SEC-1..3`, `SEC-5`, `IOS-6`, `QA-2`).
- `swarm/r1-backup-repo` (`@r1-backup-repo`): Backup manifest v2, atomic restore rollback, OCR preservation on restore, per-document async mutex, transactional page mutations (`SKEP-1/2/5`, `SEC-4`, `QA-1/4`, `PERF-6`, `PROD-5`).
- `swarm/r1-redaction-ocr` (`@r1-redaction-ocr`): Irreversible pixel burn-in redaction + geometric OCR text scrubbing across PDF/DOCX/copy, DACH structured invoice extraction (`IMG-2`, `PROD-1`, `PROD-4`).
- `swarm/r1-export-pdf` (`@r1-export-pdf`): Mail-size target presets (≤2MB, ≤5MB), page-range export, pre-share custom filename, Unicode ligature CMap fix (`PROD-3`, `IMG-3`, `IMG-6`, `QA-7`).
- `swarm/r1-qr-ausweis` (`@r1-qr-ausweis`): ID-card German purpose watermark chips, live preview, CAN/ID field privacy redaction, modal dismissal handoff, KeyboardAvoidingView (`PROD-5`, `IOS-2/4`, `SKEP-4`).
- `swarm/r1-edge-formats` (`@perf`): Edge detection modularization into 4 pure stages, zero-alloc typed buffers, expanded formats (A5, A3, Legal), safe alert dismissal (`IMG-4/7`, `PERF-5`, `IOS-1`, `SKEP-3`, `PROD-2`).
- `swarm/r1-design-ui` (`@r1-design-ui`): WCAG AA contrast token calibration, 44pt touch targets, DACH German typographic polish, pluralization (`DES-1..4`, `QA-5`).
- `swarm/r1-backlog` (`@scribe`): Backlog ranking, Round 1 decision log & state tracking, Store & legal compliance sync (`docs/SWARM_BACKLOG.md`, `docs/DECISIONS.md`, `docs/store/*`, `docs/NEEDS_USER.md`).

## Verification & Integration Flow
- `@verifier` audits: `r1-sec-sandbox`, `r1-backup-repo`, `r1-redaction-ocr`, `r1-export-pdf`.
- `@verifier-2` audits: `r1-qr-ausweis`, `r1-edge-formats`, `r1-design-ui`, `r1-backlog`.
- `@integrator` merges verified branches into `swarm/integration`, runs fast gates after each merge, and executes full 5 Definition-of-Green gates upon completion.

## Next Actions
1. Workers complete feature branches and post `[done]` to their assigned verifier.
2. Verifiers test and verify branches independently and hand off to `@integrator`.
3. Integrator lands Round 1 on `swarm/integration` and posts `ROUND-1 INTEGRATED`.

## Resume Instructions
1. Check active branches: `git branch --list "swarm/*"` and `git log --oneline swarm/integration -10`.
2. Read the board, then this file.
3. Quality gates on `swarm/integration`: `npx tsc --noEmit`, `npm run lint`, `npm run check:corners`, `npm run check:network`, `npm test`.
4. Agents never run `git push`; the user pushes (see `docs/NEEDS_USER.md`).
