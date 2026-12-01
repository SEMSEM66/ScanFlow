# Decision Log

Every ambiguity resolved by the Decision Rule (`docs/SWARM_CHARTER.md` section 2.2) is recorded here. Newest at the bottom.

## Format
### D<n> - <title> (<date>, <author>)
- **What:** the decision.
- **Alternatives:** options considered.
- **Why:** reasoning against the Decision Rule (allowed by guardrails, most private/offline, smallest and reversible, closest to existing patterns, best for users).
- **How to undo:** exact steps.

## Log

### D1 - Retain `cross-spawn@7.0.6` in `package-lock.json` (2026-11-29, @integrator)
- **What:** When regenerating `package-lock.json` to resolve the missing `typescript@5.9.3` dependency for `npm ci` (Defect D1), keep transitive dependency `cross-spawn` at `7.0.6` rather than bumping to `7.1.1`.
- **Alternatives:**
  1. Allow `npm install` to upgrade `cross-spawn` to `7.1.1`.
  2. Add an explicit override in `package.json`.
- **Why:** `cross-spawn@7.1.1` quotes `"npx"` on Windows `cmd.exe`, corrupting `%~dp0` inside `npx.cmd` and breaking `npm run lint` (`expo lint`). Retaining `7.0.6` maintains green gates on Windows host OS while allowing clean `npm ci`.
- **How to undo:** Run `npm install cross-spawn@7.1.1 --package-lock-only` if upstream fixes Windows `%~dp0` command quoting.

### D2 - Round 1 Multi-Worker Plan & Model Allocation (2026-11-29, @coordinator)
- **What:** Partition Round 1 implementation into 7 parallel, strictly disjoint feature branches based on `swarm/integration @ 5c307d8`, assigning build workers to lightweight quota models and review/coordination to high-capability models.
- **Alternatives:**
  1. Monolithic sequential implementation on one branch.
  2. Running all workers on flagship models (rapid quota exhaustion).
- **Why:** Maximizes development velocity while respecting API quota limits; clean module boundaries eliminate Git merge collisions.
- **How to undo:** Revert any individual feature branch merge using `git revert -m 1 <sha>` on `swarm/integration`.

### D3 - Round 1 Entitlement Boundaries (2026-11-29, @coordinator)
- **What:** Classify new Round 1 features into Free and Pro tiers:
  - **Free (`FREE_FEATURES`):**
    - Non-destructive and export-burned Redaction (`'redaction'` in `src/imaging/annotations.ts`).
    - Mail-size target presets (`≤ 2 MB`, `≤ 5 MB`, `≤ 10 MB`) and page-range export in `ExportModal`.
    - Custom pre-export filename editing.
    - Expanded page formats (A5, A3, Legal).
  - **Pro (`PRO_FEATURES`):**
    - DACH Structured Invoice Field Extraction (IBAN, amounts, due dates, invoice numbers) gated under existing `ocr_search` entitlement.
- **Alternatives:**
  1. Gate Redaction and Mail-size presets behind Pro paywall.
  2. Make Invoice parsing free.
- **Why:** Privacy redaction and core export scaling are non-negotiable data privacy and usability rights under Definition of Done #3. Gating them would contradict ScanFlow's privacy promise. Conversely, structured invoice parsing is an advanced automated utility naturally attached to Pro OCR capabilities.
- **How to undo:** Move feature keys between `FREE_FEATURES` and `PRO_FEATURES` in `src/entitlements/index.ts`.

### D4 - Defer SQLite FTS5 `trigram` Search Migration (`IMG2-2`, 2026-12-01, @coordinator)
- **What:** Keep `LIKE` with diacritic/umlaut folding (`src/db/textSearch.ts`) instead of migrating `page_text` to SQLite FTS5 `tokenize='trigram'` in v2.1.0.
- **Alternatives:** Migrate to FTS5 `trigram` with Schema v6 triggers.
- **Why:** Live Node v24.19.0 `DatabaseSync` benchmark (`#136`) proved FTS5 `trigram` is **2.4x slower** on common 5,000-hit German infix queries (`43.056 ms` vs `17.832 ms` `LIKE`), returns 0 hits for 1–2 char queries (`"AB"`, `"EU"`), doubles `page_text` storage, and requires Schema v6 + triggers while iOS `expo-sqlite` `trigram` support is `UNVERIFIED (needs iPhone)`.
- **How to undo:** Add a transactional Schema v6 FTS5 migration in `src/db/migrations.ts` when library scale exceeds 10k+ pages and `trigram` is verified on iPhone.

### D5 - Defer Embedded Subset Unicode OFL Font in `pdfTextLayer.ts` (`IMG2-3`, 2026-12-01, @coordinator)
- **What:** Retain zero-overhead `StandardFonts.Helvetica` + `sanitizeWinAnsi` in `src/ocr/pdfTextLayer.ts` for DACH-first v2.1.0, deferring `@pdf-lib/fontkit` + subsetted OFL `NotoSans`.
- **Alternatives:** Bundle `@pdf-lib/fontkit` (~250 KB JS dep) and a ~110–140 KB `.ttf` font embedded into every exported PDF.
- **Why:** WinAnsi already covers 100% of German (`äöüßẞ€–„“`) and Western European characters with 0 KB font overhead, whereas `pdf-lib` embeds the full `.ttf` bytes into every 1-page PDF (~110–140 KB bloat), competing directly with `<= 2 MB` mail-size presets.
- **How to undo:** Install `@pdf-lib/fontkit` (with `@sec` G2 review) and embed a subsetted OFL font when adding non-Latin/Eastern-European OCR UI languages.

### D6 - Defer Swift `swarm/native-pdf-aes` CI Compile Spike (`SEC2-4`, 2026-12-01, @coordinator)
- **What:** Defer Swift changes in `modules/scanflow-ocr/ios/ScanFlowOcrModule.swift` (setting `kCGPDFContextEncryptionKeyLength`) to a separate user-triggered CI branch (`docs/NEEDS_USER.md` #3) and keep `swarm/integration` free of Swift edits.
- **Alternatives:** Create `swarm/native-pdf-aes` immediately.
- **Why:** Per Guardrail G7, Swift cannot be compiled locally on Windows and cannot be merged into `swarm/integration` without macOS CI compilation; `docs/NEEDS_USER.md` #3 already documents the optional isolated spike for the owner.
- **How to undo:** Follow `docs/NEEDS_USER.md` #3 to test `swarm/native-pdf-aes` on macOS CI.

### D7 - Reversible SQLite Redaction Architecture (`SEC2-1`, 2026-12-01, @coordinator)
- **What:** Keep raw `page_text.lines` intact in SQLite while computing `page_text.text` and `page_text.search_text` via `redactOcrLines(lines, annotations)` on all 4 write/update paths (`PageTextRepository.save`, `OcrService.saveIfCurrent`, `DocumentRepository.updatePageLocked`, `BackupService.restoreArchive`), and pass redacted text to `SmartNamingService`.
- **Alternatives:** Strip redacted words from `page_text.lines` permanently, or scrub only at export time.
- **Why:** Scrubbing only at export time leaked redacted IBANs/words via Library search, `SNIPPET_SQL`, and auto-naming; stripping `lines` permanently would violate G3 non-destructive editing when a user later removes a redaction box. Recomputing `text`/`search_text` from `lines` + `annotations` preserves `ocrKey`, keeps redactions reversible in-app, and eliminates search/snippet/smart-name leaks (`verified by tests` in `__tests__/textSearch.test.ts`).
- **How to undo:** Revert `reapplyRedactions` / `redactOcrLines` calls in `PageTextRepository.ts` and `DocumentRepository.ts`.