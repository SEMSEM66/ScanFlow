import type { PageContentAnalysis } from '../imaging/blankAndOrientation';
import type { DocumentPage, FilterType, NewPageInput } from '../types';
import { documentRepository } from './DocumentRepository';
import { imagePipeline, type ImportOptions } from './ImagePipelineService';
import { storageService } from './StorageService';

export class ImportAbortedError extends Error {
  constructor() {
    super('Import aborted');
    this.name = 'AbortError';
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err instanceof ImportAbortedError);
}

const analysesByResult = new WeakMap<NewPageInput[], (PageContentAnalysis | null)[]>();

/** Returns the per-page content analysis collected during `importPages`, if available. */
export function getImportContentAnalyses(pages: NewPageInput[]): (PageContentAnalysis | null)[] | undefined {
  return analysesByResult.get(pages);
}

const inFlightPreviews = new Map<string, Promise<DocumentPage | null>>();

/**
 * Resolves a route `initialPage` query param (1-based page number or clamped index)
 * to a valid 0-based page index, or `-1` when no valid initial page is given.
 */
export function resolveInitialPageIndex(initialPage: string | undefined, pageCount: number): number {
  if (pageCount <= 0 || initialPage === undefined) return -1;
  const pageNum = parseInt(initialPage, 10);
  if (Number.isNaN(pageNum)) return -1;
  return pageNum >= 1 && pageNum <= pageCount
    ? pageNum - 1
    : Math.max(0, Math.min(pageCount - 1, pageNum));
}

/**
 * Makes sure a page has an up-to-date rendered preview (and a proxy).
 * Safe against concurrent edits: deduplicates concurrent in-flight renders
 * for the same pageId and only stores a render if the page state still matches.
 */
export async function ensurePagePreview(pageId: string): Promise<DocumentPage | null> {
  const existing = inFlightPreviews.get(pageId);
  if (existing) return existing;

  const promise = (async () => {
    try {
      await documentRepository.waitForPageWrites(pageId);
      let page = await documentRepository.getPage(pageId);
      if (!page) return null;
      if (!page.proxyUri || !(await storageService.exists(page.proxyUri))) {
        const src = await imagePipeline.ensureProxy(page);
        if (src.changed || src.proxyUri !== page.proxyUri) {
          await documentRepository.replacePageSource(page.id, { originalUri: src.originalUri, proxyUri: src.proxyUri });
        }
        page = await documentRepository.getPage(pageId);
        if (!page) return null;
      }
      const key = imagePipeline.previewKey(page);
      if (page.renderKey === key && (await storageService.exists(page.previewUri))) return page;
      const r = await imagePipeline.renderPreview(page);
      const latest = await documentRepository.getPage(pageId);
      if (!latest || imagePipeline.previewKey(latest) !== r.key) {
        await storageService.deleteFile(r.uri);
        return latest;
      }
      await documentRepository.setPreview(pageId, r.uri, r.key);
      return { ...latest, previewUri: r.uri, renderKey: r.key };
    } finally {
      inFlightPreviews.delete(pageId);
    }
  })();

  inFlightPreviews.set(pageId, promise);
  return promise;
}

/**
 * Imports camera / library / scanner images through the pipeline (EXIF bake,
 * proxy, optional edge detection). Default filter for new scans: Auto.
 * Pages without a detected document keep the full image (corners = null).
 * If one image fails, the files of the pages imported so far are removed.
 */
export async function importPages(
  uris: string[],
  onProgress?: (current: number, total: number) => void,
  options: ImportOptions & { defaultFilter?: FilterType; signal?: AbortSignal } = {}
): Promise<NewPageInput[]> {
  const out: NewPageInput[] = [];
  const analyses: (PageContentAnalysis | null)[] = [];
  const filter: FilterType = options.defaultFilter ?? 'auto';
  try {
    for (let i = 0; i < uris.length; i++) {
      if (options.signal?.aborted) {
        throw new ImportAbortedError();
      }
      onProgress?.(i + 1, uris.length);
      const img = await imagePipeline.importImage(uris[i], options);
      out.push({
        originalUri: img.originalUri,
        proxyUri: img.proxyUri,
        corners: img.detection?.detected ? img.detection.corners : null,
        filter,
        rotation: 0,
        pageFormat: 'auto',
      });
      analyses.push(img.contentAnalysis ?? null);
      if (options.signal?.aborted) {
        throw new ImportAbortedError();
      }
    }
  } catch (err) {
    await discardImportedPages(out);
    throw err;
  }
  analysesByResult.set(out, analyses);
  return out;
}

/** Deletes the stored files of imported pages that never made it into the database. */
export async function discardImportedPages(pages: NewPageInput[]): Promise<void> {
  for (const p of pages) {
    await storageService.deleteFile(p.originalUri);
    if (p.proxyUri && p.proxyUri !== p.originalUri) await storageService.deleteFile(p.proxyUri);
  }
}
