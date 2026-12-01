import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { ScanFlowOcr } from '../../modules/scanflow-ocr';
import { isUnlocked } from '../entitlements';
import { isSafeIncomingFileUrl, stripUriQueryAndFragment } from '../security/pathGuard';
import { safeError } from '../utils/safeLog';
import { ocrService } from './OcrService';
import { saveScan } from './ScanImportService';
import { storageService } from './StorageService';

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export type PdfImportOutcome =
  | { status: 'saved'; documentId: string; created: boolean; pageCount: number }
  | { status: 'unavailable' }
  | { status: 'locked' }
  | { status: 'cancelled' }
  | { status: 'failed'; message?: string };

export const PDF_IMPORT_DPI = 200;

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'bmp', 'tif', 'tiff']);

/** Extracts a human-readable document title from a file URI or filename. */
export function titleFromFileUri(uriOrName: string, fallback = 'Dokument'): string {
  try {
    const rawLast = stripUriQueryAndFragment(uriOrName).split('/').pop() ?? uriOrName;
    const decoded = decodeURIComponent(rawLast);
    const withoutExt = decoded.replace(/\.[a-zA-Z0-9]{2,5}$/, '').trim();
    return withoutExt.length > 0 ? withoutExt : fallback;
  } catch {
    return fallback;
  }
}

export function isPdfUri(uri: string, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase() === 'application/pdf') return true;
  const clean = stripUriQueryAndFragment(uri).toLowerCase();
  return clean.endsWith('.pdf');
}

export function isImageUri(uri: string, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('image/')) return true;
  const clean = stripUriQueryAndFragment(uri);
  const ext = clean.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_EXTENSIONS.has(ext);
}

const yieldToUi = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export class PdfToolkitService {
  /**
   * True when native PDFKit page rasterization (`renderPdfPageAsync`) is
   * available (installed IPA build, not Expo Go).
   */
  get canImportPdf(): boolean {
    return (
      isUnlocked('pdf_import') &&
      ScanFlowOcr !== null &&
      typeof ScanFlowOcr.renderPdfPageAsync === 'function' &&
      typeof ScanFlowOcr.getPdfInfoAsync === 'function'
    );
  }

  /**
   * Imports a single PDF file into ScanFlow by rasterizing its pages serially
   * at 200 dpi (memory-safe even for 50+ page PDFs) and storing them as a
   * ScanFlow document, then kicking background OCR.
   */
  async importPdfFile(
    sourceUri: string,
    options: {
      title?: string;
      documentId?: string;
      folderId?: string | null;
      signal?: AbortSignal;
      onProgress?: (current: number, total: number) => void;
    } = {}
  ): Promise<PdfImportOutcome> {
    if (!this.canImportPdf) {
      await this.cleanupExternalCopy(sourceUri);
      return { status: 'unavailable' };
    }

    const native = ScanFlowOcr!;
    const resumeOcr = ocrService.hold();
    const renderedUris: string[] = [];
    let workingUri = sourceUri;

    try {
      if (options.signal?.aborted) {
        return { status: 'cancelled' };
      }

      // Ensure the source file is in a readable sandbox path; if it came from Documents/Inbox, copy to cache
      workingUri = await this.stageIntoCacheIfNeeded(sourceUri, 'pdf');

      const info = await native.getPdfInfoAsync!(workingUri);
      if (info.isLocked) {
        return { status: 'locked' };
      }
      if (!info || info.pageCount <= 0) {
        return { status: 'failed' };
      }

      const tempDir = await storageService.ensureDir(storageService.ocrTempDir);
      const batchId = `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const totalSteps = info.pageCount * 2;

      for (let i = 0; i < info.pageCount; i++) {
        if (options.signal?.aborted) {
          return { status: 'cancelled' };
        }
        options.onProgress?.(i + 1, totalSteps);
        const pageUri = `${tempDir}pdf_import_${batchId}_p${i + 1}.jpg`;
        await native.renderPdfPageAsync!(workingUri, i, PDF_IMPORT_DPI, pageUri);
        renderedUris.push(pageUri);
        if (options.signal?.aborted) {
          return { status: 'cancelled' };
        }
        await yieldToUi();
      }

      const resolvedTitle =
        options.title?.trim() ||
        info.title?.trim() ||
        titleFromFileUri(sourceUri, 'PDF');

      const saved = await saveScan({
        uris: renderedUris,
        detect: false,
        defaultFilter: 'original',
        title: resolvedTitle,
        documentId: options.documentId,
        folderId: options.folderId,
        signal: options.signal,
        onProgress: (current) => options.onProgress?.(info.pageCount + current, totalSteps),
      });

      return {
        status: 'saved',
        documentId: saved.documentId,
        created: saved.created,
        pageCount: saved.pageIds.length,
      };
    } catch (err) {
      if (isAbortError(err) || options.signal?.aborted) {
        return { status: 'cancelled' };
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('password-locked')) {
        return { status: 'locked' };
      }
      safeError('[PdfToolkitService] importPdfFile failed:', err);
      return { status: 'failed', message: msg };
    } finally {
      for (const u of renderedUris) {
        await storageService.deleteTempFile(u);
      }
      await this.cleanupExternalCopy(sourceUri);
      if (workingUri !== sourceUri) {
        await storageService.deleteTempFile(workingUri);
      }
      resumeOcr();
      ocrService.kick(400);
    }
  }

  /**
   * Imports one or more image files (from Files picker or "Open in ScanFlow")
   * with edge detection enabled.
   */
  async importImageFiles(
    sourceUris: string[],
    options: {
      title: string;
      documentId?: string;
      folderId?: string | null;
      signal?: AbortSignal;
      onProgress?: (current: number, total: number) => void;
    }
  ): Promise<PdfImportOutcome> {
    const stagedUris: string[] = [];
    try {
      if (options.signal?.aborted) {
        return { status: 'cancelled' };
      }
      for (const u of sourceUris) {
        const ext = stripUriQueryAndFragment(u).split('.').pop() || 'jpg';
        stagedUris.push(await this.stageIntoCacheIfNeeded(u, ext));
      }
      const saved = await saveScan({
        uris: stagedUris,
        detect: true,
        title: options.title,
        documentId: options.documentId,
        folderId: options.folderId,
        signal: options.signal,
        onProgress: options.onProgress,
      });
      ocrService.kick(400);
      return {
        status: 'saved',
        documentId: saved.documentId,
        created: saved.created,
        pageCount: saved.pageIds.length,
      };
    } catch (err) {
      if (isAbortError(err) || options.signal?.aborted) {
        return { status: 'cancelled' };
      }
      safeError('[PdfToolkitService] importImageFiles failed:', err);
      return { status: 'failed' };
    } finally {
      for (const u of sourceUris) {
        await this.cleanupExternalCopy(u);
      }
      for (const u of stagedUris) {
        await storageService.deleteTempFile(u);
      }
    }
  }

  /**
   * Opens the iOS Files picker (`expo-document-picker`) for PDFs and images,
   * then imports the chosen file(s) into ScanFlow.
   */
  async pickAndImportFiles(options: {
    defaultTitle: string;
    documentId?: string;
    folderId?: string | null;
    signal?: AbortSignal;
    onProgress?: (current: number, total: number) => void;
  }): Promise<PdfImportOutcome> {
    if (options.signal?.aborted) {
      return { status: 'cancelled' };
    }
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'image/*'],
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets || picked.assets.length === 0) {
      return { status: 'cancelled' };
    }

    const allAssets = picked.assets;
    try {
      if (options.signal?.aborted) {
        return { status: 'cancelled' };
      }
      const pdfAssets = allAssets.filter((a) => isPdfUri(a.name || a.uri, a.mimeType));
      const imageAssets = allAssets.filter((a) => !isPdfUri(a.name || a.uri, a.mimeType));

      if (pdfAssets.length > 0 && !this.canImportPdf) {
        return { status: 'unavailable' };
      }

      let lastOutcome: PdfImportOutcome | null = null;
      let targetDocId = options.documentId;

      if (imageAssets.length > 0) {
        const firstImageTitle =
          imageAssets.length === 1 && imageAssets[0].name
            ? titleFromFileUri(imageAssets[0].name, options.defaultTitle)
            : options.defaultTitle;
        const imgOutcome = await this.importImageFiles(
          imageAssets.map((a) => a.uri),
          {
            title: firstImageTitle,
            documentId: targetDocId,
            folderId: options.folderId,
            signal: options.signal,
            onProgress: options.onProgress,
          }
        );
        if (imgOutcome.status !== 'saved') {
          return imgOutcome;
        }
        lastOutcome = imgOutcome;
        if (options.documentId) {
          targetDocId = imgOutcome.documentId;
        }
      }

      for (const pdf of pdfAssets) {
        if (options.signal?.aborted) {
          return { status: 'cancelled' };
        }
        const pdfTitle = pdf.name ? titleFromFileUri(pdf.name, options.defaultTitle) : undefined;
        const pdfOutcome = await this.importPdfFile(pdf.uri, {
          title: pdfTitle,
          documentId: targetDocId,
          folderId: options.folderId,
          signal: options.signal,
          onProgress: options.onProgress,
        });
        if (pdfOutcome.status !== 'saved') {
          return pdfOutcome;
        }
        lastOutcome = pdfOutcome;
      }

      return lastOutcome ?? { status: 'cancelled' };
    } finally {
      for (const asset of allAssets) {
        await storageService.deleteTempFile(asset.uri);
      }
    }
  }

  /**
   * Handles an incoming `file://` URL when a user selects "Open in ScanFlow"
   * or shares a PDF/image to ScanFlow from Files, Mail, Safari, etc.
   * Returns `null` if the URL is not a local file URL or violates sandbox safety.
   */
  async handleIncomingUrl(
    url: string,
    options: {
      defaultTitle: string;
      onProgress?: (current: number, total: number) => void;
    }
  ): Promise<PdfImportOutcome | null> {
    const docDir = FileSystem.documentDirectory ?? undefined;
    const cacheDir = FileSystem.cacheDirectory ?? undefined;
    if (!url || !isSafeIncomingFileUrl(url, docDir, cacheDir)) {
      return null;
    }
    if (isPdfUri(url)) {
      return this.importPdfFile(url, {
        title: titleFromFileUri(url, options.defaultTitle),
        onProgress: options.onProgress,
      });
    }
    if (isImageUri(url)) {
      return this.importImageFiles([url], {
        title: titleFromFileUri(url, options.defaultTitle),
        onProgress: options.onProgress,
      });
    }
    return null;
  }

  private async stageIntoCacheIfNeeded(uri: string, extension: string): Promise<string> {
    const cacheDir = FileSystem.cacheDirectory;
    if (cacheDir && uri.startsWith(cacheDir)) {
      return uri;
    }
    const dir = await storageService.ensureDir(storageService.ocrTempDir);
    const cleanExt = extension.replace(/[^a-zA-Z0-9]/g, '') || 'tmp';
    const target = `${dir}incoming_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${cleanExt}`;
    await FileSystem.copyAsync({ from: uri, to: target });
    return target;
  }

  /**
   * Cleans up temporary files in `cache/` or `Documents/Inbox/` (created by iOS
   * when opening a file from another app with `LSSupportsOpeningDocumentsInPlace = false`).
   */
  private async cleanupExternalCopy(uri: string): Promise<void> {
    if (!uri) return;
    await storageService.deleteTempFile(uri);
    const docDir = FileSystem.documentDirectory;
    const cacheDir = FileSystem.cacheDirectory ?? undefined;
    if (docDir && isSafeIncomingFileUrl(uri, docDir, cacheDir)) {
      const cleanUri = stripUriQueryAndFragment(uri);
      const inboxPrefix = `${docDir}Inbox/`;
      if (cleanUri.startsWith(inboxPrefix)) {
        try {
          await FileSystem.deleteAsync(cleanUri, { idempotent: true });
        } catch {
          // ignore
        }
      }
    }
  }
}

export const pdfToolkitService = new PdfToolkitService();
