# Swarm Backlog

Continuous Improvement Program backlog. Ranked by weighted priority formula:
$$\text{Score} = 2 \times \text{Value} + \text{Confidence} - \text{Effort} - \text{Risk}$$

Priorities:
- **P0 / P1:** Correctness, Data Safety, Concurrency & Security (Score ≥ 11)
- **P2:** Native iOS Performance, Memory & File Pipeline (Score 9–10)
- **P3:** Polish, Usability & UI Depth

Statuses: `open`, `assigned`, `in review`, `merged`, `deferred`, `dropped`.

---

## 1. Round 1 Active Slices (`swarm/integration @ 5c307d8`)

| ID | Score | Pri | Item | Proposals Merged | Owner | Status | Notes |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- |
| **R1-SEC-SANDBOX** | **12** | P0 | Hardened PathGuard, Safe Logging, Owner Verification & QR Security | `SEC-1`, `SEC-2`, `SEC-3`, `SEC-5`, `IOS-6`, `QA-2` | `@r1-sec-sandbox` | `assigned` | Closes path traversal, empty-prefix bypass, QR authority spoofing, and AppLock bypass on incoming URLs/QuickActions. |
| **R1-DESIGN-UI** | **11** | P1 | WCAG AA Contrast, 44pt Hit Targets, DACH Typography & German Localization | `DES-1`, `DES-2`, `DES-3`, `DES-4`, `QA-5` | `@r1-design-ui` | `assigned` | Eliminates hardcoded hex colors, fixes Dark Mode processing veil, expands contrast tests, adds pluralization (`*One`). |
| **R1-EXPORT-PDF** | **11** | P1 | Mail-Size Target Budget, Page-Range Export, Custom Filename & Unicode CMap | `PROD-3`, `IMG-3`, `IMG-6`, `QA-7` | `@r1-export-pdf` | `assigned` | Target size presets (≤2MB, ≤5MB), page-range export (e.g. 1-3), pre-share filename editing, CMap ligature fix, review prompt retry. |
| **R1-REDACTION-OCR** | **11** | P1 | Permanent Redaction Layer, DACH Invoice Parser & Document Mutex | `IMG-2`, `PROD-1`, `PROD-4` | `@r1-redaction-ocr` | `assigned` | True irreversible pixel burn-in + geometric OCR text scrubbing; structured invoice fields (IBAN, EUR amount, date, Rechnungsnr). |
| **R1-BACKUP-REPO** | **10** | P0 | Manifest v2, Atomic Backup Restore Rollback & Transactional Repository | `SKEP-1`, `SEC-4`, `QA-1`, `PERF-6`, `PROD-5`, `SKEP-5`, `QA-4`, `SKEP-2` | `@r1-backup-repo` | `assigned` | Prevents orphan files on failed restore, preserves OCR text on restore, adds per-doc async mutex, and fixes trash-state inheritance. |
| **R1-EDGE-FORMATS** | **10** | P2 | Edge Detection Modularization, Zero-Alloc Buffers & Expanded Page Formats | `IMG-7`, `PERF-5`, `IMG-4`, `IOS-1`, `SKEP-3`, `PROD-2` | `@perf` | `assigned` | Modularizes 1,090-line `edgeDetection.ts`, eliminates 960 frame allocs/sorts, adds A5/A3/Legal formats, fixes Alert.alert dismissal collision. |
| **R1-QR-AUSWEIS** | **10** | P2 | ID-Card Purpose Presets, Live Preview & Barcode Scanner UX | `PROD-5`, `IOS-2`, `IOS-4`, `SKEP-4` | `@r1-qr-ausweis` | `assigned` | DACH purpose watermark chips, CAN/ID field privacy redaction, onDismiss navigation handoff, and KeyboardAvoidingView integration. |

---

## 2. Round 2 Queued Slices

| ID | Score | Pri | Item | Source Proposals | Target Milestone | Notes |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- |
| **R2-OCR-LANG** | **10** | P2 | Configurable Vision OCR Languages & Blank/Sideways Review Hints | `IMG-5` | Round 2 | Uses Apple Vision `supportedLanguagesAsync()` with strict backward-compatible `ocrKey` invariant for default `['de-DE', 'en-US']`. Non-destructive orientation banner. |
| **R2-SEARCH-UX** | **10** | P2 | In-Document OCR Word Highlight Overlay & Library Search Filter Chips | `PROD-2` (Part 2), `PERF-3` | Round 2 | Visual bounding-box highlights using stored `OcrWord.box` coordinates, filter chips (folder, tag, date range, favorites), and trailing keystroke debounce. |
| **R2-TAGS-SMART** | **9** | P3 | Additive Smart Keyword Tagging & Deterministic Rule Engine | `PROD-6` (Part 3) | Round 2 | Automatic suggested tags (Rechnung, Vertrag, Ausweis) derived from OCR first lines without modifying user tags. |
| **R2-VOICEOVER-ASYNC** | **9** | P2 | Lock-Guarded VoiceOver Spoken Announcements (`announceForAccessibility`) | `IOS-5` | Round 2 | Spoken accessibility announcements for scan save, trash restore, and batch export completion; suppressed when AppLock is active or phone is locked. |
| **R2-SETTINGS-MODULAR** | **8** | P3 | Modular Extraction of 1,183-Line `app/(tabs)/(settings)/index.tsx` | `QA-6`, `DES-6` | Round 2 | Decomposed into sub-components (`StorageSettingsCard`, `SecuritySettingsCard`, `ScannerSettingsCard`) after Round 1 security & feature edits settle. |

---

## 3. Deferred Proposals (with Technical Rationale)

| Proposal | Title | Rationale for Deferral |
| :--- | :--- | :--- |
| **PERF-1** | SQLite FTS5 Full-Text Search Migration | **Deferred pending German compound-word trigram proof:** SQLite standard FTS5 `unicode61` tokenizer only matches full words/prefixes, which breaks substring/infix matching (e.g. matching `"Stromrechnung"` when searching `"rechnung"`), whereas the current `LIKE` search with diacritic folding handles German compound nouns correctly. FTS5 with `trigram` tokenizer must be proven across both Node `DatabaseSync` and iOS `expo-sqlite` before migration. |
| **DES-5** | Reanimated Swipe Gestures & Shared Element Transitions | **Deferred pending headless test mock verification:** Introducing Reanimated gesture handlers on list rows risks flakiness in Node headless tests without active gesture recognizers, and core modal presentation stability takes priority in Round 1. |
| **PERF-4** (partial) | Fixed `getItemLayout` for Library Grid | **Rejected / Dropped:** Document cards have variable dynamic heights due to dynamic OCR snippet display, tag chips, and Dynamic Type scaling. Fixed `getItemLayout` causes overlapping or clipped views on real devices. Retained `React.memo` and window tuning instead. |
