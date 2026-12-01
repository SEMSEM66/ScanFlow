import type { FilterType, NewPageInput } from '../types';
import { documentRepository } from './DocumentRepository';
import { discardImportedPages, getImportContentAnalyses, importPages } from './PageRenderService';
import { storageService } from './StorageService';
import { haptics } from '../utils/haptics';

/**
 * Stores scanned / imported images as pages – shared by the system document
 * scanner flow, the in-app camera and the photo-library import.
 */

export interface ScanTarget {
  /** Append the pages to this document (otherwise a new document is created). */
  documentId?: string;
  /** Retake: the first image replaces this page, further images are inserted right after it. */
  replacePageId?: string;
  /** Target folder for new documents (defaults to null / root). */
  folderId?: string | null;
}

export interface SaveScanOptions extends ScanTarget {
  /** Source images (temporary files, removed after a successful import). */
  uris: string[];
  /**
   * Run edge detection on each image (camera photos, library images). Off for
   * pages from the system document scanner, which are already cropped and
   * perspective-corrected.
   */
  detect: boolean;
  /** Title of a new document. */
  title: string;
  /** True if the title is auto-generated (allows Smart Naming auto-rename after OCR). */
  titleAuto?: boolean;
  /** Initial filter for newly imported pages (defaults to 'auto'; 'original' for imported PDFs). */
  defaultFilter?: FilterType;
  /** Optional abort signal to cancel an in-flight import cleanly. */
  signal?: AbortSignal;
  onProgress?: (current: number, total: number) => void;
}

export interface SavedScan {
  documentId: string;
  /** True if a new document was created. */
  created: boolean;
  /** New or replaced pages in document order. */
  pageIds: string[];
  /** Pages where no document edge was found (full image kept) – worth a look in the crop screen. */
  undetectedPageIds: string[];
}

/** What the document screen should show after a scan: jump to the new pages, review undetected ones. */
export interface ScanNotice {
  pageIds: string[];
  undetectedPageIds: string[];
  blankPageIds?: string[];
  sidewaysPageIds?: string[];
}

const notices = new Map<string, ScanNotice>();

/**
 * Hand-over from the scan flows to the document screen (which may only get
 * focus later, e.g. after the camera screen closes).
 */
export const scanNotices = {
  push(documentId: string, notice: ScanNotice): void {
    const prev = notices.get(documentId);
    if (!prev) {
      notices.set(documentId, notice);
      return;
    }
    const merged: ScanNotice = {
      pageIds: [...prev.pageIds, ...notice.pageIds],
      undetectedPageIds: [...prev.undetectedPageIds, ...notice.undetectedPageIds],
    };
    if (prev.blankPageIds || notice.blankPageIds) {
      merged.blankPageIds = [...(prev.blankPageIds ?? []), ...(notice.blankPageIds ?? [])];
    }
    if (prev.sidewaysPageIds || notice.sidewaysPageIds) {
      merged.sidewaysPageIds = [...(prev.sidewaysPageIds ?? []), ...(notice.sidewaysPageIds ?? [])];
    }
    notices.set(documentId, merged);
  },
  take(documentId: string): ScanNotice | null {
    const notice = notices.get(documentId) ?? null;
    notices.delete(documentId);
    return notice;
  },
};

/** Pages without detected corners – only meaningful when detection ran. */
function undetectedIds(ids: string[], pages: NewPageInput[], detect: boolean): string[] {
  if (!detect) return [];
  return ids.filter((_, i) => !pages[i]?.corners);
}

/**
 * Imports the images through the pipeline and stores them: as a new document,
 * appended to `documentId`, or as a retake of `replacePageId`.
 */
export async function saveScan(options: SaveScanOptions): Promise<SavedScan> {
  const { uris, detect, title, onProgress, replacePageId } = options;
  if (uris.length === 0) throw new Error('saveScan: no images');

  const replaced = replacePageId ? await documentRepository.getPage(replacePageId) : null;
  if (replacePageId && !replaced) throw new Error(`saveScan: page ${replacePageId} not found`);

  // importPages removes its files again if one image fails or is aborted
  const importOptions: { detect: boolean; defaultFilter?: FilterType; signal?: AbortSignal } = { detect };
  if (options.defaultFilter !== undefined) importOptions.defaultFilter = options.defaultFilter;
  if (options.signal !== undefined) importOptions.signal = options.signal;
  const pages = await importPages(uris, onProgress, importOptions);
  const analyses = typeof getImportContentAnalyses === 'function' ? getImportContentAnalyses(pages) : undefined;
  let result: SavedScan;
  let committedCount = 0;
  try {
    if (options.signal?.aborted) {
      throw new Error('Aborted');
    }
    if (replaced) {
      const [first, ...rest] = pages;
      await documentRepository.replacePageSource(
        replaced.id,
        { originalUri: first.originalUri, proxyUri: first.proxyUri ?? null },
        { corners: first.corners ?? null, rotation: 0, filter: replaced.filter }
      );
      committedCount = 1;
      let extraIds: string[] = [];
      if (rest.length > 0) {
        extraIds = await documentRepository.addPages(replaced.documentId, rest);
        committedCount = pages.length;
        // keep the extra pages next to the retaken one
        const data = await documentRepository.getById(replaced.documentId);
        if (data) {
          const order = data.pages.map((p) => p.id).filter((id) => !extraIds.includes(id));
          order.splice(order.indexOf(replaced.id) + 1, 0, ...extraIds);
          await documentRepository.reorderPages(replaced.documentId, order);
        }
      }
      const pageIds = [replaced.id, ...extraIds];
      result = { documentId: replaced.documentId, created: false, pageIds, undetectedPageIds: undetectedIds(pageIds, pages, detect) };
    } else if (options.documentId) {
      const pageIds = await documentRepository.addPages(options.documentId, pages);
      committedCount = pages.length;
      result = { documentId: options.documentId, created: false, pageIds, undetectedPageIds: undetectedIds(pageIds, pages, detect) };
    } else {
      const doc = await documentRepository.create({
        title,
        titleAuto: options.titleAuto ?? true,
        pages,
        folderId: options.folderId ?? null,
      });
      committedCount = pages.length;
      const data = await documentRepository.getById(doc.id);
      const pageIds = data ? data.pages.map((p) => p.id) : [];
      result = { documentId: doc.id, created: true, pageIds, undetectedPageIds: undetectedIds(pageIds, pages, detect) };
    }
  } catch (err) {
    const uncommitted = pages.slice(committedCount);
    if (uncommitted.length > 0 && typeof discardImportedPages === 'function') {
      await discardImportedPages(uncommitted);
    }
    throw err;
  }

  for (const uri of uris) await storageService.deleteTempFile(uri);
  const blankPageIds = analyses
    ? result.pageIds.filter((_, i) => analyses[i]?.isLikelyBlank === true)
    : [];
  // Debate Guard: never suggest rotating a page that is likely blank
  const sidewaysPageIds = analyses
    ? result.pageIds.filter((_, i) => analyses[i]?.isLikelySideways === true && !analyses[i]?.isLikelyBlank)
    : [];
  const notice: ScanNotice = {
    pageIds: result.pageIds,
    undetectedPageIds: result.undetectedPageIds,
  };
  if (blankPageIds.length > 0) notice.blankPageIds = blankPageIds;
  if (sidewaysPageIds.length > 0) notice.sidewaysPageIds = sidewaysPageIds;
  scanNotices.push(result.documentId, notice);
  void haptics.success();
  return result;
}
