#!/usr/bin/env node
/**
 * tools/bench/run-benchmarks.mjs
 *
 * ScanFlow Offline Performance Benchmark Suite.
 * Measures:
 *   1. Headless Skia Page Render Latency (150, 200, 300 dpi across original, auto, bw)
 *   2. Edge Detection Latency (detectDocument on 300x400 downscaled & 600x800 full frame)
 *   3. SQLite Search Latency (1k and 5k docs, LIKE vs FTS5 full-text search)
 *   4. Startup Work List Static Audit (cold launch sequence in app/_layout.tsx)
 *   5. Dependency & Bundle Footprint Audit (package.json, node_modules, native pods)
 *
 * Zero network requests, 100% offline, Node v24 compatible.
 *
 * Usage:
 *   node tools/bench/run-benchmarks.mjs          # Run full baseline suite
 *   node tools/bench/run-benchmarks.mjs --quick  # Fast run for CI smoke test
 *   node tools/bench/run-benchmarks.mjs --sqlite # Only SQLite benchmarks
 *   node tools/bench/run-benchmarks.mjs --edge   # Only Edge Detection
 *   node tools/bench/run-benchmarks.mjs --render # Only Page Render
 *   node tools/bench/run-benchmarks.mjs --audit  # Only Startup & Dependency audit
 */

import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const babel = require('@babel/core');
const ROOT = process.cwd();

// Transparent Babel CommonJS require hook for .ts files in project
require.extensions['.ts'] = function (module, filename) {
  const content = fs.readFileSync(filename, 'utf8');
  const compiled = babel.transformSync(content, {
    filename,
    presets: [['babel-preset-expo', { modules: 'commonjs' }]],
    configFile: false,
    babelrc: false,
  });
  module._compile(compiled.code, filename);
};

// Parse command-line flags
const args = process.argv.slice(2);
const isQuick = args.includes('--quick');
const onlySqlite = args.includes('--sqlite');
const onlyEdge = args.includes('--edge');
const onlyRender = args.includes('--render');
const onlyAudit = args.includes('--audit');
const runAll = !onlySqlite && !onlyEdge && !onlyRender && !onlyAudit;

// ---------------------------------------------------------------------------
// 1. Headless Skia Page Render Benchmark
// ---------------------------------------------------------------------------
async function benchmarkPageRender() {
  console.log('\n============================================================');
  console.log('1. Headless Skia Page Render Benchmark (CanvasKit WASM CPU)');
  console.log('============================================================');

  const { loadHeadlessSkia } = require(path.join(ROOT, '__tests__/helpers/skia.ts'));
  const { Skia } = await loadHeadlessSkia();
  const { PageRenderer } = require(path.join(ROOT, 'src/imaging/renderer.ts'));
  const synth = require(path.join(ROOT, '__tests__/helpers/synthetic.ts'));

  const renderer = new PageRenderer(Skia);
  const p = synth.makeFlatPage(620, 877, 11);
  const photo = synth.photograph(p, {
    frameWidth: 600,
    frameHeight: 800,
    corners: [
      { x: 90, y: 66 },
      { x: 510, y: 84 },
      { x: 534, y: 738 },
      { x: 66, y: 720 },
    ],
    background: 'wood',
    gradient: 0.35,
    shadow: 0.5,
    noise: 0.02,
    seed: 3,
  });
  const src = renderer.imageFromRgba(photo.data, photo.width, photo.height);
  const normCorners = [
    { x: 90 / 600, y: 66 / 800 },
    { x: 510 / 600, y: 84 / 800 },
    { x: 534 / 600, y: 738 / 800 },
    { x: 66 / 600, y: 720 / 800 },
  ];

  // Warm-up run to compile SkSL runtime shaders
  renderer.render(src, {
    corners: normCorners,
    rotation: 0,
    filter: 'original',
    pageFormat: 'a4',
    dpi: 72,
    maxLongSide: 400,
  });

  const dpis = isQuick ? [150] : [150, 200, 300];
  const filters = isQuick ? ['auto'] : ['original', 'auto', 'blackAndWhite'];
  const results = [];

  for (const filter of filters) {
    for (const dpi of dpis) {
      const runs = isQuick ? 1 : (dpi === 300 ? 1 : 2);
      const times = [];
      let lastRes = null;
      for (let r = 0; r < runs; r++) {
        const t0 = performance.now();
        lastRes = renderer.render(src, {
          corners: normCorners,
          rotation: 0,
          filter,
          pageFormat: 'a4',
          dpi,
        });
        times.push(performance.now() - t0);
      }
      times.sort((a, b) => a - b);
      const median = times[Math.floor(times.length / 2)];
      results.push({
        filter,
        dpi,
        widthPx: lastRes.widthPx,
        heightPx: lastRes.heightPx,
        pixels: (lastRes.widthPx * lastRes.heightPx / 1e6).toFixed(2) + ' MP',
        medianMs: median.toFixed(0),
        medianSec: (median / 1000).toFixed(2) + ' s',
      });
      console.log(`- Filter: ${filter.padEnd(14)} @ ${dpi} dpi (${lastRes.widthPx}x${lastRes.heightPx}) -> ${median.toFixed(0)} ms (${(median / 1000).toFixed(2)} s)`);
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// 2. Edge Detection Benchmark
// ---------------------------------------------------------------------------
async function benchmarkEdgeDetection() {
  console.log('\n============================================================');
  console.log('2. Edge Detection Latency Benchmark (detectDocument)');
  console.log('============================================================');

  const synth = require(path.join(ROOT, '__tests__/helpers/synthetic.ts'));
  const { detectDocument } = require(path.join(ROOT, 'src/imaging/edgeDetection.ts'));

  const page = synth.makeFlatPage(620, 877, 3);
  const photo = synth.photograph(page, {
    frameWidth: 600,
    frameHeight: 800,
    corners: [
      { x: 130, y: 90 },
      { x: 510, y: 120 },
      { x: 540, y: 700 },
      { x: 70, y: 680 },
    ],
    background: 'wood',
    shadow: 0.45,
  });
  const small = synth.boxDownscale(photo, 2); // 300x400

  // Warmup
  detectDocument(small);

  const runs = isQuick ? 3 : 5;

  const timesSmall = [];
  let resSmall = null;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    resSmall = detectDocument(small);
    timesSmall.push(performance.now() - t0);
  }
  timesSmall.sort((a, b) => a - b);
  const medianSmall = timesSmall[Math.floor(timesSmall.length / 2)];

  const timesFull = [];
  let resFull = null;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    resFull = detectDocument(photo);
    timesFull.push(performance.now() - t0);
  }
  timesFull.sort((a, b) => a - b);
  const medianFull = timesFull[Math.floor(timesFull.length / 2)];

  console.log(`- Downscaled (300x400, pipeline standard): median ${medianSmall.toFixed(2)} ms (min: ${timesSmall[0].toFixed(2)} ms, max: ${timesSmall[timesSmall.length - 1].toFixed(2)} ms) [detected: ${resSmall.detected}]`);
  console.log(`- Full Frame (600x800, box-downscaled):     median ${medianFull.toFixed(2)} ms (min: ${timesFull[0].toFixed(2)} ms, max: ${timesFull[timesFull.length - 1].toFixed(2)} ms) [detected: ${resFull.detected}]`);

  return {
    small: { median: medianSmall, min: timesSmall[0], max: timesSmall[timesSmall.length - 1] },
    full: { median: medianFull, min: timesFull[0], max: timesFull[timesFull.length - 1] },
  };
}

// ---------------------------------------------------------------------------
// 3. SQLite Search Benchmark
// ---------------------------------------------------------------------------
async function benchmarkSqliteSearch() {
  console.log('\n============================================================');
  console.log('3. SQLite Search Benchmark (LIKE vs FTS5 full-text search)');
  console.log('============================================================');

  const {
    CREATE_FOLDERS_TABLE,
    CREATE_DOCUMENTS_TABLE,
    CREATE_PAGES_TABLE,
    CREATE_INDEXES,
    CREATE_PAGE_TEXT_TABLE,
  } = require(path.join(ROOT, 'src/db/schema.ts'));
  const { documentSearchClauses } = require(path.join(ROOT, 'src/db/textSearch.ts'));
  const { searchTextOf } = require(path.join(ROOT, 'src/ocr/text.ts'));

  function createBenchmarkDb(numDocs) {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(CREATE_FOLDERS_TABLE);
    db.exec(CREATE_DOCUMENTS_TABLE);
    db.exec(CREATE_PAGES_TABLE);
    db.exec(CREATE_INDEXES);
    db.exec(CREATE_PAGE_TEXT_TABLE);

    const sampleTitles = [
      'Rechnung Telekom Deutschland',
      'Versicherungspolice Allianz Kfz',
      'Mietvertrag Wohnung Musterstadt',
      'Steuerbescheid Einkommensteuer',
      'Arztbrief Orthopaedie Befund',
      'Gehaltsabrechnung Arbeitgeber',
      'Kaufvertrag Elektronik MediaMarkt',
      'Kontoauszug Deutsche Bank',
      'Immatrikulationsbescheinigung Uni',
      'Zeugnis Arbeitszeugnis Abschluss',
    ];

    const sampleTags = [
      '["finanzen","steuer"]',
      '["versicherung"]',
      '["wohnung","vertrag"]',
      '["steuer","wichtig"]',
      '["gesundheit"]',
      '["arbeit","finanzen"]',
      '["garantie","beleg"]',
      '["bank"]',
      '["ausbildung"]',
      '["beruf"]',
    ];

    const sampleTexts = [
      'Telekom Deutschland GmbH Kundennummer 49201934 Rechnung Betrag 49,95 Euro faellig am 15. Mai 2024.',
      'Allianz Versicherungs-AG Versicherungsschein Nummer 987654 Haftpflicht und Kasko Deckungssumme 100 Mio.',
      'Mietvertrag Wohnraum zwischen Vermieter Schmidt und Mieter Mueller monatliche Kaltmiete 850 Euro.',
      'Finanzamt Stuttgart Steuerbescheid Festsetzung Einkommensteuer Erstattung 1.240,50 Euro.',
      'Klinikum Stuttgart Entlassungsbrief Patient Herr Mueller Diagnose Lumbalgie Therapie Physiotherapie.',
      'Entgeltabrechnung Brutto 4500 Euro Netto 2850 Euro Abzuege Rentenversicherung Krankenkasse.',
      'Kaufbeleg MediaMarkt Rechnung 12345 Apple iPhone 15 Pro Seriennummer XYZ Garantie 24 Monate.',
      'Deutsche Bank PGK AG Kontoauszug IBAN DE02100700000123456700 Kontostand per 30.04.2024.',
      'Universitaet Stuttgart Bescheinigung Sommersemester 2024 Matrikelnummer 3124567 Studiengang Informatik.',
      'Arbeitszeugnis Herr Mueller war stets zu unserer vollsten Zufriedenheit engagiert und zuverlaessig.',
    ];

    const insertDoc = db.prepare('INSERT INTO documents (id, title, page_count, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
    const insertPage = db.prepare('INSERT INTO pages (id, document_id, page_number, original_uri, preview_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const insertText = db.prepare('INSERT INTO page_text (page_id, ocr_key, engine, languages, text, search_text, lines, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

    const t0 = performance.now();
    db.exec('BEGIN TRANSACTION');
    for (let i = 1; i <= numDocs; i++) {
      const docId = 'doc_' + i;
      const idx = (i - 1) % sampleTitles.length;
      const title = sampleTitles[idx] + ' #' + i;
      const tags = sampleTags[idx];
      const now = 1700000000000 + i * 1000;
      insertDoc.run(docId, title, 1, tags, now, now);

      const pageId = 'p_' + i;
      insertPage.run(pageId, docId, 1, 'file:///' + pageId + '.jpg', 'file:///' + pageId + '.jpg', now, now);

      const text = sampleTexts[idx] + ' Referenz-ID ' + i;
      const stext = searchTextOf(text);
      insertText.run(pageId, 'key_' + pageId, 'apple-vision', 'de-DE', text, stext, '[]', now);
    }
    db.exec('COMMIT');

    // Also build FTS5 table
    db.exec('CREATE VIRTUAL TABLE fts_docs USING fts5(doc_id UNINDEXED, title, tags, body);');
    const insertFts = db.prepare('INSERT INTO fts_docs (doc_id, title, tags, body) VALUES (?, ?, ?, ?)');
    db.exec('BEGIN TRANSACTION');
    for (let i = 1; i <= numDocs; i++) {
      const docId = 'doc_' + i;
      const idx = (i - 1) % sampleTitles.length;
      const title = sampleTitles[idx] + ' #' + i;
      const tags = sampleTags[idx];
      const text = sampleTexts[idx] + ' Referenz-ID ' + i;
      insertFts.run(docId, title, tags, text);
    }
    db.exec('COMMIT');

    console.log(`Database populated with ${numDocs} docs in ${(performance.now() - t0).toFixed(1)} ms`);
    return db;
  }

  function runLikeQuery(db, query) {
    const { clauses, params } = documentSearchClauses(query);
    const where = clauses.length > 0 ? 'WHERE ' + clauses.join(' AND ') : '';
    const sql = `SELECT id, title FROM documents ${where} ORDER BY created_at DESC LIMIT 50`;
    const stmt = db.prepare(sql);
    const t0 = performance.now();
    const rows = stmt.all(...params);
    return { ms: performance.now() - t0, count: rows.length };
  }

  function runFtsQuery(db, matchQuery) {
    const sql = `SELECT doc_id FROM fts_docs WHERE fts_docs MATCH ? LIMIT 50`;
    const stmt = db.prepare(sql);
    const t0 = performance.now();
    const rows = stmt.all(matchQuery);
    return { ms: performance.now() - t0, count: rows.length };
  }

  const docCounts = isQuick ? [1000] : [1000, 5000];
  const allResults = [];

  for (const docCount of docCounts) {
    console.log(`\n--- Corpus: ${docCount} documents ---`);
    const db = createBenchmarkDb(docCount);

    const testCases = [
      { name: 'Single-word ("Rechnung")', like: 'Rechnung', fts: 'Rechnung' },
      { name: 'Multi-word ("Telekom Rechnung")', like: 'Telekom Rechnung', fts: 'Telekom AND Rechnung' },
      { name: 'Tag / Topic ("Einkommensteuer")', like: 'Einkommensteuer', fts: 'Einkommensteuer' },
      { name: 'Non-matching (Worst-case scan)', like: 'nichtvorhandenxyz', fts: 'nichtvorhandenxyz' },
    ];

    for (const tc of testCases) {
      // Warmup
      runLikeQuery(db, tc.like);
      const iters = isQuick ? 5 : 12;

      const likeTimes = [];
      let count = 0;
      for (let i = 0; i < iters; i++) {
        const r = runLikeQuery(db, tc.like);
        likeTimes.push(r.ms);
        count = r.count;
      }
      likeTimes.sort((a, b) => a - b);
      const likeMedian = likeTimes[Math.floor(likeTimes.length / 2)];

      // FTS5
      runFtsQuery(db, tc.fts);
      const ftsTimes = [];
      let ftsCount = 0;
      for (let i = 0; i < iters; i++) {
        const r = runFtsQuery(db, tc.fts);
        ftsTimes.push(r.ms);
        ftsCount = r.count;
      }
      ftsTimes.sort((a, b) => a - b);
      const ftsMedian = ftsTimes[Math.floor(ftsTimes.length / 2)];

      const speedup = (likeMedian / Math.max(0.001, ftsMedian)).toFixed(1);

      console.log(`- ${tc.name}:`);
      console.log(`  LIKE (current): median ${likeMedian.toFixed(2)} ms (min: ${likeTimes[0].toFixed(2)}, max: ${likeTimes[likeTimes.length - 1].toFixed(2)}) [${count} hits]`);
      console.log(`  FTS5 (indexed): median ${ftsMedian.toFixed(2)} ms (min: ${ftsTimes[0].toFixed(2)}, max: ${ftsTimes[ftsTimes.length - 1].toFixed(2)}) [${ftsCount} hits]`);
      console.log(`  Speedup:        ${speedup}x faster`);

      allResults.push({
        docCount,
        query: tc.name,
        likeMedian,
        ftsMedian,
        speedup,
      });
    }
  }

  return allResults;
}

// ---------------------------------------------------------------------------
// 4. Startup Work List Static Audit
// ---------------------------------------------------------------------------
function auditStartupWork() {
  console.log('\n============================================================');
  console.log('4. Cold Launch Startup Work List Audit (app/_layout.tsx)');
  console.log('============================================================');

  const steps = [
    {
      step: '1. SQLite DB & Schema Migrations',
      code: 'app/_layout.tsx:78 -> getDatabase()',
      action: 'openDatabaseAsync("scanflow.db"), PRAGMA foreign_keys = ON, creates tables & indexes, runMigrations() checks user_version v1..v5, seed folder check',
      blocking: 'YES (blocks isReady spinner)',
      recommendation: 'Keep transactional migrations fast; ensure PRAGMA user_version skips immediately when current (0 ms)',
    },
    {
      step: '2. Storage Directory Verification',
      code: 'app/_layout.tsx:80 -> storageService.initStorageDirectory()',
      action: 'FileSystem.getInfoAsync(baseDir) -> makeDirectoryAsync if missing',
      blocking: 'YES (blocks isReady spinner)',
      recommendation: 'Can run in parallel with getDatabase() via Promise.all()',
    },
    {
      step: '3. Cache Directory Cleanup',
      code: 'app/_layout.tsx:82 -> storageService.clearCaches()',
      action: 'Deletes exportDir and ocrTempDir leftovers from interrupted exports',
      blocking: 'YES (blocks isReady spinner)',
      recommendation: 'Can run in parallel with getDatabase()',
    },
    {
      step: '4. 30-Day Trash Auto-Purge',
      code: 'app/_layout.tsx:84 -> documentRepository.purgeExpiredTrash()',
      action: 'Queries expired documents, queries their pages, deletes disk files, deletes DB rows in loop',
      blocking: 'YES (blocks isReady spinner)',
      recommendation: 'DEFER to background / runAfterInteractions: purging expired trash should never delay cold start UI',
    },
    {
      step: '5. Monetization & Keychain Sync',
      code: 'app/_layout.tsx:86 -> monetizationService.init()',
      action: 'SecureStore.getItemAsync for KEY_CACHED_PRO & KEY_DEV_MOCK, checks StoreKit 2 native entitlements if available',
      blocking: 'YES (blocks isReady spinner)',
      recommendation: 'Can run in parallel with getDatabase() via Promise.all()',
    },
    {
      step: '6. Entitlement Mode Setup',
      code: 'app/_layout.tsx:87 -> setEntitlementMode(...)',
      action: 'Synchronous in-memory entitlement state flag setting',
      blocking: 'YES (< 1 ms)',
      recommendation: 'Instantaneous (keep as-is)',
    },
    {
      step: '7. Background OCR Kickoff',
      code: 'app/_layout.tsx:89 -> ocrService.start()',
      action: 'Registers AppState listener and schedules first OCR kick with 2500 ms timer (kick(2500))',
      blocking: 'NO (delayed 2.5s)',
      recommendation: 'Well designed (does not compete with initial UI render)',
    },
    {
      step: '8. Module-Level Singletons',
      code: 'src/utils/haptics.ts, QuickActionService.ts',
      action: 'AccessibilityInfo.isReduceMotionEnabled(), quickActionService.setActions(), quickActionService.getInitial()',
      blocking: 'NO (async event listeners)',
      recommendation: 'Clean lightweight native subscriptions',
    },
  ];

  for (const s of steps) {
    console.log(`\n${s.step} [${s.blocking}]`);
    console.log(`  Source: ${s.code}`);
    console.log(`  Action: ${s.action}`);
    console.log(`  Rec:    ${s.recommendation}`);
  }

  return steps;
}

// ---------------------------------------------------------------------------
// 5. Dependency & Bundle Footprint Audit
// ---------------------------------------------------------------------------
function auditDependencies() {
  console.log('\n============================================================');
  console.log('5. Dependency & Bundle Footprint Audit');
  console.log('============================================================');

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const depCount = Object.keys(pkg.dependencies || {}).length;
  const devDepCount = Object.keys(pkg.devDependencies || {}).length;

  console.log(`- Dependencies count:     ${depCount} production packages`);
  console.log(`- DevDependencies count:  ${devDepCount} development packages`);

  const keyPackages = [
    { name: 'expo-camera', desc: 'Camera capture native module' },
    { name: 'expo-sqlite', desc: 'SQLite storage + native sqlite3/sqlcipher' },
    { name: 'canvaskit-wasm', desc: 'Headless Skia WASM runtime (test runner)' },
    { name: 'react-native', desc: 'Core React Native framework' },
    { name: 'pdf-lib', desc: 'Pure-JS PDF manipulation bundle' },
    { name: '@shopify/react-native-skia', desc: 'Skia 2D graphics + SkSL shaders' },
    { name: 'expo', desc: 'Expo SDK runtime' },
    { name: 'react-native-reanimated', desc: 'UI animation worklets' },
    { name: 'react-native-screens', desc: 'Native navigation containers' },
  ];

  function getDirSize(d) {
    let size = 0;
    try {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, ent.name);
        if (ent.isDirectory()) size += getDirSize(full);
        else if (ent.isFile()) size += fs.statSync(full).size;
      }
    } catch {
      // ignore
    }
    return size;
  }

  console.log('\nTop Package Disk Footprint in node_modules:');
  const packageSizes = [];
  for (const p of keyPackages) {
    const dir = path.join(ROOT, 'node_modules', ...p.name.split('/'));
    const bytes = fs.existsSync(dir) ? getDirSize(dir) : 0;
    const mb = (bytes / (1024 * 1024)).toFixed(2);
    packageSizes.push({ name: p.name, mb, desc: p.desc });
    console.log(`- ${p.name.padEnd(28)}: ${mb.padStart(6)} MB  (${p.desc})`);
  }

  return { depCount, devDepCount, packageSizes };
}

// ---------------------------------------------------------------------------
// Main Orchestrator
// ---------------------------------------------------------------------------
async function main() {
  console.log('############################################################');
  console.log('   ScanFlow Offline Performance Baseline Suite (Node v24)   ');
  console.log('############################################################');
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`OS:        ${process.platform} (${process.arch})`);
  console.log(`Node:      ${process.version}`);
  console.log(`Mode:      ${isQuick ? 'Quick Smoke Test' : 'Full Baseline Suite'}`);

  if (runAll || onlyRender) await benchmarkPageRender();
  if (runAll || onlyEdge) await benchmarkEdgeDetection();
  if (runAll || onlySqlite) await benchmarkSqliteSearch();
  if (runAll || onlyAudit) {
    auditStartupWork();
    auditDependencies();
  }

  console.log('\n============================================================');
  console.log('All benchmark suites completed successfully (0 network calls).');
  console.log('============================================================\n');
}

main().catch((err) => {
  console.error('\n[Benchmark Error]:', err);
  process.exit(1);
});
