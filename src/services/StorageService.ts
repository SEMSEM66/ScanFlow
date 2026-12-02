import * as FileSystem from 'expo-file-system/legacy';
import { isSafeCachePath, isSafeStoredPath } from '../security/pathGuard';
import { safeWarn } from '../utils/safeLog';

/** Sub-directories below scanflow/ (originals stay in the root for v1 compatibility). */
export type StorageArea = 'proxies' | 'renders';

export class StorageService {
  private baseDir: string = `${FileSystem.documentDirectory || ''}scanflow/`;

  /** Temporary export files (PDF/JPG) – cleared by iOS when space is needed. */
  get exportDir(): string {
    return `${FileSystem.cacheDirectory || ''}scanflow-export/`;
  }

  /** Temporary page images for text recognition – deleted right after use. */
  get ocrTempDir(): string {
    return `${FileSystem.cacheDirectory || ''}scanflow-ocr/`;
  }

  /** Temporary backup archive staging directory. */
  get backupTempDir(): string {
    return `${FileSystem.cacheDirectory || ''}scanflow-backups/`;
  }

  /** Writes a temporary file below the cache directory (remove it with deleteTempFile). */
  async writeTempBase64(base64: string, prefix: string, extension: string): Promise<string> {
    const dir = await this.ensureDir(this.ocrTempDir);
    const random = Math.random().toString(36).substring(2, 8);
    const target = `${dir}${prefix.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}_${random}.${extension}`;
    await FileSystem.writeAsStringAsync(target, base64, { encoding: FileSystem.EncodingType.Base64 });
    return target;
  }

  async ensureDir(dir: string): Promise<string> {
    const info = await FileSystem.getInfoAsync(dir);
    if (!info.exists) await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    return dir;
  }

  areaDir(area: StorageArea): string {
    return `${this.baseDir}${area}/`;
  }

  /** New unique file path in the storage root or an area. */
  async newFilePath(prefix: string, extension: string, area?: StorageArea): Promise<string> {
    const dir = area ? await this.ensureDir(this.areaDir(area)) : await this.initStorageDirectory();
    const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_');
    const random = Math.random().toString(36).substring(2, 8);
    return `${dir}${cleanPrefix}_${Date.now()}_${random}.${extension}`;
  }

  /** Moves a (temporary) file into app storage. */
  async moveInto(sourceUri: string, prefix: string, area?: StorageArea): Promise<string> {
    const ext = sourceUri.split('.').pop()?.split('?')[0] || 'jpg';
    const target = await this.newFilePath(prefix, ext, area);
    await FileSystem.moveAsync({ from: sourceUri, to: target });
    return target;
  }

  async writeBase64(base64: string, prefix: string, extension: string, area?: StorageArea): Promise<string> {
    const target = await this.newFilePath(prefix, extension, area);
    await FileSystem.writeAsStringAsync(target, base64, { encoding: FileSystem.EncodingType.Base64 });
    return target;
  }

  async readBase64(uri: string): Promise<string> {
    return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  }

  async exists(uri: string | null | undefined): Promise<boolean> {
    if (!uri) return false;
    try {
      const info = await FileSystem.getInfoAsync(uri);
      return info.exists;
    } catch {
      return false;
    }
  }

  async fileSize(uri: string): Promise<number> {
    const info = await FileSystem.getInfoAsync(uri);
    return info.exists && !info.isDirectory ? info.size ?? 0 : 0;
  }

  private isPathSafe(path: string): boolean {
    if (!FileSystem.documentDirectory) return false;
    return isSafeStoredPath(path, this.baseDir);
  }

  async initStorageDirectory(): Promise<string> {
    const dirInfo = await FileSystem.getInfoAsync(this.baseDir);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(this.baseDir, { intermediates: true });
    }
    return this.baseDir;
  }

  /** True if the file lives inside app storage (scanflow/). */
  isStored(uri: string): boolean {
    return this.isPathSafe(uri);
  }

  /** Copies a file into app storage. */
  async saveImage(sourceUri: string, prefix: string = 'page', area?: StorageArea): Promise<string> {
    const extension = sourceUri.split('.').pop()?.split('?')[0] || 'jpg';
    const targetUri = await this.newFilePath(prefix, extension, area);

    await FileSystem.copyAsync({
      from: sourceUri,
      to: targetUri,
    });

    return targetUri;
  }

  /**
   * Deletes a file inside app storage (paths outside it are refused).
   *
   * There is deliberately no "overwrite with zeros" pass: on APFS / flash
   * storage an overwrite is written to new blocks (copy-on-write, wear
   * levelling), so it would not destroy the old content and only cost time.
   * Protection at rest comes from iOS Data Protection, which encrypts app
   * files as long as a device passcode is set.
   */
  async deleteFile(fileUri: string): Promise<void> {
    try {
      if (!this.isPathSafe(fileUri)) {
        safeWarn('[StorageService] Blocked unauthorized path deletion:', fileUri);
        return;
      }
      const info = await FileSystem.getInfoAsync(fileUri);
      if (info.exists && !info.isDirectory) {
        await FileSystem.deleteAsync(fileUri, { idempotent: true });
      }
    } catch (err) {
      safeWarn('[StorageService] Failed to delete file:', err);
    }
  }

  /**
   * Removes a temporary file from the app's cache directory (camera photos,
   * document-scanner pages, picker copies) once it has been imported. Files
   * outside the cache directory are never touched.
   */
  async deleteTempFile(fileUri: string): Promise<void> {
    const cacheDir = FileSystem.cacheDirectory;
    if (!cacheDir || !isSafeCachePath(fileUri, cacheDir)) return;
    try {
      await FileSystem.deleteAsync(fileUri, { idempotent: true });
    } catch (err) {
      safeWarn('[StorageService] Failed to delete temporary file:', err);
    }
  }

  /** Total size of app storage in bytes (recursive: originals, proxies, renders). */
  async getStorageSize(): Promise<number> {
    try {
      await this.initStorageDirectory();
      return await this.dirSize(this.baseDir);
    } catch {
      return 0;
    }
  }

  private async dirSize(dir: string): Promise<number> {
    const entries = await FileSystem.readDirectoryAsync(dir);
    let total = 0;
    const CHUNK_SIZE = 16;
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
      const chunk = entries.slice(i, i + CHUNK_SIZE);
      const infos = await Promise.all(
        chunk.map(async (name) => ({
          name,
          info: await FileSystem.getInfoAsync(`${dir}${name}`),
        }))
      );
      for (const { name, info } of infos) {
        if (!info.exists) continue;
        if (info.isDirectory) total += await this.dirSize(`${dir}${name}/`);
        else total += info.size ?? 0;
      }
    }
    return total;
  }

  /**
   * Removes orphaned preview renders from `scanflow/renders/` that are not
   * referenced by any active page/document and are older than `minAgeMs`.
   * Strictly scoped to `renders/` via `isSafeStoredPath`.
   */
  async pruneOrphanRenders(
    activePreviewUris: ReadonlySet<string>,
    minAgeMs = 5 * 60 * 1000
  ): Promise<number> {
    if (!FileSystem.documentDirectory) return 0;
    const rendersDir = this.areaDir('renders');
    try {
      const dirInfo = await FileSystem.getInfoAsync(rendersDir);
      if (!dirInfo.exists || !dirInfo.isDirectory) return 0;
      const entries = await FileSystem.readDirectoryAsync(rendersDir);
      const nowMs = Date.now();
      let deleted = 0;

      for (const name of entries) {
        const candidate = `${rendersDir}${name}`;
        if (!isSafeStoredPath(candidate, rendersDir)) {
          safeWarn('[StorageService] Blocked unsafe orphan render path:', candidate);
          continue;
        }
        if (!name.startsWith('prev_')) continue;
        if (activePreviewUris.has(candidate)) continue;

        const info = await FileSystem.getInfoAsync(candidate);
        if (!info.exists || info.isDirectory) continue;

        if (
          typeof info.modificationTime !== 'number' ||
          !Number.isFinite(info.modificationTime) ||
          info.modificationTime <= 1_000_000_000
        ) {
          continue;
        }
        const modMs = info.modificationTime * 1000;
        if (nowMs < modMs || nowMs - modMs < minAgeMs) continue;

        await FileSystem.deleteAsync(candidate, { idempotent: true });
        deleted += 1;
      }

      return deleted;
    } catch (err) {
      safeWarn('[StorageService] Failed to prune orphan renders:', err);
      return 0;
    }
  }

  /** Removes temporary export files (PDF/JPG), leftover OCR page images, and backup staging archives. */
  async clearCaches(): Promise<void> {
    for (const dir of [this.exportDir, this.ocrTempDir, this.backupTempDir]) {
      try {
        await FileSystem.deleteAsync(dir, { idempotent: true });
      } catch {
        // ignore
      }
    }
  }

  private async deleteTree(dir: string): Promise<void> {
    const entries = await FileSystem.readDirectoryAsync(dir);
    for (const name of entries) {
      const info = await FileSystem.getInfoAsync(`${dir}${name}`);
      if (info.isDirectory) await this.deleteTree(`${dir}${name}/`);
      else await this.deleteFile(`${dir}${name}`);
    }
  }

  async clearAllStorage(): Promise<void> {
    try {
      const dirInfo = await FileSystem.getInfoAsync(this.baseDir);
      if (dirInfo.exists) {
        // Delete all individual files first (incl. sub-directories)
        await this.deleteTree(this.baseDir);
        await FileSystem.deleteAsync(this.baseDir, { idempotent: true });
        await this.initStorageDirectory();
      }
    } catch (err) {
      safeWarn('[StorageService] Failed to clear storage:', err);
    }
  }
}

export const storageService = new StorageService();
