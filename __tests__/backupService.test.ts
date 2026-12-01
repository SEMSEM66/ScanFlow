/// <reference types="node" />
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * BackupService end to end: real SQLite (transactions), in-memory files, real ZIP.
 * Covers the atomic / OCR-preserving / Trash-aware restore, idempotent re-restore,
 * rollback, disk-space and temp-file handling.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BASE_DIR, CACHE_DIR, createAsyncDb, env, files, resetEnv, secureStore, type AsyncTestDb } from './helpers/asyncSqlite';
import { backupService, LAST_BACKUP_KEY } from '../src/services/BackupService';
import { documentRepository } from '../src/services/DocumentRepository';
import { folderRepository } from '../src/services/FolderRepository';
import { signatureRepository } from '../src/services/SignatureRepository';
import { pageTextRepository } from '../src/services/PageTextRepository';
import { ocrKey } from '../src/ocr/text';
import type { Quad } from '../src/imaging/types';
import { buildZip, readZip, uint8ToBase64, base64ToUint8, utf8Decode, utf8Encode } from '../src/docx/zip';
import { BACKUP_MANIFEST_VERSION, parseBackupManifest, serializeBackupManifest, type BackupManifest } from '../src/utils/backupManifest';

jest.mock('../src/db/database', () => ({
  getDatabase: async () => require('./helpers/asyncSqlite').getTestDb(),
}));
jest.mock('../src/services/StorageService', () => require('./helpers/asyncSqlite').fakeStorageModule());
jest.mock('expo-file-system/legacy', () => require('./helpers/asyncSqlite').fakeFileSystemModule());
jest.mock('expo-sharing', () => ({
  isAvailableAsync: async () => true,
  shareAsync: async (uri: string) => {
    const e = require('./helpers/asyncSqlite').env;
    e.shared.push(uri);
    if (e.shareThrows) throw new Error('share failed');
  },
}));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: async () => {
    const e = require('./helpers/asyncSqlite').env;
    return e.pickedUri ? { canceled: false, assets: [{ uri: e.pickedUri }] } : { canceled: true, assets: null };
  },
}));
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: async (key: string) => require('./helpers/asyncSqlite').secureStore.get(key)?.value ?? null,
  setItemAsync: async (key: string, value: string, options?: unknown) => {
    require('./helpers/asyncSqlite').secureStore.set(key, { value, options });
  },
  deleteItemAsync: async (key: string) => {
    require('./helpers/asyncSqlite').secureStore.delete(key);
  },
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '2.1.0' } } }));
jest.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: jest.fn() } }));
jest.mock('../modules/scanflow-ocr', () => ({ ScanFlowOcr: null }));
jest.mock('../src/services/ImagePipelineService', () => ({ imagePipeline: {} }));

let db: AsyncTestDb;

const QUAD: Quad = [
  { x: 0.05, y: 0.05 },
  { x: 0.95, y: 0.05 },
  { x: 0.95, y: 0.95 },
  { x: 0.05, y: 0.95 },
];

const LINES = [{ text: 'Stromrechnung 2026', confidence: 0.9, box: { x: 0.1, y: 0.1, w: 0.5, h: 0.05 }, words: [{ text: 'Stromrechnung', box: { x: 0.1, y: 0.1, w: 0.3, h: 0.05 } }] }];

async function makeDoc(title: string, pageCount = 2, extra: { isFavorite?: boolean; tags?: string[]; folderId?: string | null } = {}) {
  const pages = Array.from({ length: pageCount }, (_, i) => {
    const uri = `${BASE_DIR}${title}_${i}.jpg`;
    files.set(uri, uint8ToBase64(new Uint8Array([0xff, 0xd8, i, 1, 2, 3])));
    return { originalUri: uri, corners: i === 0 ? QUAD : null, rotation: (i === 1 ? 90 : 0) as 0 | 90 };
  });
  return documentRepository.create({ title, ...extra, pages });
}

async function saveCurrentOcr(docId: string) {
  const data = (await documentRepository.getById(docId))!;
  for (const p of data.pages) {
    await pageTextRepository.save(p.id, { key: ocrKey(p), engine: 'apple-vision', languages: ['de-DE', 'en-US'], lines: LINES });
  }
  return data.pages;
}

function wipeLibrary() {
  db.raw.exec('DELETE FROM page_text; DELETE FROM pages; DELETE FROM documents; DELETE FROM folders; DELETE FROM signatures;');
  for (const uri of Array.from(files.keys())) if (uri.startsWith(BASE_DIR)) files.delete(uri);
}

const count = (table: string) => (db.raw.all(`SELECT COUNT(*) AS n FROM ${table}`)[0] as { n: number }).n;
const storedFiles = () => Array.from(files.keys()).filter((u) => u.startsWith(BASE_DIR));

async function backupToFile(): Promise<{ uri: string; manifest: BackupManifest }> {
  const result = await backupService.createBackupZip();
  const uri = `${CACHE_DIR}picked.zip`;
  files.set(uri, files.get(result.zipUri)!);
  return { uri, manifest: result.manifest };
}

beforeEach(() => {
  resetEnv();
  db = createAsyncDb();
});

describe('createBackupZip', () => {
  it('includes Trash, current OCR text, real app version and records the backup time', async () => {
    const folder = await folderRepository.create('Finanzen');
    const live = await makeDoc('Live', 2, { isFavorite: true, tags: ['Steuer'], folderId: folder.id });
    const trashed = await makeDoc('Papierkorb', 1);
    await documentRepository.delete(trashed.id);
    await saveCurrentOcr(live.id);

    const { zipUri, manifest } = await backupService.createBackupZip();

    expect(manifest.version).toBe(BACKUP_MANIFEST_VERSION);
    expect(manifest.appVersion).toBe('2.1.0'); // OLD CODE: hardcoded '1.11.0'
    expect(manifest.documents.map((d) => d.title).sort()).toEqual(['Live', 'Papierkorb']); // OLD CODE: Trash dropped
    expect(manifest.documents.find((d) => d.title === 'Papierkorb')!.deletedAt).not.toBeNull();
    expect(manifest.documents.find((d) => d.title === 'Live')!.pages[0].ocrText?.text).toContain('Stromrechnung');
    expect(zipUri.startsWith(`${CACHE_DIR}scanflow-backups/`)).toBe(true);

    const last = await backupService.getLastBackupAt();
    expect(last).toBe(manifest.exportedAt);
    expect(secureStore.get(LAST_BACKUP_KEY)?.options).toEqual({ keychainAccessible: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY' });
  });

  it('does not export stale OCR text', async () => {
    const doc = await makeDoc('Stale', 1);
    const [page] = (await documentRepository.getById(doc.id))!.pages;
    await pageTextRepository.save(page.id, { key: 'outdated-key', engine: 'apple-vision', languages: ['de-DE'], lines: LINES });
    const { manifest } = await backupService.createBackupZip();
    expect(manifest.documents[0].pages[0].ocrText).toBeNull();
  });

  it('refuses early when the free disk space cannot hold the archive', async () => {
    await makeDoc('Gross', 1);
    env.freeDisk = 1024; // less than the 64 MB headroom
    await expect(backupService.createBackupZip()).rejects.toThrow('Not enough free storage');
    expect(await backupService.getLastBackupAt()).toBeNull();
    expect(Array.from(files.keys()).some((u) => u.includes('ScanFlow_Backup_'))).toBe(false);
  });

  it('removes a half-written archive and does not record a backup when the write fails', async () => {
    await makeDoc('Fail', 1);
    env.failWrite = true;
    await expect(backupService.createBackupZip()).rejects.toThrow('write failed');
    expect(await backupService.getLastBackupAt()).toBeNull();
  });

  it('shareBackup() deletes the temporary archive even when sharing throws', async () => {
    await makeDoc('Share', 1);
    const { zipUri } = await backupService.createBackupZip();
    env.shareThrows = true;
    await expect(backupService.shareBackup(zipUri)).rejects.toThrow('share failed');
    expect(files.has(zipUri)).toBe(false); // OLD CODE: leaked on cancel / error
  });
});

describe('restoreBackupZip: round trip', () => {
  it('restores timestamps, Trash, favorites, tags, folders, signatures and OCR text that matches the new pages', async () => {
    const folder = await folderRepository.create('Verträge');
    const live = await makeDoc('Mietvertrag', 2, { isFavorite: true, tags: ['Wohnung', '2026'], folderId: folder.id });
    const trashed = await makeDoc('Alt', 1);
    await documentRepository.delete(trashed.id);
    await saveCurrentOcr(live.id);
    await signatureRepository.createFromStrokes({ name: 'Ich', strokes: [[{ x: 0, y: 0 }, { x: 1, y: 1 }]], color: '#0B2E6B' });
    db.raw.exec(`UPDATE documents SET created_at = 1111, updated_at = 2222 WHERE id = '${live.id}'`);

    const { uri, manifest } = await backupToFile();
    const deletedAt = manifest.documents.find((d) => d.id === trashed.id)!.deletedAt;
    wipeLibrary();

    const summary = await backupService.restoreBackupZip(uri);
    expect(summary).toMatchObject({ documentsRestored: 2, pagesRestored: 3, foldersRestored: 1, signaturesRestored: 1, skippedDocuments: 0 });

    const restored = (await documentRepository.getById(live.id))!;
    expect(restored.document).toMatchObject({ title: 'Mietvertrag', isFavorite: true, tags: ['Wohnung', '2026'], createdAt: 1111, updatedAt: 2222, pageCount: 2 }); // OLD CODE: dates reset to now
    expect(restored.document.folderId).not.toBeNull();
    expect((await documentRepository.getById(trashed.id))!.document.deletedAt).toBe(deletedAt); // OLD CODE: Trash lost
    expect(restored.pages[0].corners).toEqual(QUAD);
    expect(restored.pages[1].rotation).toBe(90);

    // OCR text is keyed for the restored files → nothing is pending, nothing needs re-recognizing
    const texts = await pageTextRepository.getForDocument(live.id);
    for (const p of restored.pages) {
      expect(texts.get(p.id)?.key).toBe(ocrKey(p)); // OLD CODE: 100 % of restored OCR was stale
      expect(texts.get(p.id)?.lines).toEqual(LINES);
    }
    const pending = (await pageTextRepository.pending()).filter((c) => c.documentId === live.id);
    expect(pending).toEqual([]);
    expect((await pageTextRepository.snippets([live.id], 'stromrechnung')).get(live.id)?.pageNumber).toBe(1);
  });

  it('is idempotent: restoring the same backup twice creates no duplicates', async () => {
    await makeDoc('Einmalig', 2);
    const { uri } = await backupToFile();
    const first = await backupService.restoreBackupZip(uri); // everything already exists
    expect(first).toMatchObject({ documentsRestored: 0, skippedDocuments: 1 });
    wipeLibrary();
    await backupService.restoreBackupZip(uri);
    const again = await backupService.restoreBackupZip(uri);
    expect(again).toMatchObject({ documentsRestored: 0, skippedDocuments: 1 });
    expect(count('documents')).toBe(1); // OLD CODE: a new copy per restore
    expect(count('pages')).toBe(2);
    expect(storedFiles().length).toBe(2);
  });

  it('keeps reading v1 manifests (no deletedAt, OCR key kept as is)', async () => {
    const manifest: BackupManifest = {
      format: 'scanflow-backup',
      version: 1,
      exportedAt: 1770000000000,
      appVersion: '1.11.0',
      folders: [],
      signatures: [],
      documents: [
        {
          id: 'doc_v1',
          title: 'Altes Backup',
          folderId: null,
          isFavorite: false,
          tags: [],
          titleAuto: false,
          createdAt: 5,
          updatedAt: 6,
          pages: [
            {
              id: 'page_v1',
              pageNumber: 1,
              originalPath: 'originals/a.jpg',
              filter: 'original',
              rotation: 0,
              corners: null,
              pageFormat: 'auto',
              adjustments: { brightness: 0, contrast: 0, sharpness: 0, denoise: false },
              annotations: [],
              ocrText: { ocrKey: 'legacy', engine: 'apple-vision', languages: 'de-DE', text: 'x', linesJson: JSON.stringify(LINES), createdAt: 7 },
              createdAt: 5,
              updatedAt: 6,
            },
          ],
        },
      ],
    };
    const zip = buildZip([
      { name: 'manifest.json', data: serializeBackupManifest(manifest) },
      { name: 'originals/a.jpg', data: new Uint8Array([1, 2, 3, 4]) },
    ]);
    files.set(`${CACHE_DIR}v1.zip`, uint8ToBase64(zip));
    const summary = await backupService.restoreBackupZip(`${CACHE_DIR}v1.zip`);
    expect(summary.documentsRestored).toBe(1);
    const doc = (await documentRepository.getById('doc_v1'))!;
    expect(doc.document.deletedAt).toBeNull();
    expect(doc.document.createdAt).toBe(5);
    expect((await pageTextRepository.get('page_v1'))?.key).toBe('legacy');
  });

  it('restores successfully when pages have been moved to another document by splitDocumentAtPage', async () => {
    // 1. Create a 3-page document and backup
    const docA = await makeDoc('SplitDoc', 3);
    await saveCurrentOcr(docA.id);
    const { uri } = await backupToFile();

    // 2. Split docA so pages 2 and 3 move to docB
    const docB = (await documentRepository.splitDocumentAtPage(docA.id, 2, 'SplitPart2'))!;
    expect(docB).not.toBeNull();

    // 3. Permanently delete docA (docB remains in library with original page IDs)
    await documentRepository.permanentlyDelete(docA.id);
    expect(await documentRepository.exists(docA.id)).toBe(false);
    expect(await documentRepository.exists(docB.id)).toBe(true);

    // 4. Restore the backup: docA is restored; page ID collision with docB is resolved conflict-free
    const summary = await backupService.restoreBackupZip(uri);
    expect(summary.documentsRestored).toBe(1);

    const restoredDocA = (await documentRepository.getById(docA.id))!;
    expect(restoredDocA.pages.length).toBe(3);
    const docBPages = (await documentRepository.getById(docB.id))!.pages;
    expect(docBPages.length).toBe(2);

    // Assert that page IDs across both documents are disjoint (no constraint violations)
    const allPageIds = [
      ...restoredDocA.pages.map((p) => p.id),
      ...docBPages.map((p) => p.id),
    ];
    expect(new Set(allPageIds).size).toBe(5);

    // Assert OCR text is preserved on restored pages
    const texts = await pageTextRepository.getForDocument(docA.id);
    expect(texts.size).toBe(3);
  });
});

describe('restoreBackupZip: all or nothing', () => {
  it('writes nothing when a referenced image is missing from the archive', async () => {
    await makeDoc('A', 1);
    await makeDoc('B', 1);
    const result = await backupService.createBackupZip();
    const entries = readZip(base64ToUint8(files.get(result.zipUri)!));
    const manifestText = utf8Decode(entries.get('manifest.json')!);
    entries.delete(Array.from(entries.keys()).filter((k) => k !== 'manifest.json').sort().pop()!);
    const broken = buildZip(Array.from(entries, ([name, data]) => ({ name, data: name === 'manifest.json' ? manifestText : data })));
    const uri = `${CACHE_DIR}broken.zip`;
    files.set(uri, uint8ToBase64(broken));
    wipeLibrary();

    await expect(backupService.restoreBackupZip(uri)).rejects.toThrow('Missing page image');
    expect(count('documents')).toBe(0);
    expect(count('folders')).toBe(0);
    expect(storedFiles()).toEqual([]); // OLD CODE: first document + files stayed behind
  });

  it('rolls the database and the staged files back when the commit fails midway', async () => {
    const a = await makeDoc('Eins', 1);
    const b = await makeDoc('Zwei', 1);
    await folderRepository.create('Neu');
    const result = await backupService.createBackupZip();
    const { uri } = await backupToFile();
    wipeLibrary();

    const origInsert = documentRepository.insertRestoredDocument.bind(documentRepository);
    let calls = 0;
    const spy = jest.spyOn(documentRepository, 'insertRestoredDocument').mockImplementation(async (input) => {
      calls += 1;
      if (calls === 2) {
        throw new Error('mid-commit database error on second document');
      }
      return origInsert(input);
    });

    try {
      await expect(backupService.restoreBackupZip(uri)).rejects.toThrow('mid-commit database error');
      expect(count('documents')).toBe(0);
      expect(count('pages')).toBe(0);
      expect(count('folders')).toBe(0); // folders were created inside the same transaction
      expect(storedFiles()).toEqual([]); // staged JPEGs removed again
    } finally {
      spy.mockRestore();
    }
  });

  it('rejects an oversized backup file before reading it', async () => {
    const uri = `${CACHE_DIR}huge.zip`;
    files.set(uri, 'A');
    env.infoSizeOverride = 600 * 1024 * 1024;
    await expect(backupService.restoreBackupZip(uri)).rejects.toThrow('too large');
  });

  it('rejects a hostile archive (duplicate manifest.json) instead of letting the later entry win', async () => {
    const evil = buildZip([
      { name: 'manifest.json', data: utf8Encode('{}') },
      { name: 'manifest.json', data: utf8Encode('{}') },
    ]);
    const uri = `${CACHE_DIR}evil.zip`;
    files.set(uri, uint8ToBase64(evil));
    await expect(backupService.restoreBackupZip(uri)).rejects.toThrow('Duplicate ZIP entry');
  });
});

describe('pickAndInspectBackup', () => {
  it('reports new vs. existing documents without restoring anything, and keeps the file for the follow-up restore', async () => {
    const keep = await makeDoc('Bleibt', 1);
    await makeDoc('Kommt', 2);
    const { uri } = await backupToFile();
    await documentRepository.permanentlyDelete((await documentRepository.getAll()).find((d) => d.title === 'Kommt')!.id);
    env.pickedUri = uri;

    const inspection = await backupService.pickAndInspectBackup();
    expect(inspection).toMatchObject({ documentCount: 2, pageCount: 3, newDocumentCount: 1, existingDocumentCount: 1, trashedCount: 0 });
    expect(count('documents')).toBe(1);
    expect(files.has(uri)).toBe(true);
    expect((await documentRepository.getById(keep.id))!.document.title).toBe('Bleibt');

    const summary = await backupService.restoreBackupZip(inspection.fileUri);
    expect(summary).toMatchObject({ documentsRestored: 1, skippedDocuments: 1 });
    await backupService.discardPickedBackup(inspection.fileUri);
    expect(files.has(uri)).toBe(false);
  });

  it('pickAndRestoreBackup() restores and always removes the picked copy', async () => {
    await makeDoc('Direkt', 1);
    const { uri } = await backupToFile();
    wipeLibrary();
    env.pickedUri = uri;
    const { summary, manifest } = await backupService.pickAndRestoreBackup();
    expect(summary.documentsRestored).toBe(1);
    expect(manifest.documents[0].title).toBe('Direkt');
    expect(files.has(uri)).toBe(false);
  });

  it('cancelling the picker rejects with "cancelled"', async () => {
    env.pickedUri = null;
    await expect(backupService.pickAndInspectBackup()).rejects.toThrow('cancelled');
  });
});

describe('manifest parse sanity', () => {
  it('a freshly created manifest round-trips through parseBackupManifest', async () => {
    await makeDoc('RT', 1);
    const { manifest } = await backupService.createBackupZip();
    expect(parseBackupManifest(serializeBackupManifest(manifest)).documents[0].pages[0].originalPath).toMatch(/^originals\//);
  });
});

describe('SEC2-3 & SEC2-1 backup resilience', () => {
  it('preserves OCR text across backup/restore when configured languages are non-default (de-DE, fr-FR)', async () => {
    const { ocrService } = require('../src/services/OcrService');
    await ocrService.setLanguages(['de-DE', 'fr-FR']);

    const doc = await makeDoc('Facture', 1);
    const [page] = (await documentRepository.getById(doc.id))!.pages;
    const customKey = ocrKey(page, ['de-DE', 'fr-FR']);
    await pageTextRepository.save(page.id, {
      key: customKey,
      engine: 'apple-vision',
      languages: ['de-DE', 'fr-FR'],
      lines: LINES,
    });

    const { uri, manifest } = await backupToFile();
    expect(manifest.documents[0].pages[0].ocrText).not.toBeNull();
    expect(manifest.documents[0].pages[0].ocrText?.languages).toBe('de-DE,fr-FR');

    wipeLibrary();
    await backupService.restoreBackupZip(uri);

    const restored = (await documentRepository.getById(doc.id))!;
    const texts = await pageTextRepository.getForDocument(doc.id);
    const restoredRec = texts.get(restored.pages[0].id);
    expect(restoredRec).toBeDefined();
    expect(restoredRec?.key).toBe(ocrKey(restored.pages[0], ['de-DE', 'fr-FR']));
    expect(restoredRec?.languages).toEqual(['de-DE', 'fr-FR']);

    // Reset to default languages so other tests stay isolated
    await ocrService.setLanguages(['de-DE', 'en-US']);
  });

  it('falls back to DEFAULT_OCR_LANGUAGES when legacy manifest ocrText.languages is empty', async () => {
    const doc = await makeDoc('LegacyLang', 1);
    const [page] = (await documentRepository.getById(doc.id))!.pages;
    await pageTextRepository.save(page.id, {
      key: ocrKey(page),
      engine: 'apple-vision',
      languages: ['de-DE', 'en-US'],
      lines: LINES,
    });
    const { uri, manifest } = await backupToFile();
    // Mutate manifest in ZIP to have empty languages string
    const entries = readZip(base64ToUint8(files.get(uri)!));
    manifest.documents[0].pages[0].ocrText!.languages = '';
    entries.set('manifest.json', utf8Encode(serializeBackupManifest(manifest)));
    const mutatedZip = buildZip(Array.from(entries.entries()).map(([name, data]) => ({ name, data })));
    files.set(uri, uint8ToBase64(mutatedZip));

    wipeLibrary();
    await backupService.restoreBackupZip(uri);

    const restored = (await documentRepository.getById(doc.id))!;
    const texts = await pageTextRepository.getForDocument(doc.id);
    const rec = texts.get(restored.pages[0].id);
    expect(rec?.key).toBe(ocrKey(restored.pages[0]));
    expect(rec?.languages).toEqual(['de-DE', 'en-US']);
  });

  it('disambiguates duplicate pageNumber rows during backup and restores without Duplicate ZIP entry', async () => {
    const doc = await makeDoc('DupPages', 2);
    const pages = (await documentRepository.getById(doc.id))!.pages;
    // Force duplicate page_number = 1 in SQLite
    db.raw.exec(`UPDATE pages SET page_number = 1 WHERE id = '${pages[1].id}'`);

    const { uri, manifest } = await backupToFile();
    const paths = manifest.documents[0].pages.map((p) => p.originalPath);
    expect(new Set(paths).size).toBe(2);

    wipeLibrary();
    const summary = await backupService.restoreBackupZip(uri);
    expect(summary.pagesRestored).toBe(2);
  });

  it('scrubs redacted words from text and search_text on restore while preserving unredacted lines', async () => {
    const doc = await makeDoc('RedactedDoc', 1);
    const [page] = (await documentRepository.getById(doc.id))!.pages;
    const redaction = [
      { id: 'r1', type: 'redaction' as const, x: 0.09, y: 0.09, width: 0.32, height: 0.07, rotation: 0, opacity: 1, color: '#000000' },
    ];
    await documentRepository.updatePage(page.id, { annotations: redaction });
    await pageTextRepository.save(page.id, {
      key: ocrKey(page),
      engine: 'apple-vision',
      languages: ['de-DE', 'en-US'],
      lines: LINES,
      annotations: redaction,
    });

    const { uri } = await backupToFile();
    wipeLibrary();
    await backupService.restoreBackupZip(uri);

    const restored = (await documentRepository.getById(doc.id))!;
    const row = db.raw.all(
      'SELECT text, search_text, lines FROM page_text WHERE page_id = ?',
      [restored.pages[0].id]
    )[0] as { text: string; search_text: string; lines: string };
    expect(row.text).not.toContain('Stromrechnung');
    expect(row.search_text).not.toContain('stromrechnung');
    expect(row.lines).toContain('Stromrechnung');
  });

  it('PERF3-2: uses single batch queries (getAllMap / getAllIds) instead of per-page/per-doc N+1 queries', async () => {
    const live = await makeDoc('BatchLive', 3);
    const trashed = await makeDoc('BatchTrashed', 1);
    await documentRepository.delete(trashed.id);
    await saveCurrentOcr(live.id);

    const getAllMapSpy = jest.spyOn(pageTextRepository, 'getAllMap');
    const getPageTextSpy = jest.spyOn(pageTextRepository, 'get');
    const getAllIdsSpy = jest.spyOn(documentRepository, 'getAllIds');
    const existsSpy = jest.spyOn(documentRepository, 'exists');

    try {
      const { uri } = await backupToFile();
      expect(getAllMapSpy).toHaveBeenCalledTimes(1);
      expect(getPageTextSpy).not.toHaveBeenCalled();

      env.pickedUri = uri;
      const inspection = await backupService.pickAndInspectBackup();
      expect(inspection.existingDocumentCount).toBe(2);
      expect(inspection.newDocumentCount).toBe(0);
      expect(inspection.trashedCount).toBe(1);
      expect(getAllIdsSpy).toHaveBeenCalledTimes(1);
      expect(existsSpy).not.toHaveBeenCalled();

      const summary = await backupService.restoreBackupZip(uri);
      expect(summary.skippedDocuments).toBe(2);
      expect(summary.documentsRestored).toBe(0);
      expect(getAllIdsSpy).toHaveBeenCalledTimes(2);
      expect(existsSpy).not.toHaveBeenCalled();
    } finally {
      getAllMapSpy.mockRestore();
      getPageTextSpy.mockRestore();
      getAllIdsSpy.mockRestore();
      existsSpy.mockRestore();
    }
  });
});
