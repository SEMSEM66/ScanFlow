# ScanFlow 📄✨

**ScanFlow** is a modern, privacy-first, offline-only iOS document scanner app built with **Expo**, **React Native**, **TypeScript (Strict)**, and **expo-router**.

Designed as a clean, ad-free alternative to apps like CamScanner, ScanFlow processes and stores all documents locally on your device with zero telemetry, zero accounts, and no forced watermarks.

---

## 📱 Features

### Phase 1 MVP
- **📚 Document Library:** 2-column grid and list views, instant search, folder-based categorization, date and page count badges. Reloads automatically when you return to it.
- **📷 Camera Scanner:** Multi-page capture, flash controls, framing guides, and gallery import. *(Since v1.3.0 the iOS document scanner is the default – see Phase B below; this own camera remains as an option/fallback with manual capture.)*
- **🔒 Privacy & Security:** Face ID / Touch ID / Passcode app lock (`expo-local-authentication` + `expo-secure-store`), ScanFlow PIN, app-switcher blur. *(Rebuilt in v1.4.0 – see below.)*
- **🌐 Localization:** German (default) and English.
- **🌙 Theming:** Warm Ivory light mode and OLED dark mode.

### Phase A – "Real scanned PDF" look (v1.2.0)
- **🔍 Automatic page detection** after capture/import (pure TypeScript, ≤ 400 px analysis copy). Falls back to the full image if no page is found.
- **✂️ Real perspective correction:** 4 draggable corners with magnifier loupe, *Erkennen* / *Ganzes Bild* / *Zurücksetzen*, validation (convex, min. area). The page is de-warped on the GPU with Skia – no more bounding-box crop.
- **📄 Page formats:** Auto (snaps to A4/Letter when the aspect is within 4 %), A4, Letter. Exact PDF page sizes, no white margins.
- **🎨 7 scan filters:** Original, Auto (default), Magic Color, Schatten entfernen, Aufhellen, Graustufen, Schwarzweiß – white paper, dark text, shadow/gradient removal, removal of the table border.
- **🎚️ Adjustments:** brightness, contrast, sharpness, denoise – per page or "apply to all".
- **♻️ Non-destructive editing:** the original photo is never changed; crop, rotation, filter and adjustments are stored per page and rendered on demand (preview, thumbnails, export use the same renderer).
- **📑 Page editor fixes:** add pages (camera or library) to the *same* document, retake replaces the page in place, reorder is persisted, delete removes the page and its files.
- **📤 PDF export with pdf-lib:** 150 / 200 / 300 dpi, quality Klein / Standard / Hoch with size estimate, title metadata, optional watermark, progress indicator. Rendered from the full-resolution original.

### Phase B – Live scanner like CamScanner (v1.3.0)
- **🟦 iOS document scanner (default):** tap **+** → the detected page is highlighted live in the camera image (iOS draws it in blue, CamScanner in green), **automatic capture** when the page is steady (or manual shutter), several pages in a row with a thumbnail counter, corner adjustment and perspective correction – Apple's VisionKit scanner (as in Notes / Files), opened via `expo-camera`. *Sichern* stores all pages and opens the document with the white scan look (filter *Auto*).
- **➕ "Weitere Seiten hinzufügen"** in the document screen; *Seite hinzufügen* offers *Aus Fotomediathek* / *Dokument scannen*; *retake* in the page editor replaces the page (extra scanned pages are inserted right after it).
- **🖼️ Photo import** from the Documents tab (header button and empty state), multi-select in selection order, with automatic edge detection; a banner points to pages without a detected edge → *Ecken setzen*.
- **⚙️ Settings → Scanner:** *iOS-Scanner* (default) or *ScanFlow-Kamera* (own camera, manual capture, edges detected after capture). If the iOS scanner is unavailable or cannot open, ScanFlow falls back to its own camera.
- **🔍 Detector v2** for photo import and the own camera: line-based (oriented Hough + two-stage scoring); handles header bars, printed frames near the edge and sheets lying on a larger light object much better than v1.

### Security hardening (v1.4.0)
- **🔐 App lock without loops or resets:** locks only when ScanFlow was really in the background (*Sperren nach* Sofort / 1 Min. / 5 Min.) – Face ID, Control Center or a system alert no longer relock it. Exactly one Face ID prompt per return; your open screen (crop, editor, scanner) is still there after unlocking.
- **🛡️ Never opens without a check:** Face ID / Touch ID, otherwise the device passcode or the ScanFlow PIN. The lock screen covers everything, including sheets, the share sheet and the iOS scanner.
- **🔢 ScanFlow PIN:** 6 digits (or 4), obvious PINs rejected, stored salted with PBKDF2-HMAC-SHA256 in the Keychain (this device only). With a PIN, the iPhone passcode alone does not open ScanFlow. *Einrichten / Ändern / Entfernen* in Settings; PINs from older versions keep working.
- **⏳ Attempt limit that survives restarts:** 5 wrong PINs → 30 s, then 1 min, 5 min, 15 min.
- **🙈 Privacy:** *App-Vorschau verbergen* (blur in the app switcher, default on), *Screenshot-Schutz* (screenshots and recordings stay black; notice only while it is on), exported PDFs/JPGs are deleted as soon as the share sheet closes.
- **🌐** Lock screen, PIN dialog and security settings in German and English.

### Phase C – Text recognition & searchable PDF (v1.5.0, installed app only)
- **🔤 Automatic text recognition** with Apple Vision, fully offline: new and changed pages are recognized in the background while ScanFlow is open (German and English, open document first).
- **🔎 Search titles and text:** the library search also finds words on the pages – ignoring case, umlauts and ß, with a short excerpt of the hit under the document.
- **📋 Text kopieren:** recognized text page by page – select, copy a page, *Alles kopieren*, share.
- **📄 Searchable PDFs:** an invisible text layer lies exactly over the words of the page image, so the PDF can be searched and the text copied in Files, Preview or Acrobat.
- **⚙️ Settings → Texterkennung:** on/off with progress; when turning it off, keep or delete the recognized text.
- Needs the IPA build (local native module `modules/scanflow-ocr`); in Expo Go the app works as before without text recognition.

### Native iOS interface (v1.7.0)
- **Native sheets and menus:** export, text, folder selection and adjustments use iOS form sheets; page overview, PIN setup and scan review use page sheets. Actions and naming use system menus and prompts.
- **Native navigation:** *Dokumente*, *Scannen*, *Werkzeuge*, *Einstellungen*. Scannen opens the scanner without switching tabs. Search across all folders is available from the library menu.
- Continuous corners, SF Symbols and native segmented controls keep the interface consistent in light and dark mode. Test the native UI and share flow on an iPhone.

### Word Conversion & Polish (v1.8.0)
- **📄 Convert to Word (`.docx`):** convert any external PDF or ScanFlow document into an editable `.docx` file with reconstructed headings, paragraphs, multi-column tab stops and page breaks, 100 % offline on your iPhone (`verified by tests` in `__tests__/docx.test.ts`; device flow `UNVERIFIED (needs iPhone)`).
- **🔎 Normalized title search:** case- and umlaut/ß-insensitive search across both document titles and recognized OCR text (`verified by tests` in `__tests__/textSearch.test.ts`).

### Phase V2 – PDF Toolkit & Foundations (v1.9.0, M0 + M1)
- **📥 PDF & Image Import ("Open in ScanFlow"):** import PDFs and images from the Files app (*Dokumente → … → PDF oder Bilder importieren*, *Werkzeuge*, or *Teilen → ScanFlow* in Files/Mail). PDF pages are rasterized serially at 200 dpi via Apple PDFKit (`getPdfInfoAsync`, `renderPdfPageAsync` in `modules/scanflow-ocr`) and queued for background OCR (`verified by tests` in `__tests__/pdfToolkit.test.ts`; native PDFKit execution `UNVERIFIED (needs iPhone)`).
- **☑️ Library Multi-Select & Batch ZIP Export:** select multiple documents to move to a folder, merge into one document, delete, or export together as a single `.zip` archive (`verified by tests` in `__tests__/documentOperations.test.ts`; share sheet `UNVERIFIED (needs iPhone)`).
- **✂️ Merge, Split & Extract Pages:** merge multiple documents from the Library, or open the page overview (`1 / N`) to select pages and extract them into a new document (*Extrahieren*) or split a document at page *N* (*Ab Seite N teilen*), preserving non-destructive edits and OCR text (`verified by tests` in `__tests__/documentOperations.test.ts`).
- **🔐 Password-Protected PDF Export:** encrypt exported PDFs with a user/owner password via Apple PDFKit (`encryptPdfAsync`), verified after writing (`isEncrypted && isLocked`) with automatic deletion of the unencrypted temporary file (`verified by tests` for validation; native PDFKit encryption `UNVERIFIED (needs iPhone)`).

### Phase V2 – Capture Modes & Marking (v1.10.0, M2)
- **🪪 ID-Card Mode (Front & Back on One A4 Page):** guided front/back capture with automatic ID-1 aspect ratio crop (`85.6 × 54 mm`) and true 1:1 physical scale placement on one A4 page (`210 × 297 mm`), plus an optional diagonal purpose watermark (e.g. *"Kopie – nur für Bankkonto, 06.11.2026"*) (`verified by tests` in `__tests__/annotationsAndIdCard.test.ts`; camera capture `UNVERIFIED (needs iPhone)`).
- **🔳 QR, Barcode & EPC/GiroCode Scanner:** scan QR codes and barcodes in *Werkzeuge*. Displays the raw value and type with copy actions, never auto-opens URLs (prompts with full URL first), and parses SEPA EPC/GiroCode (`BCD` payload) into recipient, IBAN, BIC, EUR amount, and reference with individual copy buttons. Optional local scan history is **off by default** (`verified by tests` in `__tests__/barcode.test.ts`; camera scanning `UNVERIFIED (needs iPhone)`).
- **✍️ Visual Signatures & Page Annotations:** non-destructive annotation layer per page (schema v4, `RENDER_VERSION = 2`) supporting visual signatures (*Unterschrift einfügen* – drawn on a smoothed Skia canvas or extracted from a photographed paper signature via adaptive luminance thresholding), text boxes, date stamps, pen, and highlighter. Rendered by `PageRenderer` after filters so preview, thumbnails, and PDF/JPG exports match, while excluded from the OCR render (`verified by tests` in `__tests__/annotationsAndIdCard.test.ts` and `__tests__/migrations.test.ts`; note: visual signature only, not a qualified electronic signature / QES).

### Phase V2 – Organization & Automation (v1.11.0, M3)
- **🗑️ 30-Day Trash (*Zuletzt gelöscht*):** soft-delete protection for deleted documents (schema v5). View remaining days, restore with one tap, or permanently purge. Auto-purges expired items older than 30 days on app launch (`verified by tests` in `__tests__/organization.test.ts` and `__tests__/migrations.test.ts`).
- **⭐ Favorites & Tags:** pin important documents to the top of your Library across all sort modes. Organize documents with custom color-coded tags and filter or search by tags directly in Library search (`verified by tests` in `__tests__/organization.test.ts`).
- **🏷️ Deterministic Smart Naming:** customizable template engine (`{date}`, `{time}`, `{folder}`, `{firstLine}`, `{counter}`) with deterministic regex parsing for German and ISO dates. Automatically updates auto-generated titles after page 1 OCR without ever overwriting user-edited titles (`verified by tests` in `__tests__/organization.test.ts`).
- **💾 Full-Library ZIP Backup & Restore:** export your entire library (documents, folders, pages with non-destructive crop/filter/annotation states, and vector signatures) as an open standard ZIP archive via the iOS Files picker (`manifest.json` + images). Restore anywhere on device with duplicate resolution and zero network dependency (`verified by tests` in `__tests__/backupManifest.test.ts`; share sheet & document picker `UNVERIFIED (needs iPhone)`).

### Phase V2 – iOS Integration & Polish (v1.12.0, M4)
- **📳 Haptic Feedback:** tactile physical feedback on filter selection, crop corner snapping/locking, PIN key entry, shake error on wrong PIN, and scan save confirmation, with automatic suppression when iOS *Bewegung reduzieren* (Reduce Motion) is active (`src/utils/haptics.ts`, `expo-haptics`).
- **♿ Accessibility & WCAG AA Contrast:** all UI colors verified for WCAG 2.1 AA compliance (up to 18.4:1 contrast ratio) in light and dark mode, 44 × 44 pt minimum hit targets across all buttons and controls, and full VoiceOver accessibility labels/hints (`verified by tests` in `__tests__/contrast.test.ts`).
- **⚡ Home Screen Quick Actions:** 3D Touch / Haptic Touch quick actions on the ScanFlow home screen icon to instantly trigger *Dokument scannen* or *Suchen* (`expo-quick-actions`, safe fallback in Expo Go).

### Phase V2 – Monetization & StoreKit 2 (v1.13.0, M5)
- **💎 100% On-Device StoreKit 2:** native In-App Purchases and auto-renewable subscriptions processed directly between your iPhone and Apple using Swift StoreKit 2 (`Product`, `Transaction`). Zero third-party analytics SDKs, zero user tracking, and no external accounts (`docs/MONETIZATION.md`).
- **🛡️ Free vs. Pro Entitlements:** unlimited scanning, filters, folders, basic PDF/JPG export, App Lock, 30-day Trash, and QR/GiroCode scanning are **forever free**. Pro unlocks Apple Vision OCR, Word conversion, PDF import/merge/split, password protection, ID-card mode, signatures/annotations, smart naming, batch ZIP, and full backup.
- **✈️ Offline Keychain Entitlements:** purchased Pro entitlements are securely cached in Keychain (`scanflow_pro_entitlement`), guaranteeing full Pro access on flights or offline without network checks (`verified by tests` in `__tests__/monetization.test.ts`).
- **⭐ Fair App Store Review Trigger:** automatically asks for an App Store rating after your 3rd successful document export (`expo-store-review`), rate-limited to once per version.

### Phase V2 – Compliance, Legal & Store Package (v2.0.0, M6 & M7)
- **📋 Apple Privacy Manifest (`PrivacyInfo.xcprivacy`):** full compliance with Apple's spring 2024 privacy mandate (`NSPrivacyTracking: false`, zero tracking domains, zero collected data types, and documented required reason API codes).
- **🔒 Zero-Network Quality Gate:** automated CI quality gate (`npm run check:network`) verifying 0 network calls and 0 telemetry SDKs across all 154 application source files.
- **⚖️ In-App Legal Readers:** native offline viewers for Privacy Policy, Terms of Service (EULA), and Open Source Licenses under *Einstellungen → Über*.
- **📦 Complete Store Submission Package (`docs/store/`):** localized German and English metadata, descriptions, keywords, review notes, age rating declaration (4+), and EAR Category 5 exemption documentation for `ITSAppUsesNonExemptEncryption = false`.
- **🚀 Dual Distribution Guide (`docs/RELEASING.md`):** step-by-step instructions for publishing via EAS Build + EAS Submit (primary) or signed GitHub Actions macOS runner.

### Continuous Improvement (v2.1.0, `swarm/integration` Rounds 1–5)
- **🛡️ Security & Sandbox Hardening:** `pathGuard.ts` traversal/`%2e%2e`/`#fragment`/empty-root fail-closed checks, `safeLog.ts` G1 log redaction (100% `safeWarn`/`safeError` enforcement across `src/` & `app/` via static test), App Lock guards on Quick Actions and incoming URLs, owner auth on sensitive Settings changes, Keychain v3 migration, and `ExportService`/`zip.ts`/`receiptCsv.ts`/`pruneOrphanRenders` hardening (`verified by tests`; device checks `UNVERIFIED (needs iPhone)`).
- **🖍️ Irreversible Redaction, OCR Languages & DACH Steuer-Paket:** `'redaction'` annotation (`RENDER_VERSION = 4` with adaptive Otsu `blackAndWhite` thresholding) with opaque pixel burn-in + geometric & SQLite-search OCR scrubbing (`src/ocr/redaction.ts`, reversible `lines` per G3), configurable Apple Vision OCR languages with v1 `ocrKey` compat, zero-extra-decode `blankAndOrientation.ts` 1-tap review banner, deterministic + custom bounded auto-tags (max 20 rules), Mod-97 IBAN/gross-total/digit-guarded invoice field extraction (Pro `ocr_search`), and offline `"Steuer-Paket (PDFs + CSV)"` batch ZIP export (`src/utils/receiptCsv.ts`, Pro `batch_export`).
- **🔎 In-Document OCR Find/Highlight, Page Editor Power Actions & Word Tables:** `src/ocr/highlight.ts` yellow word highlights in `app/document/[id].tsx`, per-page `UndoStack` wired for edits, `"Duplizieren"`, `"Verschieben nach…"` (strict integer input), and batch `"90° drehen"` / filter in `PageEditorModal`, global search filter chips + smart Library views (`"Ohne Ordner"`, `"Ohne Tags"`, `"Letzte 30 Tage"`) + clearable recent searches (`src/utils/recentSearches.ts`), and OpenXML `<w:tbl>` table reconstruction with lone-surrogate sanitization in `docxBuilder.ts` (`verified by tests`; device UI `UNVERIFIED (needs iPhone)`).
- **📧 Mail-Size PDF Presets, Watermarks, Page Numbers & Expanded Formats:** `≤ 2 MB` / `≤ 5 MB` / `≤ 10 MB` wrapping export presets (with unused OCR reserve credit & BPP fast convergence), custom watermark presets (`VERTRAULICH`, `KOPIE`, `ENTWURF`, `BEZAHLT`) + bottom-right page numbers (`1 / N` / `Seite 1 von N`), page-range export, cancellable multi-page PDF import (`AbortSignal`, zero orphan files), pre-share editable filenames, A5/A3/Legal page formats, modularized `src/imaging/edge/` (-28% to -37% edge-detection latency), and ID-card DACH purpose watermark presets (`verified by tests`; device flows `UNVERIFIED (needs iPhone)`).
- **💾 Backup Manifest v2, Performance & WCAG AA Contrast:** trash-, OCR-language-, and duplicate-page-resilient backup/restore with N+1-free batch SQL + atomic rollback + 300 ms Restore Confirmation Alert, fast LUT Base64 codec in `zip.ts`, `SkImage.dispose()` + `pruneOrphanRenders()`, First-Run Onboarding + `"Neu in 2.1.0"` + `'undetermined'` Permission Primer, decomposed Settings (`481` lines) & `SignatureAnnotationModal` (`463` lines), calibrated Light/Dark WCAG AA tokens (`primaryText`, `>= 4.5:1`), 44 pt hit targets, VoiceOver coverage, and `571 passed, 0 skipped across 58/58 suites` (`npm test`).

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the scan flow, the pipeline, the app lock, the text recognition, the PDF toolkit and the native sheets, and [`docs/ROADMAP.md`](docs/ROADMAP.md) for the phases.

### Known limitations
- ScanFlow's *own* camera has no live edge overlay / auto-capture (Expo Go offers no camera frame processing); live detection comes from the iOS scanner.
- The language of the iOS scanner's buttons follows the app's localizations: German/English in the IPA build; in Expo Go it depends on Expo Go (may be English).
- Photo import / own camera detection: if the sheet lies in a clear sleeve or the page is cut off by the image frame, the detected outline can be wrong (e.g. include the sleeve) – check the corners in *Zuschneiden*. In the iOS scanner the outline is visible live before capture and the corners can be adjusted before saving.
- Text recognition, searchable PDF, PDF file import, and password-protected PDF export require the installed app (IPA, `modules/scanflow-ocr`), not Expo Go. In Expo Go the app runs without crashing and shows a clear hint when those features are invoked.
- Text recognition runs only while ScanFlow is open; an existing library is recognized gradually. Letters outside Western European languages are replaced in the invisible PDF text (the page image is unchanged); handwriting is recognized poorly.
- JPG export exports the current page only.
- **The app lock protects the app's screens, not the files.** ScanFlow does not encrypt its database and page images itself (not possible in Expo Go); iOS Data Protection encrypts them when a **device passcode** is set. Deleted files are removed immediately, but flash storage cannot be wiped securely by an app.
- iPhone / iCloud backups include your documents like any other app data (the PIN and lock settings are not restored to another device).
- An alert that appears while ScanFlow is locked (e.g. an import error) can show its text above the lock screen.
- Older (v1) pages keep their already-baked filter; they are migrated to the filter *Original* and can be re-edited from there.

---

## 🛠️ Tech Stack & Constraints

- **Framework:** Expo (Latest Stable SDK) with `expo-router`
- **Language:** TypeScript (`"strict": true`)
- **Storage:** `expo-sqlite` (relational metadata) + `expo-file-system` (document scans & PDFs)
- **Imaging:** `@shopify/react-native-skia` (GPU warp + enhancement shaders, included in Expo Go) + pure TypeScript detection
- **Export:** `pdf-lib` (primary, incl. invisible OCR text layer) / `expo-print` (fallback) + `expo-sharing`
- **Text recognition:** Apple Vision via the local Expo module `modules/scanflow-ocr` (IPA build only) + `expo-clipboard`
- **Tests:** Jest (`jest-expo` preset), headless Skia (CanvasKit), `node:sqlite` for migrations
- **Camera & Photos:** `expo-camera` + `expo-image-picker`
- **Security:** `expo-local-authentication` + `expo-secure-store`
- **Host OS:** Windows (PowerShell)
- **Target Device:** Real iPhone running **Expo Go** (development) and the sideloaded **IPA** from GitHub Releases (needed for text recognition)

---

## 🚀 Getting Started

### Prerequisites
- Node.js >= 22.13 (Expo SDK 58 requirement, G9; built-in `node:sqlite` used for migrations)
- npm
- iPhone with the **Expo Go** app installed from the App Store

### Installation
```powershell
# Install project dependencies
npm install
```

### Running on iPhone via Expo Go
```powershell
# Check that all Expo packages match the SDK
npx expo install --check

# Start Metro bundler (LAN mode)
npx expo start

# If your iPhone cannot connect over local Wi-Fi, run with tunnel:
npx expo start --tunnel
```

Scan the printed QR code with your iPhone's **Camera** app to open ScanFlow in **Expo Go**.

### Quality checks
```powershell
npx tsc --noEmit
npm run lint
npm run check:corners    # verifies theme corner tokens and absence of direct borderRadius
npm run check:network    # verifies 0 network APIs and 0 trackers across src, app, modules
npm test                 # all tests, incl. GPU renderer tests (~3–4 min)
npm run test:imaging     # fast subset: geometry, detection, page state, PDF, migrations, annotations
npm run test:security    # fast subset: hashes, PIN, attempt limit, lock policy, AuthService, export cleanup
npm run test:ocr         # fast subset: OCR text helpers, queue, PDF text layer, search SQL, docx, migrations
npm run test:toolkit     # fast subset: entitlements, i18n parity, document operations, PDF toolkit, barcode
npm run test:org         # fast subset: organization (trash/favorites/tags/naming), backup manifest, migrations
```

Optional: write before/after sample images (synthetic photo → all filters) and a sample PDF for visual review:
```powershell
$env:SCANFLOW_SAMPLES_DIR = ".tmp\samples"
npx jest __tests__/samples.test.ts
Remove-Item Env:SCANFLOW_SAMPLES_DIR
```

Optional: run the Python prototype (needs `numpy`, `opencv-python-headless`, `Pillow`):
```powershell
python tools/prototype/enhance_prototype.py --out .tmp/prototype
```

---

## 📁 Project Structure

```text
ScanFlow/
├── app/                      # expo-router file-based routing
│   ├── (tabs)/               # Tabs: (library) Dokumente, (tools) Werkzeuge, (settings) Einstellungen + central scan action
│   ├── document/[id].tsx     # Document editor: filters, adjustments, pages, export
│   ├── scan.tsx              # ScanFlow camera (setting / fallback): new doc, add page, retake
│   ├── crop.tsx              # 4-corner crop with Skia overlay, loupe, page format
│   ├── search.tsx            # Global library & OCR text search
│   ├── sheets/               # Native-first modals (export, page editor, actions, trash, tags, id card, QR, paywall, legal)
│   └── _layout.tsx           # Root layout, theme, i18n & app lock
├── src/
│   ├── components/           # Reusable UI components matching /design (+ ScannerProvider: scan entry)
│   ├── db/                   # SQLite schema, migrations (user_version v1–v5), client
│   ├── docx/                 # Pure TS: Word document generation (.docx) from OCR text
│   ├── entitlements/         # Pure TS: feature gating & StoreKit 2 entitlement model
│   ├── imaging/              # Pure TS imaging: geometry, edge/ (4-stage detection), filters, SkSL shaders, renderer, PDF, annotations
│   ├── ocr/                  # Pure TS OCR: text/search helpers, redaction scrubbing, Vision conversion, PDF text layer, queue
│   ├── security/             # Pure TS: SHA-256/PBKDF2, PIN records, attempt limit, lock policy, pathGuard
│   ├── services/             # Repositories, storage, image pipeline, render, export, auth, privacy, backup, monetization
│   ├── theme/                # Design tokens, corner tokens, WCAG AA colors & theme context
│   ├── tools/                # Pure TS: barcode / EPC QR parser, smart naming templates
│   ├── types/                # TypeScript domain types
│   ├── utils/                # General helpers (haptics, safeLog, invoiceExtractor, undoStack, backupManifest)
│   └── i18n/                 # Translations (German & English)
├── modules/scanflow-ocr/     # Local Expo module (Swift): Apple Vision + PDFKit + StoreKit 2 (IPA build only)
├── __tests__/                # Jest tests (+ helpers for headless Skia & synthetic photos)
├── tools/prototype/          # Python/OpenCV prototype of the enhancement algorithm (not bundled)
├── tools/store-screenshots/  # App Store screenshot generation tooling
├── design/                   # UI design screenshots
├── docs/                     # Documentation, specs, Swarm Charter, release notes
├── scripts/                  # postinstall patch, check-corners, check-network
├── AGENTS.md                 # Persistent agent development rules
└── CHANGELOG.md              # Release history
```

---

## 📜 License
Private & Proprietary.
