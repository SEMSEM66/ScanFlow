# Swarm State

Resume file: read this, `docs/SWARM_CHARTER.md` and `AGENTS.md` first.

## Status
- **Round 0 (Baseline & Swarm Initialization): COMPLETED and INTEGRATED** (`swarm/integration @ 5c307d8`).
- **Round 1 (Core Hardening, Pipeline & Polish): COMPLETED and INTEGRATED** (`swarm/integration @ abd1af4` — 45/45 suites, 427/427 tests, 0 skipped; +179 tests).
- **Round 2 (OCR Languages, Search/Highlight, Modular Settings & A11y/Word Tables): IN PROGRESS.**
- Base commit for Round 2: `abd1af4`. Target version: `2.1.0`.

## Active Branches & Ownership (Round 2)
- `swarm/r1-reflect` (`@scribe`): Round 1 reflection doc sync (`CHANGELOG.md`, `ROADMAP.md`, `ARCHITECTURE.md`, `README.md`, `PERF.md`, `DESIGN_REVIEW.md`, `DEVICE_TEST_QUEUE.md`, `SWARM_BACKLOG.md`, `SWARM_STATE.md`).
- `swarm/r2-ocr-langs` (`@r2-ocr-langs`): Configurable Vision OCR languages (`ocrKey` v1 compat), pure `blankAndOrientation.ts` hints, deterministic smart keyword tagging (`IMG-5`, `PROD-6`).
- `swarm/r2-search-highlight` (`@r2-search-highlight`): In-document OCR word highlight overlay, `UndoStack` wiring in document editor, search filter chips & clearable local recent searches (`PROD-2`, `PROD-7`).
- `swarm/r2-settings-backup-ux` (`@r2-settings-backup-ux`): Modular Settings split (`<500` lines), storage breakdown, last-backup badge, restore confirmation alert, OCR language picker (`QA-6`, `PROD-5`, `IMG-5`).
- `swarm/r2-a11y-perf-qa` (`@r2-a11y-perf-qa`): Lock-guarded VoiceOver announcements, shared Reduce-Motion (`PinPad`), and Word `.docx` `<w:tbl>` table reconstruction (`IOS-5`, `DES-5` core, `Seed #13`).

## Verification & Integration Flow
- `@verifier` audits: `swarm/r2-ocr-langs`, `swarm/r2-search-highlight`.
- `@verifier-2` audits: `swarm/r1-reflect`, `swarm/r2-settings-backup-ux`, `swarm/r2-a11y-perf-qa`.
- `@integrator` merges verified Round 2 branches into `swarm/integration` (resolving `src/i18n/{de,en}.ts` blocks cleanly and removing temporary `ocrService` casts in `SettingsSectionOcr.tsx`), runs all 5 gates (`tsc`, `lint`, `check:corners`, `check:network`, full `npm test`), and posts `ROUND-2 INTEGRATED`.

## Next Actions
1. `@verifier-2` audits `swarm/r1-reflect` and Round 2 branches (`r2-settings-backup-ux`, `r2-a11y-perf-qa`).
2. `@verifier` audits Round 2 branches (`r2-ocr-langs`, `r2-search-highlight`).
3. `@integrator` merges all 5 branches into `swarm/integration`, runs full 5 gates, and hands back to `@coordinator` for Round 2 reflection / Round 3.

## Resume Instructions
1. Check active branches: `git branch --list "swarm/*"` and `git log --oneline swarm/integration -10`.
2. Read the board, then this file.
3. Quality gates on `swarm/integration`: `npx tsc --noEmit`, `npm run lint`, `npm run check:corners`, `npm run check:network`, `npm test`.
4. Agents never run `git push`; the user pushes (see `docs/NEEDS_USER.md`).
