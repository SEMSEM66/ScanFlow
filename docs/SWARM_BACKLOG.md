# Swarm Backlog

Continuous Improvement Program backlog. Ranked by weighted priority formula:
$$\text{Score} = 2 \times \text{Value} + \text{Confidence} - \text{Effort} - \text{Risk}$$

Priorities:
- **P0 / P1:** Correctness, Data Safety, Concurrency & Security (Score ≥ 11)
- **P2:** Native iOS Performance, Memory & File Pipeline (Score 9–10)
- **P3:** Polish, Usability & UI Depth

Statuses: `open`, `assigned`, `in review`, `merged`, `deferred`, `dropped`.

---

## 1. Round 1 Shipped Slices (`swarm/integration @ abd1af4`)

| ID | Score | Pri | Item | Proposals Merged | Owner | Status | Notes |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- |
| **R1-SEC-SANDBOX** | **12** | P0 | Hardened PathGuard, Safe Logging, Owner Verification & QR Security | `SEC-1`, `SEC-2`, `SEC-3`, `SEC-5`, `IOS-6`, `QA-2` | `@r1-sec-sandbox` | `merged` | Shipped in `2f86d08` -> `abd1af4`. |
| **R1-DESIGN-UI** | **11** | P1 | WCAG AA Contrast, 44pt Hit Targets, DACH Typography & German Localization | `DES-1`, `DES-2`, `DES-3`, `DES-4`, `QA-5` | `@r1-design-ui` | `merged` | Shipped in `300a785` -> `abd1af4`. |
| **R1-EXPORT-PDF** | **11** | P1 | Mail-Size Target Budget, Page-Range Export, Custom Filename & Unicode CMap | `PROD-3`, `IMG-3`, `IMG-6`, `QA-7` | `@r1-export-pdf` | `merged` | Shipped in `e19138d` -> `abd1af4`. |
| **R1-REDACTION-OCR** | **11** | P1 | Permanent Redaction Layer, DACH Invoice Parser & Document Mutex | `IMG-2`, `PROD-1`, `PROD-4` | `@r1-redaction-ocr` | `merged` | Shipped in `5356415` -> `abd1af4`. |
| **R1-BACKUP-REPO** | **10** | P0 | Manifest v2, Atomic Backup Restore Rollback & Transactional Repository | `SKEP-1`, `SEC-4`, `QA-1`, `PERF-6`, `PROD-5`, `SKEP-5`, `QA-4`, `SKEP-2` | `@r1-backup-repo` | `merged` | Shipped in `8c97e0c` -> `abd1af4`. |
| **R1-EDGE-FORMATS** | **10** | P2 | Edge Detection Modularization, Zero-Alloc Buffers & Expanded Page Formats | `IMG-7`, `PERF-5`, `IMG-4`, `IOS-1`, `SKEP-3`, `PROD-2` | `@perf` | `merged` | Shipped in `77985cd` -> `abd1af4`. |
| **R1-QR-AUSWEIS** | **10** | P2 | ID-Card Purpose Presets, Live Preview & Barcode Scanner UX | `PROD-5`, `IOS-2`, `IOS-4`, `SKEP-4` | `@r1-qr-ausweis` | `merged` | Shipped in `5118b45` -> `abd1af4`. |
| **R1-STARTUP-PERF** | **9** | P2 | Parallel Cold-Startup I/O (`Promise.all`) & Deferred Trash Purge | `PERF-2` | `@r1-sec-sandbox` | `merged` | Shipped in `app/_layout.tsx` -> `abd1af4`. |
| **R1-BACKLOG** | **-** | P1 | Round 1 Backlog, Decisions & G10 Store Compliance Sync | `SEC-6` | `@scribe` | `merged` | Shipped in `c04958c` -> `abd1af4`. |

---

## 2. Round 2 Active Slices (`swarm/integration @ abd1af4`)

| ID | Score | Pri | Item | Source Proposals | Owner | Status | Notes |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- |
| **R2-OCR-LANGS** | **10** | P2 | Configurable Vision OCR Languages (`ocrKey` v1 compat), Blank/Sideways Hint & Smart Tagging | `IMG-5`, `PROD-6` (Part 3) | `@r2-ocr-langs` | `assigned` | `swarm/r2-ocr-langs`; zero Swift edits (G7), additive tags only when `tags.length === 0`. |
| **R2-SEARCH-HIGHLIGHT** | **10** | P2 | In-Document OCR Word Highlight Overlay, Page Undo/Redo & Search Filter Chips + Recent Searches | `PROD-2` (Part 2), `PROD-7` (Part 2) | `@r2-search-highlight` | `assigned` | `swarm/r2-search-highlight`; uses `normalizeForSearch` and `UndoStack`. |
| **R2-SETTINGS-BACKUP-UX** | **9** | P2 | Modular Settings Split (`<500` lines), Storage Breakdown, Last-Backup Badge, Restore Confirm & OCR Picker | `QA-6`, `PROD-5` (UI), `IMG-5` (UI) | `@r2-settings-backup-ux` | `assigned` | `swarm/r2-settings-backup-ux`; preserves Round 1 `authenticateOwner` gates. |
| **R2-A11Y-PERF-QA** | **9** | P2 | Lock-Guarded VoiceOver Announcements, Shared Reduce-Motion (`PinPad`) & Word `.docx` Table Reconstruction | `IOS-5`, `DES-5` (core), `Seed #13` | `@r2-a11y-perf-qa` | `assigned` | `swarm/r2-a11y-perf-qa`; suppresses announcements when locked/inactive. |

---

## 3. Deferred / Queued Proposals (with Technical Rationale)

| Proposal | Title | Rationale |
| :--- | :--- | :--- |
| **PERF-1** | SQLite FTS5 Full-Text Search Migration | **Deferred pending German compound-word trigram proof:** SQLite standard FTS5 `unicode61` tokenizer only matches full words/prefixes, breaking substring/infix matching (e.g. `"Stromrechnung"` for `"rechnung"`). Trigram tokenizer must be proven across Node `DatabaseSync` and iOS `expo-sqlite` first. |
| **DES-5** (Reanimated) | Reanimated Swipe Gestures & Shared Element Transitions | **Deferred pending headless test mock verification:** Safe Reduce-Motion core shipped in `R2-A11Y-PERF-QA`; full Reanimated gesture handlers deferred to avoid Jest flakiness. |
| **PERF-4** (partial) | Fixed `getItemLayout` for Library Grid | **Dropped:** Document cards have variable dynamic heights (OCR snippets, tag chips, Dynamic Type). Retained `React.memo` and window tuning instead. |
