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

## 2. Round 2 Shipped Slices (`swarm/integration @ e2bcf26`)

| ID | Score | Pri | Item | Source Proposals | Owner | Status | Notes |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- |
| **R2-OCR-LANGS** | **10** | P2 | Configurable Vision OCR Languages (`ocrKey` v1 compat), Blank/Sideways Hint & Smart Tagging | `IMG-5`, `PROD-6` (Part 3) | `@r2-ocr-langs` | `merged` | Shipped in `ab9de65` -> `e2bcf26`. |
| **R2-SEARCH-HIGHLIGHT** | **10** | P2 | In-Document OCR Word Highlight Overlay, Page Undo/Redo & Search Filter Chips + Recent Searches | `PROD-2` (Part 2), `PROD-7` (Part 2) | `@r2-search-highlight` | `merged` | Shipped in `f432993` -> `e2bcf26`. |
| **R2-SETTINGS-BACKUP-UX** | **9** | P2 | Modular Settings Split (`1237->481` lines), Storage Breakdown, Last-Backup Badge, Restore Confirm & OCR Picker | `QA-6`, `PROD-5` (UI), `IMG-5` (UI) | `@r2-settings-backup-ux` | `merged` | Shipped in `2bf8c88` -> `e2bcf26`. |
| **R2-A11Y-PERF-QA** | **9** | P2 | Lock-Guarded VoiceOver Announcements, Shared Reduce-Motion (`PinPad`) & Word `.docx` Table Reconstruction | `IOS-5`, `DES-5` (core), `Seed #13` | `@r2-a11y-perf-qa` | `merged` | Shipped in `ed613c4` -> `e2bcf26`. |
| **R1-REFLECT** | **-** | P1 | Round 1 Reflection Docs Sync & G10 Compliance | - | `@scribe` | `merged` | Shipped in `c3d97f3` -> `e2bcf26`. |

---

## 3. Round 3 Shipped Slices (`swarm/integration @ 4796a5e`)

| ID | Score | Pri | Item | Source Proposals | Owner | Status | Notes |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- |
| **R3-SEC-BACKUP-DOCX** | **12** | P0 | Reversible SQLite Redaction Scrubbing, `recentSearches` `WHEN_UNLOCKED`, Backup Non-Default OCR Langs, Lone Surrogates & `pdfTextExtractor` Split | `SEC2-1`, `SEC2-2` (pt1), `SEC2-3`, `IMG2-4` (pt1) | `@r3-sec-backup-docx` | `merged` | Shipped in `efa906f` -> `4796a5e`. |
| **R3-SAFELOG-SWEEP** | **11** | P0 | 100% `safeWarn`/`safeError` Enforcement Across `src/` & `app/` + Static Regression Gate | `SEC2-2` | `@r3-safelog-sweep` | `merged` | Shipped in `02bf1ee` -> `4796a5e`. |
| **R3-ANNOTATIONS-EXPORT** | **10** | P1 | `SignatureAnnotationModal` Modularization (`1134->463`L), Collision-Free IDs, Dynamic Aspect Ratio, 44pt Targets & Wrapping Mail Chips | `IMG2-4` (pt2), `SEC2-3` (IDs), `SEC2-4` (JS), `DES2-1..3` | `@r3-annotations-export` | `merged` | Shipped in `5947a3a` -> `4796a5e`. |
| **R3-IMAGING-VIEWER** | **10** | P1 | Zero-Decode `blankAndOrientation` Banner, Cancellable 50-Page PDF Import, Viewer Scrim/`findBar` & Tools Icon Tiles | `IMG2-1`, `PROD2-2`, `PROD2-3`, `DES2-2..4` | `@r3-imaging-viewer` | `merged` | Shipped in `8b1c6d8` -> `4796a5e`. |
| **R3-ONBOARDING-SETTINGS** | **10** | P1 | First-Run Onboarding, `"Neu in 2.1.0"`, `'undetermined'` Permission Primer, Custom Smart-Tag Rules & Settings/Search 44pt Polish | `PROD2-1`, `PROD2-4`, `DES2-1..2` | `@r3-onboarding-settings` | `merged` | Shipped in `c311ee4` -> `4796a5e`. |
| **R2-REFLECT** | **-** | P1 | Round 2 Reflection Docs Sync & G10 Compliance | - | `@scribe` | `merged` | Shipped in `5b5579a` -> `1d3ff9e`. |

---

## 4. Round 4 Shipped Slices (`swarm/integration @ dd2440c`)

| ID | Score | Pri | Item | Source Proposals | Owner | Status | Notes |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- |
| **R4-REPO-BACKUP-PERF** | **11** | P0 | Cloned OCR Lang Preservation (`QA3-1`), Batch Backup SQL (`PERF3-2`), `duplicatePage` / `batchUpdatePages` & Smart Filter Queries (`PROD3-3/4`) | `QA3-1`, `PERF3-2`, `PROD3-3`, `PROD3-4` | `@r4-repo-backup-perf` | `merged` | Shipped in `71c4219` -> `3f75f29`. |
| **R4-EXPORT-STEUER** | **11** | P1 | Fast Base64 LUT Codec (`PERF3-1`), Offline DACH `receiptCsv.ts` + Scrubbed Steuer-Paket ZIP (`PROD3-1`) & PDF Watermark Presets / Page Numbers (`PROD3-2`) | `PERF3-1`, `PROD3-1`, `PROD3-2` | `@r4-export-steuer` | `merged` | Shipped in `3cb918e` -> `3f75f29`. |
| **R4-STARTUP-STORAGE** | **11** | P0 | Cold-Launch Onboarding vs URL/QuickAction Guard (`QA3-4`/`IOS3-1`), Import Rollback & `titleAuto` Tag Gate (`QA3-3`), `SkImage.dispose` (`PERF3-3`), Parallel `clearCaches` & `pruneOrphanRenders` (`PERF3-4`) | `QA3-4`, `IOS3-1`, `QA3-3`, `PERF3-3`, `PERF3-4` | `@r4-startup-storage` | `merged` | Shipped in `f26abcf` -> `3f75f29`. |
| **R4-UI-A11Y-CONTRAST** | **10** | P1 | AA `primaryText` Token, `crop.tsx` `getImageSizeAsync` Fix & 44pt Bar (`QA3-2`/`IOS3-2`), `AnnotationCanvas` Rotor (`IOS3-3`) & Debounced `findBar` (`IOS3-4`) | `QA3-2`, `IOS3-2`, `IOS3-3`, `IOS3-4` | `@r4-ui-a11y-contrast` | `merged` | Shipped in `1abcedb` -> `3f75f29`. |
| **R4-POWER-UI** | **10** | P1 | Library `"Steuer-Paket (PDFs + CSV)"` & Smart Views (`Ohne Ordner`, `Ohne Tags`, `Letzte 30 Tage`) + `PageEditorModal` Duplicate / Move-to / Batch Rotate & Filter | `PROD3-1`, `PROD3-3`, `PROD3-4` | `@r4-power-ui` | `merged` | Shipped in `f8601e2` -> `dd2440c`. |
| **R3-REFLECT** | **-** | P1 | Round 3 Reflection Docs Sync & G10 Compliance | - | `@scribe` | `merged` | Shipped in `8615e44` -> `1577943`. |

---

## 5. Round 5 Shipped Slices (`swarm/integration @ d66e754`)

| ID | Score | Pri | Item | Source Proposals | Owner | Status | Notes |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- |
| **R5-EXPORT-STEUER-SEC** | **11** | P0 | Unused 25 KB OCR Credit & BPP Jump (`IMG4-1`), Zero-Base64 Batch ZIP (`IMG4-4`), Error Cleanup & CSV Hardening (`SEC4-1`), `base64ToUint8` Cap (`SEC4-3`) | `IMG4-1`, `IMG4-4`, `SEC4-1`, `SEC4-3` | `@r5-export-steuer-sec` | `merged` | Shipped in `2242859` -> `196a4d6`. |
| **R5-IMAGING-BW-INVOICE** | **11** | P1 | DACH Gross/Split-Line/Digit-Guard `invoiceExtractor` (`IMG4-2`) & Adaptive Otsu `blackAndWhite` (`RENDER_VERSION = 4`, `IMG4-3`) | `IMG4-2`, `IMG4-3` | `@r5-imaging-bw-invoice` | `merged` | Shipped in `8237ea2` -> `d66e754`. |
| **R5-REPO-STORAGE-INPUT** | **10** | P0 | `pruneOrphanRenders` Epoch/Clock-Skew Guard, 500-ID `batchUpdatePages` & `duplicatePage` `trackPageWrite` (`SEC4-2`), Strict `parsePageNumberInput` (`SEC4-3`) | `SEC4-2`, `SEC4-3` | `@r5-repo-storage-input` | `merged` | Shipped in `23cfb8c` -> `ef137b0`. |
| **R5-STORE-SYNC** | **10** | P1 | G10 Sync `docs/store/{review-notes,app-store-metadata}.md` with `2.1.0` & `__DEV__`-Only Mock Pro | `SEC4-4` | `@scribe` | `merged` | Shipped in `ea24a61` -> `168d23e`. |
| **R4-REFLECT** | **-** | P1 | Round 4 Reflection Docs Sync & G10 Compliance | - | `@scribe` | `merged` | Shipped in `e6c2adc` -> `f2e4884`. |

---

## 6. Deferred / Dropped Proposals (with Technical Rationale)

| Proposal | Title | Rationale |
| :--- | :--- | :--- |
| **PERF-1 / IMG2-2** | SQLite FTS5 `trigram` Search Migration | **Deferred (D4):** Live Node v24 benchmark proved FTS5 `trigram` is 2.4x slower (`43.056 ms` vs `17.832 ms` `LIKE`) on common 5k-hit German infixes and returns 0 hits for 1–2 char queries. |
| **IMG2-3** | Embedded Subset Unicode OFL Font in `pdfTextLayer.ts` | **Deferred (D5):** WinAnsi covers 100% of German/Western European text at 0 KB; embedding `@pdf-lib/fontkit` + `.ttf` bloats every PDF by ~110–140 KB against the `<= 2 MB` mail budget. |
| **SEC2-4** (Swift) | Explicit AES Key Length in `ScanFlowOcrModule.swift` | **Deferred (D6 / G7):** Swift cannot be compiled locally on Windows; logged in `docs/NEEDS_USER.md` #3 as an optional isolated CI branch (`swarm/native-pdf-aes`). |
| **DES-5** (Reanimated) | Reanimated Swipe Gestures & Shared Element Transitions | **Deferred pending headless test mock verification:** Safe Reduce-Motion core shipped in `R2-A11Y-PERF-QA`; full Reanimated gesture handlers deferred to avoid Jest flakiness. |
| **PERF-4** (partial) | Fixed `getItemLayout` for Library Grid | **Dropped:** Document cards have variable dynamic heights (OCR snippets, tag chips, Dynamic Type). Retained `React.memo` and window tuning instead. |
