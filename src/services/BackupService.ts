import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import {
  BACKUP_MANIFEST_VERSION,
  BACKUP_WARNING_BYTES,
  parseBackupManifest,
  serializeBackupManifest,
  type BackupDocumentEntry,
  type BackupFolderEntry,
  type BackupManifest,
  type BackupPageEntry,
} from '../utils/backupManifest';
import { MAX_ZIP_BYTES, base64ToUint8, buildZip, readZip, uint8ToBase64, utf8Decode } from '../docx/zip';
import { getDatabase } from '../db/database';
import { DEFAULT_OCR_LANGUAGES, ocrKey } from '../ocr/text';
import type { OcrLine } from '../ocr/types';
import type { PageAnnotation } from '../imaging/annotations';
import { documentRepository, type RestoredDocumentInput } from './DocumentRepository';
import { folderRepository } from './FolderRepository';
import { ocrService } from './OcrService';
import { signatureRepository } from './SignatureRepository';
import { pageTextRepository } from './PageTextRepository';
import { storageService } from './StorageService';

/** SecureStore key of the "last backup created" timestamp (ms since epoch). */
export const LAST_BACKUP_KEY = 'scanflow_last_backup_at';
const LAST_BACKUP_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
const FALLBACK_APP_VERSION = '2.1.0';
/** Extra free space (bytes) required on top of the archive size before a backup is written. */
const DISK_HEADROOM_BYTES = 64 * 1024 * 1024;

export interface BackupEstimate {
  documentCount: number;
  pageCount: number;
  totalBytes: number;
  exceedsWarning: boolean;
}

export interface BackupResult {
  zipUri: string;
  sizeBytes: number;
  manifest: BackupManifest;
}

export interface RestoreSummary {
  foldersRestored: number;
  documentsRestored: number;
  pagesRestored: number;
  signaturesRestored: number;
  /** Documents of the backup that already exist in the library (same id) and were left untouched. */
  skippedDocuments: number;
}

/** What a picked backup contains, for the confirmation dialog (nothing has been restored yet). */
export interface BackupInspection {
  fileUri: string;
  manifest: BackupManifest;
  documentCount: number;
  pageCount: number;
  trashedCount: number;
  /** Documents that would be added. */
  newDocumentCount: number;
  /** Documents that are already in the library and would be skipped. */
  existingDocumentCount: number;
}

interface LoadedArchive {
  manifest: BackupManifest;
  entries: Map<string, Uint8Array>;
}

function backupDir(): string {
  const dir = storageService.backupTempDir;
  return dir ?? `${FileSystem.cacheDirectory ?? ''}scanflow-backups/`;
}

function appVersion(): string {
  return Constants.expoConfig?.version ?? FALLBACK_APP_VERSION;
}

export class BackupService {
  /** Timestamp (ms) of the last backup this device created, or null. */
  async getLastBackupAt(): Promise<number | null> {
    try {
      const raw = await SecureStore.getItemAsync(LAST_BACKUP_KEY, LAST_BACKUP_OPTS);
      const value = raw ? Number(raw) : NaN;
      return Number.isFinite(value) && value > 0 ? value : null;
    } catch {
      return null;
    }
  }

  private async recordBackupCreated(at: number): Promise<void> {
    try {
      await SecureStore.setItemAsync(LAST_BACKUP_KEY, String(at), LAST_BACKUP_OPTS);
    } catch {
      // the badge is informational – a Keychain hiccup must not fail a finished backup
    }
  }

  async estimateBackup(): Promise<BackupEstimate> {
    const docs = await documentRepository.getAllIncludingTrashed();
    let totalBytes = 0;
    let pageCount = 0;

    for (const doc of docs) {
      const data = await documentRepository.getById(doc.id);
      if (!data) continue;
      pageCount += data.pages.length;
      const sizes = await Promise.all(data.pages.map((p) => storageService.fileSize(p.originalUri)));
      for (const s of sizes) totalBytes += s;
    }

    return {
      documentCount: docs.length,
      pageCount,
      totalBytes,
      exceedsWarning: totalBytes >= BACKUP_WARNING_BYTES,
    };
  }

  async createBackupZip(
    onProgress?: (current: number, total: number) => void
  ): Promise<BackupResult> {
    const [folders, docs, signatures] = await Promise.all([
      folderRepository.getAll(),
      documentRepository.getAllIncludingTrashed(),
      signatureRepository.getAll(),
    ]);

    const folderEntries: BackupFolderEntry[] = folders.map((f) => ({
      id: f.id,
      name: f.name,
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
    }));

    const documentEntries: BackupDocumentEntry[] = [];
    const zipEntries: { name: string; data: Uint8Array | string }[] = [];

    type DocData = NonNullable<Awaited<ReturnType<typeof documentRepository.getById>>>;
    const docDataList: { doc: (typeof docs)[0]; pages: DocData['pages'] }[] = [];
    let totalPages = 0;
    let totalBytes = 0;
    for (const doc of docs) {
      const data = await documentRepository.getById(doc.id);
      if (data) {
        docDataList.push({ doc, pages: data.pages });
        totalPages += data.pages.length;
        for (const p of data.pages) totalBytes += await storageService.fileSize(p.originalUri);
      }
    }

    // Refuse early (before any big buffer exists) when the archive cannot fit on disk.
    await this.assertDiskHeadroom(totalBytes);

    const ocrLanguages = await ocrService.getLanguages();
    let pageTextMap: Awaited<ReturnType<typeof pageTextRepository.getAllMap>> | null =
      await pageTextRepository.getAllMap();
    let processedPages = 0;
    const seenPaths = new Set<string>();

    for (const item of docDataList) {
      const pageEntries: BackupPageEntry[] = [];

      for (const p of item.pages) {
        let originalPath = `originals/doc_${item.doc.id}_p${p.pageNumber}.jpg`;
        if (seenPaths.has(originalPath)) {
          originalPath = `originals/doc_${item.doc.id}_p${p.pageNumber}_${p.id}.jpg`;
        }
        seenPaths.add(originalPath);
        {
          // scoped so the base64 string is garbage-collectable before the next page is read
          const b64 = await storageService.readBase64(p.originalUri);
          zipEntries.push({ name: originalPath, data: base64ToUint8(b64) });
        }

        // Only text that is current for the page state is exported; stale text must never be blessed.
        const ocrRec = pageTextMap.get(p.id);
        const ocrText =
          ocrRec && ocrRec.key === ocrKey(p, ocrLanguages)
            ? {
                ocrKey: ocrRec.key,
                engine: ocrRec.engine,
                languages: Array.isArray(ocrRec.languages)
                  ? ocrRec.languages.join(',')
                  : String(ocrRec.languages ?? ''),
                text: ocrRec.text,
                linesJson: JSON.stringify(ocrRec.lines),
                createdAt: ocrRec.createdAt,
              }
            : null;

        pageEntries.push({
          id: p.id,
          pageNumber: p.pageNumber,
          originalPath,
          filter: p.filter,
          rotation: p.rotation,
          corners: p.corners,
          pageFormat: p.pageFormat,
          adjustments: p.adjustments,
          annotations: p.annotations ?? [],
          ocrText,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        });

        processedPages += 1;
        onProgress?.(processedPages, Math.max(1, totalPages));
      }

      documentEntries.push({
        id: item.doc.id,
        title: item.doc.title,
        folderId: item.doc.folderId,
        isFavorite: Boolean(item.doc.isFavorite),
        tags: item.doc.tags ?? [],
        titleAuto: Boolean(item.doc.titleAuto),
        deletedAt: item.doc.deletedAt ?? null,
        createdAt: item.doc.createdAt,
        updatedAt: item.doc.updatedAt,
        pages: pageEntries,
      });
    }
    pageTextMap.clear();
    pageTextMap = null;

    const exportedAt = Date.now();
    const manifest: BackupManifest = {
      format: 'scanflow-backup',
      version: BACKUP_MANIFEST_VERSION,
      exportedAt,
      appVersion: appVersion(),
      folders: folderEntries,
      documents: documentEntries,
      signatures,
    };

    zipEntries.unshift({ name: 'manifest.json', data: serializeBackupManifest(manifest) });

    const archiveBytes = buildZip(zipEntries);
    zipEntries.length = 0; // drop the per-page buffers before the base64 copy is made

    // A dedicated directory: ExportService wipes its export folder on every export.
    const dir = await storageService.ensureDir(backupDir());
    await this.clearStaleBackups(dir);
    const zipPath = `${dir}ScanFlow_Backup_${exportedAt}.zip`;
    try {
      await FileSystem.writeAsStringAsync(zipPath, uint8ToBase64(archiveBytes), {
        encoding: FileSystem.EncodingType.Base64,
      });
    } catch (err) {
      await this.removeQuietly(zipPath); // never leave a half-written archive behind
      throw err;
    }

    await this.recordBackupCreated(exportedAt);

    return {
      zipUri: zipPath,
      sizeBytes: archiveBytes.length,
      manifest,
    };
  }

  private async assertDiskHeadroom(archiveBytes: number): Promise<void> {
    let free: number | null = null;
    try {
      free = await FileSystem.getFreeDiskStorageAsync();
    } catch {
      free = null; // unknown → let the write itself decide
    }
    if (free !== null && Number.isFinite(free) && free < archiveBytes + DISK_HEADROOM_BYTES) {
      throw new Error('Not enough free storage for the backup');
    }
  }

  private async clearStaleBackups(dir: string): Promise<void> {
    try {
      const names = await FileSystem.readDirectoryAsync(dir);
      for (const name of names) {
        if (/^ScanFlow_Backup_\d+\.zip$/.test(name)) await this.removeQuietly(`${dir}${name}`);
      }
    } catch {
      // ignore – best effort
    }
  }

  private async removeQuietly(uri: string): Promise<void> {
    try {
      await FileSystem.deleteAsync(uri, { idempotent: true });
    } catch {
      // ignore
    }
  }

  async shareBackup(zipUri: string): Promise<void> {
    try {
      const isAvailable = await Sharing.isAvailableAsync();
      if (!isAvailable) {
        throw new Error('Sharing is not available on this device');
      }
      await Sharing.shareAsync(zipUri, {
        mimeType: 'application/zip',
        dialogTitle: 'ScanFlow Backup',
        UTI: 'public.zip-archive',
      });
    } finally {
      // The temporary archive is removed whether sharing succeeded, was cancelled or threw.
      try {
        await storageService.deleteTempFile(zipUri);
      } catch {
        // ignore
      }
    }
  }

  /** Reads, size-checks and parses a backup archive exactly once. */
  private async loadArchive(zipUri: string): Promise<LoadedArchive> {
    const info = await FileSystem.getInfoAsync(zipUri);
    if (!info.exists) {
      throw new Error('Backup file not found');
    }
    if (typeof info.size === 'number' && info.size > MAX_ZIP_BYTES) {
      throw new Error('Backup file too large');
    }
    const b64 = await FileSystem.readAsStringAsync(zipUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const entries = readZip(base64ToUint8(b64));
    const manifestBytes = entries.get('manifest.json');
    if (!manifestBytes) {
      throw new Error('Invalid backup archive: missing manifest.json');
    }
    const manifest = parseBackupManifest(utf8Decode(manifestBytes));
    entries.delete('manifest.json'); // entries are independent copies: nothing pins the archive buffer
    return { manifest, entries };
  }

  async inspectBackupZip(zipUri: string): Promise<BackupManifest> {
    return (await this.loadArchive(zipUri)).manifest;
  }

  /**
   * Lets the user pick a backup and reports what it contains without restoring
   * anything. The picked copy stays in the cache until `restoreBackupZip()` +
   * `discardPickedBackup()` (or `discardPickedBackup()` alone when cancelled).
   */
  async pickAndInspectBackup(): Promise<BackupInspection> {
    const fileUri = await this.pickBackupFile();
    try {
      const { manifest } = await this.loadArchive(fileUri);
      let existingIds: Set<string> | null = await documentRepository.getAllIds();
      let existing = 0;
      let trashed = 0;
      let pages = 0;
      for (const d of manifest.documents) {
        pages += d.pages.length;
        if (d.deletedAt) trashed += 1;
        if (existingIds.has(d.id)) existing += 1;
      }
      existingIds.clear();
      existingIds = null;
      return {
        fileUri,
        manifest,
        documentCount: manifest.documents.length,
        pageCount: pages,
        trashedCount: trashed,
        newDocumentCount: manifest.documents.length - existing,
        existingDocumentCount: existing,
      };
    } catch (err) {
      await storageService.deleteTempFile(fileUri);
      throw err;
    }
  }

  /** Deletes the cached copy of a picked backup. */
  async discardPickedBackup(fileUri: string): Promise<void> {
    await storageService.deleteTempFile(fileUri);
  }

  async restoreBackupZip(
    zipUri: string,
    onProgress?: (current: number, total: number) => void
  ): Promise<RestoreSummary> {
    const archive = await this.loadArchive(zipUri);
    return this.restoreArchive(archive, onProgress);
  }

  /**
   * All-or-nothing restore:
   * 1. every referenced image is verified to exist in the archive (nothing is written otherwise),
   * 2. documents whose id already exists are skipped (re-restoring is idempotent),
   * 3. page files are staged on disk first (outside SQLite),
   * 4. folders, signatures, documents, pages and recognized text are committed in ONE transaction,
   * 5. on any error the staged files are deleted again – database and disk stay untouched.
   */
  private async restoreArchive(
    { manifest, entries }: LoadedArchive,
    onProgress?: (current: number, total: number) => void
  ): Promise<RestoreSummary> {
    // 1 + 2: pre-flight, no side effects
    const toRestore: BackupDocumentEntry[] = [];
    let skippedDocuments = 0;
    const seenIds = new Set<string>();
    let existingIds: Set<string> | null = await documentRepository.getAllIds();
    for (const docEntry of manifest.documents) {
      if (seenIds.has(docEntry.id) || existingIds.has(docEntry.id)) {
        skippedDocuments += 1;
        continue;
      }
      seenIds.add(docEntry.id);
      for (const p of docEntry.pages) {
        if (!entries.has(p.originalPath)) {
          throw new Error(`Missing page image in backup: ${p.originalPath}`);
        }
      }
      toRestore.push(docEntry);
    }
    existingIds.clear();
    existingIds = null;

    const totalPages = toRestore.reduce((acc, d) => acc + d.pages.length, 0);
    const remainingRefs = new Map<string, number>();
    for (const d of toRestore) {
      for (const p of d.pages) remainingRefs.set(p.originalPath, (remainingRefs.get(p.originalPath) ?? 0) + 1);
    }

    // 3: stage files
    const staged: string[] = [];
    const prepared: RestoredDocumentInput[] = [];
    const ocrRecords: {
      pageId: string;
      entry: NonNullable<BackupPageEntry['ocrText']>;
      key: string;
      languages: string[];
      annotations?: PageAnnotation[];
    }[] = [];
    const usedPageIds = new Set<string>(await documentRepository.getAllPageIds());
    let stagedPages = 0;
    try {
      for (const docEntry of toRestore) {
        const pages: RestoredDocumentInput['pages'] = [];
        const ordered = [...docEntry.pages].sort((a, b) => a.pageNumber - b.pageNumber);
        for (const p of ordered) {
          const imgBytes = entries.get(p.originalPath)!;
          const savedUri = await storageService.writeBase64(uint8ToBase64(imgBytes), `doc_restore_p${p.pageNumber}`, 'jpg');
          staged.push(savedUri);
          const left = (remainingRefs.get(p.originalPath) ?? 1) - 1;
          remainingRefs.set(p.originalPath, left);
          if (left <= 0) entries.delete(p.originalPath); // release the buffer as soon as it is on disk

          let resolvedPageId = p.id;
          if (!resolvedPageId || usedPageIds.has(resolvedPageId)) {
            resolvedPageId = `page_restored_${Math.random().toString(36).substring(2, 9)}_${Date.now()}_${stagedPages}`;
          }
          usedPageIds.add(resolvedPageId);

          pages.push({
            id: resolvedPageId,
            originalUri: savedUri,
            filter: p.filter,
            rotation: p.rotation,
            corners: p.corners,
            pageFormat: p.pageFormat,
            adjustments: p.adjustments,
            annotations: p.annotations,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
          });

          if (p.ocrText) {
            const parsedLangs = (p.ocrText.languages ?? '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            const resolvedLangs = parsedLangs.length > 0 ? parsedLangs : [...DEFAULT_OCR_LANGUAGES];
            // v2 manifests only contain text that was current at backup time → re-key it for the new
            // file name (ocrKey hashes the file URI, so the old key never matches a restored page).
            // v1 manifests cannot be verified: their key is kept as it was and simply counts as stale.
            const key =
              manifest.version >= 2
                ? ocrKey({ originalUri: savedUri, corners: p.corners, rotation: p.rotation }, resolvedLangs)
                : p.ocrText.ocrKey;
            ocrRecords.push({
              pageId: resolvedPageId,
              entry: p.ocrText,
              key,
              languages: resolvedLangs,
              annotations: p.annotations,
            });
          }

          stagedPages += 1;
          onProgress?.(stagedPages, Math.max(1, totalPages));
        }
        prepared.push({
          id: docEntry.id,
          title: docEntry.title,
          folderId: null, // resolved inside the transaction
          isFavorite: docEntry.isFavorite,
          tags: docEntry.tags,
          titleAuto: docEntry.titleAuto,
          deletedAt: docEntry.deletedAt ?? null,
          createdAt: docEntry.createdAt,
          updatedAt: docEntry.updatedAt,
          pages,
        });
      }

      // 4: one transaction for every database write
      const db = await getDatabase();
      const counts = { foldersRestored: 0, signaturesRestored: 0 };
      await db.withTransactionAsync(async () => {
        const folderIdMap = new Map<string, string>();
        const existingFolders = await folderRepository.getAll();
        const existingFolderByName = new Map(existingFolders.map((f) => [f.name.toLowerCase(), f.id]));
        for (const f of manifest.folders) {
          const match = existingFolderByName.get(f.name.toLowerCase());
          if (match) {
            folderIdMap.set(f.id, match);
          } else {
            const created = await folderRepository.create(f.name);
            folderIdMap.set(f.id, created.id);
            existingFolderByName.set(f.name.toLowerCase(), created.id);
            counts.foldersRestored += 1;
          }
        }

        const existingSignatures = await signatureRepository.getAll();
        const existingSigNames = new Set(existingSignatures.map((s) => s.name.toLowerCase()));
        for (const sig of manifest.signatures) {
          if (existingSigNames.has(sig.name.toLowerCase())) continue;
          existingSigNames.add(sig.name.toLowerCase());
          if (sig.imagePngBase64) {
            await signatureRepository.createFromPhoto({
              name: sig.name,
              imagePngBase64: sig.imagePngBase64,
              aspectRatio: sig.aspectRatio,
              color: sig.color,
            });
          } else {
            await signatureRepository.createFromStrokes({ name: sig.name, strokes: sig.strokes, color: sig.color });
          }
          counts.signaturesRestored += 1;
        }

        for (let i = 0; i < prepared.length; i++) {
          const oldFolderId = toRestore[i].folderId;
          await documentRepository.insertRestoredDocument({
            ...prepared[i],
            folderId: oldFolderId ? folderIdMap.get(oldFolderId) ?? null : null,
          });
        }

        for (const rec of ocrRecords) {
          let lines: OcrLine[] = [];
          try {
            const parsed: unknown = JSON.parse(rec.entry.linesJson);
            lines = Array.isArray(parsed) ? (parsed as OcrLine[]) : [];
          } catch {
            lines = [];
          }
          await pageTextRepository.save(rec.pageId, {
            key: rec.key,
            engine: rec.entry.engine,
            languages: rec.languages,
            lines,
            annotations: rec.annotations,
          });
        }
      });

      return {
        foldersRestored: counts.foldersRestored,
        documentsRestored: prepared.length,
        pagesRestored: stagedPages,
        signaturesRestored: counts.signaturesRestored,
        skippedDocuments,
      };
    } catch (err) {
      // 5: roll the disk back; the transaction already rolled the database back
      for (const uri of staged) {
        try {
          await storageService.deleteFile(uri);
        } catch {
          // best effort
        }
      }
      throw err;
    }
  }

  private async pickBackupFile(): Promise<string> {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['application/zip', 'public.zip-archive'],
      copyToCacheDirectory: true,
    });

    if (result.canceled || !result.assets?.[0]?.uri) {
      throw new Error('cancelled');
    }
    return result.assets[0].uri;
  }

  async pickAndRestoreBackup(
    onProgress?: (current: number, total: number) => void
  ): Promise<{ manifest: BackupManifest; summary: RestoreSummary }> {
    const fileUri = await this.pickBackupFile();
    try {
      const archive = await this.loadArchive(fileUri);
      const summary = await this.restoreArchive(archive, onProgress);
      return { manifest: archive.manifest, summary };
    } finally {
      await storageService.deleteTempFile(fileUri);
    }
  }
}

export const backupService = new BackupService();
