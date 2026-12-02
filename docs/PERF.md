# ScanFlow Performance Baseline (Round 0)

Measured by `@perf` on `swarm/r0-perf` using the offline benchmark runner `tools/bench/run-benchmarks.mjs` (Node v24, zero network).

---

## 1. Headless Skia Page Render Latency (CanvasKit WASM CPU)

> [!NOTE]
> In production on a physical iPhone via React Native Skia, rendering executes on device via Apple Metal shaders on the GPU (`UNVERIFIED (needs iPhone)`).
> The baseline below is `verified by tests` (`tools/bench/run-benchmarks.mjs`), measuring software CanvasKit WebAssembly execution on a single CPU core without GPU acceleration (used for Node test suites and CI pipelines).

| Filter | Target DPI | Pixel Dimensions | Megapixels | Median Latency | Seconds | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **original** | 150 dpi | 1240 × 1754 | 2.17 MP | **19,009 ms** | 19.01 s | Single warp/enhance pass |
| **original** | 200 dpi | 1654 × 2339 | 3.87 MP | **34,254 ms** | 34.25 s | Linear pixel scaling (1.78x pixels) |
| **original** | 300 dpi | 2480 × 3508 | 8.70 MP | **74,114 ms** | 74.11 s | 4.01x pixels vs 150 dpi |
| **auto** | 150 dpi | 1240 × 1754 | 2.17 MP | **21,224 ms** | 21.22 s | Warm median (includes background pass) |
| **auto** | 200 dpi | 1654 × 2339 | 3.87 MP | **69,224 ms** | 69.22 s | Background estimation + enhance |
| **auto** | 300 dpi | 2480 × 3508 | 8.70 MP | **133,163 ms** | 133.16 s | Full 8.7 MP CPU SkSL execution |
| **blackAndWhite** | 150 dpi | 1240 × 1754 | 2.17 MP | **24,613 ms** | 24.61 s | Background pass + mode 3 threshold |
| **blackAndWhite** | 200 dpi | 1654 × 2339 | 3.87 MP | **43,286 ms** | 43.29 s | Full B&W threshold shader pass |
| **blackAndWhite** | 300 dpi | 2480 × 3508 | 8.70 MP | **161,889 ms** | 161.89 s | Heavy threshold + denoise pass |

---

## 2. Edge Detection Latency (`detectDocument`)

Measured on standard synthetic document photo (600 × 800 frame, wood desk background, 0.45 shadow, perspective transform, seeded PRNG):

- **Downscaled input (300 × 400)** *(pipeline standard via `ImagePipelineService.detectOn`)*:
  - Median: **32.09 ms** (min: 25.20 ms, max: 38.83 ms)
  - Accuracy: **100% success** (`detected: true`), corner error < 0.02 (< 2%)
- **Full frame (600 × 800)** *(exercising internal box-downscale)*:
  - Median: **23.44 ms** (min: 18.49 ms, max: 36.70 ms)
  - Accuracy: **100% success** (`detected: true`), corner error < 0.02 (< 2%)

---

## 3. SQLite Search Latency (Current `LIKE` vs Indexed `FTS5`)

Measured on Node v24 `DatabaseSync` with real schema, indexes, realistic German documents (Rechnungen, Verträge, Steuerbescheide, Arztbriefe), and normalized `search_text`.

### Corpus: 1,000 Documents (1,000 pages)

| Query Type | Query Term | Current `LIKE` | Indexed `FTS5` | Speedup | Hits |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Single-word** | `"Rechnung"` | 2.32 ms | **0.12 ms** | **19.5x faster** | 50 hits |
| **Multi-word** | `"Telekom Rechnung"` | 6.28 ms | **0.15 ms** | **42.1x faster** | 50 hits |
| **Tag / Topic** | `"Einkommensteuer"` | 5.83 ms | **0.13 ms** | **43.7x faster** | 50 hits |
| **Non-matching worst-case** | `"nichtvorhandenxyz"` | 10.54 ms | **0.01 ms** | **1,171.2x faster** | 0 hits |

### Corpus: 5,000 Documents (5,000 pages)

| Query Type | Query Term | Current `LIKE` | Indexed `FTS5` | Speedup | Hits |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Single-word** | `"Rechnung"` | 6.98 ms | **0.16 ms** | **43.1x faster** | 50 hits |
| **Multi-word** | `"Telekom Rechnung"` | 10.61 ms | **0.13 ms** | **82.0x faster** | 50 hits |
| **Tag / Topic** | `"Einkommensteuer"` | 10.49 ms | **0.13 ms** | **82.0x faster** | 50 hits |
| **Non-matching worst-case** | `"nichtvorhandenxyz"` | 53.98 ms | **0.03 ms** | **1,573.6x faster** | 0 hits |

*FTS5 Availability Note:* Verified supported in Node v24 `DatabaseSync` (`verified by tests` in `tools/bench/run-benchmarks.mjs`) and explicitly compiled into iOS `expo-sqlite` via `node_modules/expo-sqlite/ios/ExpoSQLite.podspec:43` (`-DSQLITE_ENABLE_FTS5=1`, offline inspected). Real-device iOS runtime FTS5 query execution is `UNVERIFIED (needs iPhone)`.

---

## 4. Cold Launch Startup Work List Static Audit (`app/_layout.tsx`)

1. **SQLite DB & Schema Migrations (`getDatabase()`)**: `openDatabaseAsync("scanflow.db")`, `PRAGMA foreign_keys = ON`, creates tables & indexes, `runMigrations(db)` checks `PRAGMA user_version` v1..v5, seed check on folders. *(Blocking `isReady`)*
2. **Storage Directory Verification (`storageService.initStorageDirectory()`)**: `FileSystem.getInfoAsync(baseDir)` -> `makeDirectoryAsync` if missing. *(Blocking `isReady`, can run in parallel with DB)*
3. **Cache Directory Cleanup (`storageService.clearCaches()`)**: Deletes `exportDir` and `ocrTempDir` leftovers. *(Blocking `isReady`, can run in parallel with DB)*
4. **30-Day Trash Auto-Purge (`documentRepository.purgeExpiredTrash()`)**: Queries expired documents, queries pages, deletes disk files, deletes DB rows in loop. *(Blocking `isReady` — candidate for background deferral)*
5. **Monetization & Keychain Sync (`monetizationService.init()`)**: `SecureStore.getItemAsync` for `KEY_CACHED_PRO` and `KEY_DEV_MOCK`, queries StoreKit 2 native entitlements. *(Blocking `isReady`, can run in parallel with DB)*
6. **Entitlement Mode Flag (`setEntitlementMode(...)`)**: Synchronous in-memory switch (< 1 ms).
7. **Background OCR Kickoff (`ocrService.start()`)**: AppState listener + delayed 2500 ms kick timer (`kick(2500)`). *(Non-blocking, background)*
8. **Module-level Singletons**: `AccessibilityInfo.isReduceMotionEnabled()` in `src/utils/haptics.ts`, `quickActionService.setActions()` and `getInitial()` in `app/_layout.tsx`. *(Non-blocking async listeners)*

---

## 5. Dependency & Bundle Footprint Audit

- **Package count**: 36 production dependencies, 7 devDependencies.
- **Top packages in `node_modules`**:
  1. `expo-camera`: 30.84 MB
  2. `expo-sqlite`: 29.48 MB (includes SQLite 3 source, SQLCipher, sqlite-vec)
  3. `canvaskit-wasm`: 24.34 MB (headless test runner)
  4. `react-native`: 20.34 MB
  5. `pdf-lib`: 18.56 MB in `node_modules` (unminified bundle 1.70 MB, minified 512.8 KB pure JS)
  6. `@shopify/react-native-skia`: 9.63 MB
  7. `expo`: 6.24 MB
  8. `react-native-reanimated`: 4.88 MB
  9. `react-native-screens`: 3.52 MB
  10. `expo-router`: 2.15 MB
- **Native Pods & Local Modules**:
  - Local module: `modules/scanflow-ocr` (Swift: Apple Vision OCR + PDFKit rasterization + StoreKit 2 native bridge)
  - Expo native pods: `ExpoSQLite`, `ExpoCamera`, `ExpoFileSystem`, `ExpoPrint`, `ExpoSecureStore`, `ExpoSharing`, `ExpoLocalAuthentication`, `ExpoHaptics`, `ExpoQuickActions`, `ExpoStoreReview`, `ExpoSymbols`.

---

## 6. Round 1 Measured Gains (`swarm/integration @ abd1af4`)

- **Edge Detection (`r1-edge-formats`, `src/imaging/edge/*`):**
  - Replaced 960 per-frame array allocations and `Float64Array.from().sort()` calls in `evalSide`/`percentile` with per-call reusable scratch `Float32Array`s, preserving `edgeDetection.test.ts` accuracy (< 2% corner error) and stage unit tests (`verified by tests` in `__tests__/edgeDetection.test.ts` and `__tests__/edgeStages.test.ts`).
  - Measured on same machine via `node tools/bench/run-benchmarks.mjs --edge` (verified by `@verifier-2` in `#77`):
    - Downscaled input (`300 × 400`): **126.98 ms → 90.94 ms** (**-28.4%**)
    - Full frame (`600 × 800`): **86.21 ms → 54.29 ms** (**-37.0%**)
- **Cold-Startup Parallelism (`PERF-2`, `app/_layout.tsx`):**
  - `app/_layout.tsx:128-145` now runs `Promise.all([getDatabase(), storageService.initStorageDirectory(), monetizationService.init()])`, awaits `clearCaches()` before incoming URL handling, and defers `purgeExpiredTrash()` until after `setIsReady(true)` (`UNVERIFIED (needs iPhone)` for real cold-launch timing).
- **Search & List Responsiveness (`r1-design-ui`, `r1-backup-repo`):**
  - Added 150 ms trailing typing-only debounce on search inputs (while keeping `useFocusEffect` reload and empty-query reset at 0 ms), eliminating redundant SQLite scans during typing (`UNVERIFIED (needs iPhone)` for frame-rate feel).
  - Wrapped `DocumentCard` in `React.memo` and tuned `FlatList` (`windowSize={7}`, `maxToRenderPerBatch={8}`) without fixed `getItemLayout` (dynamic card height preserved).
  - `DocumentRepository.clonePages` skips redundant `previewUri` copies on merge/duplicate/extract, cutting file copies by ~33% (`verified by tests` in `__tests__/documentRepository.test.ts`).

---

## 7. Round 2 & Round 3 Measured Benchmarks & Zero-Decode Wiring (`swarm/integration @ 4796a5e`)

- **FTS5 `trigram` vs `LIKE` Benchmark (Node v24.19.0 `DatabaseSync`, 5,000 synthetic German documents, `#136`):**
  - Rare 10-hit infix (`"rechnung"`): `FTS5 trigram` **0.101 ms** vs `LIKE` **0.851 ms** (8.4x faster); 0-hit: **0.033 ms** vs **2.219 ms**.
  - Common 5,000-hit infix (`"rechnung"`): `FTS5 trigram` **43.056 ms** vs `LIKE` **17.832 ms** (**2.4x slower** due to trigram posting-list intersection across 5k rows).
  - 1–2 char queries (`"AB"`, `"EU"`): `FTS5 trigram` returns **0 hits** (requires `< 3` char `LIKE` fallback). Result: `PERF-1` FTS5 deferred per `docs/DECISIONS.md` D4.
- **Zero-Extra-Decode `blankAndOrientation` Wiring (`r3-imaging-viewer`, `ImagePipelineService.ts`):**
  - `analyzePageContent()` reuses `detectOn`'s already-decoded 400 px RGBA buffer (when `detect: true`) or the 2-entry `decoded` LRU cache (when `detect: false`), with **0 extra `decodeFile` disk reads** (`verified by tests` in `__tests__/scanImport.test.ts`; on-device latency `UNVERIFIED (needs iPhone)`).

---

## 8. Round 4 Measured Benchmarks & Memory/SQLite Optimizations (`swarm/integration @ dd2440c`)

- **Base64 LUT Codec (`r4-export-steuer`, `src/docx/zip.ts`):**
  - Replaced character-by-character `.replace()` + `indexOf()` scan with a 256-entry `Int16Array` decode LUT and chunked `String.fromCharCode` encode (`CHUNK_SIZE = 16383`), preserving `SEC-4` malformed-padding/non-ASCII rejection (`verified by tests` in `__tests__/docx.test.ts`).
  - Measured on Node v24 for a **10 MB** payload (reported by `@r4-export-steuer` in `#201`):
    - **Encode (`uint8ToBase64`):** `1,043.4 ms → 239.6 ms` (**4.35x faster**)
    - **Decode (`base64ToUint8`):** `535.3 ms → 236.6 ms` (**2.26x faster**)
  - `ExportService.generateBatchZip` and `generateMultiJpgZip` clear `zipEntries.length = 0` immediately after `buildZip(zipEntries)` to release per-entry RAM.
- **Backup N+1 SQLite Elimination (`r4-repo-backup-perf`, `PageTextRepository.ts`, `DocumentRepository.ts`, `BackupService.ts`):**
  - Replaced per-page `pageTextRepository.get()` and per-document `documentRepository.exists()` loops with single `getAllMap()` and `getAllIds()` batch queries (`verified by tests` in `__tests__/backupService.test.ts`).
- **Startup, Storage & Skia VRAM Hygiene (`r4-startup-storage`, `StorageService.ts`, `ImagePipelineService.ts`, `app/_layout.tsx`):**
  - Moved `storageService.clearCaches()` into the pre-`isReady` `Promise.all` (zero incoming-URL race), batched `StorageService.dirSize()` in chunks of 16, added `pathGuard` + age-guarded `pruneOrphanRenders()`, wrapped all 5 `ImagePipelineService` Skia encodes in `try/finally` `SkImage.dispose()`, and queued `releaseMemory()` on `AppState` `'background'` (`verified by tests` in `__tests__/imagePipeline.test.ts`, `__tests__/storageService.test.ts`; real-device VRAM & cold-launch timing `UNVERIFIED (needs iPhone)`).

---

## 9. Round 5 Mail-Budget Convergence & Zero-Base64 Batch ZIP (`swarm/integration @ d66e754`)

- **Mail-Budget OCR Reserve Credit & BPP Jump (`r5-export-steuer-sec`, `ExportService.ts`, `ImagePipelineService.ts`):**
  - `ExportService.renderPdfBase64()` credits back unused `25 KB` OCR reserve per page when no text layer is produced.
  - `ImagePipelineService.renderForExportBudget()` uses a bytes-per-pixel (`bpp`) target-scale jump (`>= 0.35` / `72 dpi` floor) converging in `<= 3` JPEG encodes per page instead of 4–16 nested loop iterations (`verified by tests` in `__tests__/pdfBudgetAndRange.test.ts`; on-device export timing `UNVERIFIED (needs iPhone)`).
- **Zero-Base64 Batch ZIP (`r5-export-steuer-sec`, `ExportService.ts`):**
  - `generateBatchZip()` writes `doc.save()` bytes directly into the ZIP archive (eliminating `saveAsBase64 -> base64ToUint8` double-copy allocations, `verified by tests` in `__tests__/exportCleanup.test.ts`).
