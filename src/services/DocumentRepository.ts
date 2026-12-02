import { getDatabase } from '../db/database';
import {
  Document,
  DocumentPage,
  CreateDocumentInput,
  UpdateDocumentInput,
  DocumentFilterOptions,
  NewPageInput,
  PageEditState,
} from '../types';
import {
  normalizeAdjustments,
  normalizeFilter,
  normalizePageFormat,
  normalizeRotation,
  parseAdjustments,
  parseCorners,
  serializeAdjustments,
  serializeCorners,
} from '../imaging/pageState';
import { parseAnnotations, serializeAnnotations, type PageAnnotation } from '../imaging/annotations';
import type { Adjustments, FilterType, PageFormat, Quad, Rotation } from '../imaging/types';
import { hasTag, parseTags, serializeTags, TRASH_RETENTION_MS } from '../utils/organization';
import { DELETE_PAGE_TEXT_SQL, documentSearchClauses } from '../db/textSearch';
import { planPageExtraction, planPageSplit } from '../db/documentOperations';
import { DEFAULT_OCR_LANGUAGES, ocrKey } from '../ocr/text';
import { storageService } from './StorageService';
import { pageTextRepository } from './PageTextRepository';
import { safeWarn } from '../utils/safeLog';

interface DocumentRow {
  id: string;
  title: string;
  folder_id: string | null;
  page_count: number;
  thumbnail_uri: string | null;
  deleted_at?: number | null;
  is_favorite?: number;
  tags?: string | null;
  title_auto?: number;
  created_at: number;
  updated_at: number;
}

const DOCUMENT_COLUMNS =
  'id, title, folder_id, page_count, thumbnail_uri, deleted_at, is_favorite, tags, title_auto, created_at, updated_at';

function mapDocument(row: DocumentRow): Document {
  return {
    id: row.id,
    title: row.title,
    folderId: row.folder_id,
    pageCount: row.page_count,
    thumbnailUri: row.thumbnail_uri,
    deletedAt: row.deleted_at ?? null,
    isFavorite: Boolean(row.is_favorite),
    tags: parseTags(row.tags),
    titleAuto: Boolean(row.title_auto),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface PageRow {
  id: string;
  document_id: string;
  page_number: number;
  original_uri: string;
  preview_uri: string;
  filter: string;
  rotation: number;
  corners: string | null;
  page_format: string | null;
  adjustments: string | null;
  annotations?: string | null;
  proxy_uri: string | null;
  render_key: string | null;
  legacy_original_uri: string | null;
  created_at: number;
  updated_at: number;
}

const PAGE_COLUMNS =
  'id, document_id, page_number, original_uri, preview_uri, filter, rotation, corners, page_format, adjustments, annotations, proxy_uri, render_key, legacy_original_uri, created_at, updated_at';

function mapPage(p: PageRow): DocumentPage {
  return {
    id: p.id,
    documentId: p.document_id,
    pageNumber: p.page_number,
    originalUri: p.original_uri,
    previewUri: p.preview_uri,
    filter: normalizeFilter(p.filter),
    rotation: normalizeRotation(p.rotation),
    corners: parseCorners(p.corners),
    pageFormat: normalizePageFormat(p.page_format),
    adjustments: parseAdjustments(p.adjustments),
    annotations: parseAnnotations(p.annotations),
    proxyUri: p.proxy_uri,
    renderKey: p.render_key,
    legacyOriginalUri: p.legacy_original_uri,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  };
}

const newId = (prefix: string, i = 0) => `${prefix}_${Math.random().toString(36).substring(2, 9)}_${Date.now()}_${i}`;

/** All files that belong to a page (deduplicated). */
function pageFiles(p: Pick<PageRow, 'original_uri' | 'preview_uri' | 'proxy_uri' | 'legacy_original_uri'>): string[] {
  return Array.from(new Set([p.original_uri, p.preview_uri, p.proxy_uri, p.legacy_original_uri].filter((u): u is string => !!u)));
}

export class DocumentRepository {
  /** Tail of the per-document mutation queue (see `withDocLock`). */
  private docLocks = new Map<string, Promise<void>>();
  /** In-flight page edits by page id (see `waitForPageWrites`). */
  private pageWrites = new Map<string, Set<Promise<unknown>>>();

  /**
   * Serializes page mutations of one document (add / update / replace / delete /
   * reorder / split / preview) so two UI actions can never interleave their
   * read-modify-write cycles. Different documents never block each other.
   */
  private async withDocLock<T>(documentId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.docLocks.get(documentId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    this.docLocks.set(documentId, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.docLocks.get(documentId) === tail) this.docLocks.delete(documentId);
    }
  }

  /** Registers an in-flight edit of `pageIds` so readers can wait for it. */
  private trackPageWrite<T>(pageIds: string[], work: Promise<T>): Promise<T> {
    const settled = work.then(
      () => undefined,
      () => undefined
    );
    for (const id of pageIds) {
      let set = this.pageWrites.get(id);
      if (!set) {
        set = new Set();
        this.pageWrites.set(id, set);
      }
      set.add(settled);
    }
    void settled.then(() => {
      for (const id of pageIds) {
        const set = this.pageWrites.get(id);
        if (!set) continue;
        set.delete(settled);
        if (set.size === 0) this.pageWrites.delete(id);
      }
    });
    return work;
  }

  /**
   * Resolves once every edit of `pageId` that was started before the call has
   * been committed (or has failed). Preview rendering awaits this barrier so it
   * never reads a page row that an in-flight `updatePage` is about to change.
   */
  async waitForPageWrites(pageId: string): Promise<void> {
    for (let guard = 0; guard < 50; guard++) {
      const set = this.pageWrites.get(pageId);
      if (!set || set.size === 0) break;
      await Promise.all(Array.from(set));
    }
    // also drain document-level mutations that were queued before the call (e.g. "apply to all pages")
    try {
      const db = await getDatabase();
      const owner = await db.getFirstAsync<{ document_id: string }>('SELECT document_id FROM pages WHERE id = ?', [pageId]);
      const tail = owner ? this.docLocks.get(owner.document_id) : undefined;
      if (tail) await tail;
    } catch {
      // a missing page / database error must never block rendering
    }
  }

  /** Deletes files, ignoring (already missing / unreadable) failures. */
  private async deleteFilesQuietly(uris: Iterable<string | null | undefined>): Promise<void> {
    for (const uri of new Set(Array.from(uris))) {
      if (!uri) continue;
      try {
        await storageService.deleteFile(uri);
      } catch {
        // best effort – the database no longer references the file
      }
    }
  }

  async getAll(options?: DocumentFilterOptions): Promise<Document[]> {
    const db = await getDatabase();
    const whereClauses: string[] = ['deleted_at IS NULL'];
    const params: (string | number)[] = [];

    if (options?.folderId) {
      whereClauses.push('folder_id = ?');
      params.push(options.folderId);
    }

    if (options?.favoritesOnly) {
      whereClauses.push('is_favorite = 1');
    }

    if (options?.unfiledOnly) {
      whereClauses.push('folder_id IS NULL');
    }

    if (options?.untaggedOnly) {
      whereClauses.push("(tags IS NULL OR tags = '' OR tags = '[]')");
    }

    if (typeof options?.sinceTimestamp === 'number' && Number.isFinite(options.sinceTimestamp)) {
      whereClauses.push('created_at >= ?');
      params.push(options.sinceTimestamp);
    }

    // Every word of the query must occur in the title, tags, or recognized text of a page.
    const search = documentSearchClauses(options?.searchQuery);
    whereClauses.push(...search.clauses);
    params.push(...search.params);

    const whereSql = `WHERE ${whereClauses.join(' AND ')}`;

    let sortClause = 'created_at DESC';
    if (options?.sortBy === 'date_asc') {
      sortClause = 'created_at ASC';
    } else if (options?.sortBy === 'title_asc') {
      sortClause = 'title COLLATE NOCASE ASC';
    } else if (options?.sortBy === 'title_desc') {
      sortClause = 'title COLLATE NOCASE DESC';
    }

    const sql = `
      SELECT ${DOCUMENT_COLUMNS}
      FROM documents
      ${whereSql}
      ORDER BY is_favorite DESC, ${sortClause}
    `;

    const rows = await db.getAllAsync<DocumentRow>(sql, params);
    const docs = rows.map(mapDocument);

    if (options?.tag) {
      const targetTag = options.tag;
      return docs.filter((d) => hasTag(d.tags, targetTag));
    }

    return docs;
  }

  async getById(id: string): Promise<{ document: Document; pages: DocumentPage[] } | null> {
    const db = await getDatabase();

    const docRow = await db.getFirstAsync<DocumentRow>(
      `SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE id = ?`,
      [id]
    );

    if (!docRow) return null;

    const pageRows = await db.getAllAsync<PageRow>(
      `SELECT ${PAGE_COLUMNS} FROM pages WHERE document_id = ? ORDER BY page_number ASC`,
      [id]
    );

    const document = mapDocument(docRow);
    const pages = pageRows.map(mapPage);

    return { document, pages };
  }

  async create(input: CreateDocumentInput): Promise<Document> {
    const db = await getDatabase();
    const docId = newId('doc');
    const now = Date.now();
    await db.runAsync(
      'INSERT INTO documents (id, title, folder_id, page_count, thumbnail_uri, is_favorite, tags, title_auto, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        docId,
        input.title.trim(),
        input.folderId || null,
        0,
        null,
        input.isFavorite ? 1 : 0,
        serializeTags(input.tags),
        input.titleAuto ? 1 : 0,
        now,
        now,
      ]
    );
    try {
      await this.addPages(docId, input.pages);
    } catch (err) {
      // never leave an empty ghost document behind when the pages could not be stored
      await db.runAsync('DELETE FROM documents WHERE id = ?', [docId]).catch(() => undefined);
      throw err;
    }
    const doc = await this.getById(docId);
    return doc!.document;
  }

  /**
   * Appends pages to a document. Files outside app storage are copied in;
   * files already inside scanflow/ (pipeline imports) are used as they are.
   * Returns the ids of the new pages (in order).
   *
   * File copies happen OUTSIDE the SQLite transaction (it must not stay open
   * across slow disk IO). The rows are inserted in one transaction; if anything
   * fails, every file copied by this call is removed again.
   */
  async addPages(documentId: string, pages: NewPageInput[]): Promise<string[]> {
    return this.withDocLock(documentId, async () => {
      const db = await getDatabase();
      const now = Date.now();
      const last = await db.getFirstAsync<{ n: number | null }>('SELECT MAX(page_number) AS n FROM pages WHERE document_id = ?', [documentId]);
      let pageNumber = last?.n ?? 0;
      const ids: string[] = [];
      const copied: string[] = [];
      const rows: unknown[][] = [];
      try {
        for (let i = 0; i < pages.length; i++) {
          const page = pages[i];
          pageNumber++;
          const pageId = newId('page', i);
          ids.push(pageId);
          let originalUri = page.originalUri;
          if (!storageService.isStored(page.originalUri)) {
            originalUri = await storageService.saveImage(page.originalUri, `doc_${documentId}_p${pageNumber}_orig`);
            copied.push(originalUri);
          }
          let previewUri = originalUri;
          if (page.previewUri && page.previewUri !== page.originalUri) {
            if (storageService.isStored(page.previewUri)) {
              previewUri = page.previewUri;
            } else {
              previewUri = await storageService.saveImage(page.previewUri, `doc_${documentId}_p${pageNumber}_prev`);
              copied.push(previewUri);
            }
          }
          rows.push([
            pageId,
            documentId,
            pageNumber,
            originalUri,
            previewUri,
            normalizeFilter(page.filter ?? 'original'),
            normalizeRotation(page.rotation ?? 0),
            serializeCorners(page.corners ?? null),
            normalizePageFormat(page.pageFormat),
            serializeAdjustments(page.adjustments ? normalizeAdjustments(page.adjustments) : null),
            serializeAnnotations(page.annotations),
            page.proxyUri ?? null,
            previewUri !== originalUri ? page.renderKey ?? null : null,
            now,
            now,
          ]);
        }
        await db.withTransactionAsync(async () => {
          for (const params of rows) {
            await db.runAsync(
              `INSERT INTO pages (id, document_id, page_number, original_uri, preview_uri, filter, rotation, corners, page_format, adjustments, annotations, proxy_uri, render_key, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              params as (string | number | null)[]
            );
          }
          await this.refreshSummary(documentId);
        });
      } catch (err) {
        await this.deleteFilesQuietly(copied);
        throw err;
      }
      return ids;
    });
  }


  /** Recomputes page_count and thumbnail (preview of page 1). */
  async refreshSummary(documentId: string): Promise<void> {
    const db = await getDatabase();
    const now = Date.now();
    const count = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM pages WHERE document_id = ?', [documentId]);
    const first = await db.getFirstAsync<{ preview_uri: string }>(
      'SELECT preview_uri FROM pages WHERE document_id = ? ORDER BY page_number ASC LIMIT 1',
      [documentId]
    );
    await db.runAsync('UPDATE documents SET page_count = ?, thumbnail_uri = ?, updated_at = ? WHERE id = ?', [
      count?.n ?? 0,
      first?.preview_uri ?? null,
      now,
      documentId,
    ]);
  }

  async update(id: string, input: UpdateDocumentInput): Promise<void> {
    const db = await getDatabase();
    const now = Date.now();
    const updates: string[] = ['updated_at = ?'];
    const params: (string | number | null)[] = [now];

    if (input.title !== undefined) {
      updates.push('title = ?');
      params.push(input.title.trim());
      if (input.titleAuto === undefined) {
        // User-initiated rename clears the auto-generated title flag so Smart Naming never overwrites it
        updates.push('title_auto = 0');
      }
    }

    if (input.folderId !== undefined) {
      updates.push('folder_id = ?');
      params.push(input.folderId);
    }

    if (input.isFavorite !== undefined) {
      updates.push('is_favorite = ?');
      params.push(input.isFavorite ? 1 : 0);
    }

    if (input.tags !== undefined) {
      updates.push('tags = ?');
      params.push(serializeTags(input.tags));
    }

    if (input.titleAuto !== undefined) {
      updates.push('title_auto = ?');
      params.push(input.titleAuto ? 1 : 0);
    }

    params.push(id);
    await db.runAsync(`UPDATE documents SET ${updates.join(', ')} WHERE id = ?`, params);
  }

  /**
   * Smart Naming hook: updates `title` and clears `title_auto` ONLY if the
   * document still has `title_auto = 1` (never overwrites a user-edited title).
   */
  async applySmartTitleIfAuto(id: string, smartTitle: string): Promise<boolean> {
    const clean = smartTitle.trim();
    if (!clean) return false;
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ title_auto: number }>('SELECT title_auto FROM documents WHERE id = ?', [id]);
    if (!row || !row.title_auto) return false;
    await db.runAsync('UPDATE documents SET title = ?, title_auto = 0, updated_at = ? WHERE id = ? AND title_auto = 1', [
      clean,
      Date.now(),
      id,
    ]);
    return true;
  }

  async toggleFavorite(id: string): Promise<boolean> {
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ is_favorite: number }>('SELECT is_favorite FROM documents WHERE id = ?', [id]);
    const next = row?.is_favorite ? 0 : 1;
    await db.runAsync('UPDATE documents SET is_favorite = ?, updated_at = ? WHERE id = ?', [next, Date.now(), id]);
    return Boolean(next);
  }

  async setFavoriteMany(documentIds: string[], isFavorite: boolean): Promise<void> {
    const db = await getDatabase();
    const now = Date.now();
    const flag = isFavorite ? 1 : 0;
    for (const id of documentIds) {
      await db.runAsync('UPDATE documents SET is_favorite = ?, updated_at = ? WHERE id = ?', [flag, now, id]);
    }
  }

  async setTags(id: string, tags: string[]): Promise<string[]> {
    const serialized = serializeTags(tags);
    const db = await getDatabase();
    await db.runAsync('UPDATE documents SET tags = ?, updated_at = ? WHERE id = ?', [serialized, Date.now(), id]);
    return parseTags(serialized);
  }

  /** Returns all unique tags across active (non-trashed) documents, sorted alphabetically. */
  async getAllTags(): Promise<string[]> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<{ tags: string | null }>(
      'SELECT tags FROM documents WHERE deleted_at IS NULL AND tags IS NOT NULL'
    );
    const seen = new Map<string, string>();
    for (const r of rows) {
      for (const tag of parseTags(r.tags)) {
        const key = tag.toLocaleLowerCase('de-DE');
        if (!seen.has(key)) seen.set(key, tag);
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, 'de'));
  }

  async moveToFolder(documentId: string, folderId: string | null): Promise<void> {
    const db = await getDatabase();
    const now = Date.now();
    await db.runAsync(
      'UPDATE documents SET folder_id = ?, updated_at = ? WHERE id = ?',
      [folderId, now, documentId]
    );
  }

  async moveManyToFolder(documentIds: string[], folderId: string | null): Promise<void> {
    for (const id of documentIds) {
      await this.moveToFolder(id, folderId);
    }
  }

  /** Soft-deletes a document by moving it to the 30-day Trash ("Zuletzt gelöscht"). */
  async delete(id: string): Promise<void> {
    const db = await getDatabase();
    const now = Date.now();
    await db.runAsync('UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);
  }

  async deleteMany(documentIds: string[]): Promise<void> {
    for (const id of documentIds) {
      await this.delete(id);
    }
  }

  /** Returns all documents currently in Trash, newest deletion first. */
  async getTrashed(): Promise<Document[]> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<DocumentRow>(
      `SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    );
    return rows.map(mapDocument);
  }

  async getTrashCount(): Promise<number> {
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM documents WHERE deleted_at IS NOT NULL'
    );
    return row?.n ?? 0;
  }

  /** Restores a trashed document back to the Library (clears `folder_id` if the folder was deleted). */
  async restoreFromTrash(id: string): Promise<void> {
    const db = await getDatabase();
    const now = Date.now();
    const doc = await db.getFirstAsync<{ folder_id: string | null }>(
      'SELECT folder_id FROM documents WHERE id = ?',
      [id]
    );
    let validFolderId: string | null = doc?.folder_id ?? null;
    if (validFolderId) {
      const folderExists = await db.getFirstAsync<{ id: string }>('SELECT id FROM folders WHERE id = ?', [
        validFolderId,
      ]);
      if (!folderExists) validFolderId = null;
    }
    await db.runAsync(
      'UPDATE documents SET deleted_at = NULL, folder_id = ?, updated_at = ? WHERE id = ?',
      [validFolderId, now, id]
    );
  }

  async restoreManyFromTrash(documentIds: string[]): Promise<void> {
    for (const id of documentIds) {
      await this.restoreFromTrash(id);
    }
  }

  /**
   * Permanently deletes a document and all of its page image files from disk.
   * Database first (one statement, cascades to pages / page_text), files after:
   * a crash in between leaves orphan files at worst, never ghost documents
   * whose page images are gone.
   */
  async permanentlyDelete(id: string): Promise<void> {
    await this.withDocLock(id, async () => {
      const db = await getDatabase();
      const pageRows = await db.getAllAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE document_id = ?`, [id]);
      const files = pageRows.flatMap((page) => pageFiles(page));
      await db.withTransactionAsync(async () => {
        await db.runAsync('DELETE FROM documents WHERE id = ?', [id]);
      });
      await this.deleteFilesQuietly(files);
    });
  }

  /** Permanently deletes all documents currently in Trash. */
  async emptyTrash(): Promise<number> {
    const trashed = await this.getTrashed();
    for (const doc of trashed) {
      await this.permanentlyDelete(doc.id);
    }
    return trashed.length;
  }

  /** Purges trashed documents older than 30 days (`TRASH_RETENTION_MS`). Called on app launch. */
  async purgeExpiredTrash(nowMs = Date.now()): Promise<number> {
    const db = await getDatabase();
    const cutoff = nowMs - TRASH_RETENTION_MS;
    const expired = await db.getAllAsync<{ id: string }>(
      'SELECT id FROM documents WHERE deleted_at IS NOT NULL AND deleted_at <= ?',
      [cutoff]
    );
    for (const row of expired) {
      await this.permanentlyDelete(row.id);
    }
    return expired.length;
  }

  /**
   * Helper that clones a list of existing DocumentPages (files + state) into NewPageInputs.
   * The cloned preview is NOT copied (it is re-rendered on demand: `previewUri`
   * = `originalUri`, `renderKey` = null), which saves a third of the file copies.
   * If a copy fails, the files copied so far are removed again.
   */
  private async clonePages(pages: DocumentPage[]): Promise<NewPageInput[]> {
    const copied: NewPageInput[] = [];
    const copiedFiles: string[] = [];
    try {
      for (const p of pages) {
        const originalUri = await storageService.saveImage(p.originalUri, 'orig_copy');
        copiedFiles.push(originalUri);
        let proxyUri: string | null = null;
        if (p.proxyUri && p.proxyUri !== p.originalUri) {
          proxyUri = await storageService.saveImage(p.proxyUri, 'proxy_copy', 'proxies');
          copiedFiles.push(proxyUri);
        } else if (p.proxyUri) {
          proxyUri = originalUri;
        }
        copied.push({
          originalUri,
          previewUri: originalUri,
          proxyUri,
          renderKey: null,
          filter: p.filter,
          rotation: p.rotation,
          corners: p.corners,
          pageFormat: p.pageFormat,
          adjustments: p.adjustments,
          annotations: p.annotations,
        });
      }
    } catch (err) {
      await this.deleteFilesQuietly(copiedFiles);
      throw err;
    }
    return copied;
  }

  /** Creates a document from cloned pages; removes the cloned files again if that fails. */
  private async createFromClones(input: CreateDocumentInput): Promise<Document> {
    try {
      return await this.create(input);
    } catch (err) {
      await this.deleteFilesQuietly(input.pages.flatMap((p) => [p.originalUri, p.proxyUri]));
      throw err;
    }
  }

  /** Copies recognized OCR text rows for matched source/target page pairs, preserving each source page's OCR languages. */
  private async copyOcrTextForPagePairs(pairs: { from: DocumentPage; to: DocumentPage }[]): Promise<void> {
    if (pairs.length === 0) return;
    try {
      const storedByPageId = await pageTextRepository.getByPageIds(pairs.map(({ from }) => from.id));
      const copyItems: { from: string; fromKey: string; to: string; key: string }[] = [];
      for (const { from, to } of pairs) {
        const stored = storedByPageId.get(from.id);
        if (!stored) continue;
        const langs = stored.languages.length > 0 ? stored.languages : DEFAULT_OCR_LANGUAGES;
        copyItems.push({
          from: from.id,
          fromKey: ocrKey(from, langs),
          to: to.id,
          key: ocrKey(to, langs),
        });
      }
      if (copyItems.length > 0) {
        await pageTextRepository.copy(copyItems);
      }
    } catch (err) {
      safeWarn('[DocumentRepository] Recognized text not copied:', err);
    }
  }

  /** Copies recognized OCR text rows from source pages to newly created target pages. */
  private async copyOcrTextForClonedPages(sourcePages: DocumentPage[], targetDocId: string): Promise<void> {
    try {
      const created = await this.getById(targetDocId);
      if (created) {
        const pairs = sourcePages
          .map((p, i) => ({ from: p, to: created.pages[i] }))
          .filter((pair): pair is { from: DocumentPage; to: DocumentPage } => !!pair.to);
        await this.copyOcrTextForPagePairs(pairs);
      }
    } catch (err) {
      safeWarn('[DocumentRepository] Recognized text not copied:', err);
    }
  }

  /** Duplicates a document incl. its files (previews are re-rendered on demand). */
  async duplicate(id: string, copySuffix = 'Kopie'): Promise<Document | null> {
    const existing = await this.getById(id);
    if (!existing) return null;
    const { document, pages } = existing;
    const copied = await this.clonePages(pages);
    const created = await this.createFromClones({ title: `${document.title} (${copySuffix})`, folderId: document.folderId, pages: copied });
    await this.copyOcrTextForClonedPages(pages, created.id);
    return created;
  }

  /**
   * Merges 2+ documents (in the order of `documentIds`) into a new combined
   * document, preserving non-destructive page states, rendered previews, and
   * recognized OCR text. The original documents remain untouched unless the
   * caller deletes them.
   */
  async mergeDocuments(
    documentIds: string[],
    newTitle: string,
    folderId?: string | null
  ): Promise<Document | null> {
    const sourcePages: DocumentPage[] = [];
    let resolvedFolderId: string | null | undefined = folderId;
    for (const docId of documentIds) {
      const data = await this.getById(docId);
      if (!data) continue;
      if (resolvedFolderId === undefined) {
        resolvedFolderId = data.document.folderId;
      }
      sourcePages.push(...data.pages);
    }
    if (sourcePages.length === 0) return null;
    const copied = await this.clonePages(sourcePages);
    const created = await this.createFromClones({
      title: newTitle,
      folderId: resolvedFolderId ?? null,
      pages: copied,
    });
    await this.copyOcrTextForClonedPages(sourcePages, created.id);
    return created;
  }

  /**
   * Extracts a subset of pages from `sourceDocId` (preserving their document
   * order) into a new document, including their files and recognized OCR text.
   */
  async extractPagesToDocument(
    sourceDocId: string,
    selectedPageIds: Iterable<string>,
    newTitle: string
  ): Promise<Document | null> {
    const existing = await this.getById(sourceDocId);
    if (!existing) return null;
    const orderedIds = planPageExtraction(
      existing.pages.map((p) => p.id),
      selectedPageIds
    );
    if (orderedIds.length === 0) return null;
    const pageById = new Map(existing.pages.map((p) => [p.id, p]));
    const pagesToExtract = orderedIds.map((id) => pageById.get(id)!).filter(Boolean);
    const copied = await this.clonePages(pagesToExtract);
    const created = await this.createFromClones({
      title: newTitle,
      folderId: existing.document.folderId,
      pages: copied,
    });
    await this.copyOcrTextForClonedPages(pagesToExtract, created.id);
    return created;
  }

  /**
   * Splits `sourceDocId` at 1-based `splitPageNumber` (>= 2):
   * - Pages 1 .. splitPageNumber - 1 stay in `sourceDocId`
   * - Pages splitPageNumber .. N move into a new document (`newTitle`) in the same folder
   *   (which also inherits Trash state, favorite flag and tags of the source)
   * Since pages are moved in SQLite (`UPDATE pages SET document_id = ?, page_number = ?`),
   * all image files and `page_text` rows stay attached without duplicating storage.
   */
  async splitDocumentAtPage(
    sourceDocId: string,
    splitPageNumber: number,
    newTitle: string
  ): Promise<Document | null> {
    return this.withDocLock(sourceDocId, async () => {
      const existing = await this.getById(sourceDocId);
      if (!existing) return null;
      const plan = planPageSplit(
        existing.pages.map((p) => p.id),
        splitPageNumber
      );
      if (!plan) return null;

      const db = await getDatabase();
      const newDocId = newId('doc');
      const now = Date.now();
      const src = existing.document;

      await db.withTransactionAsync(async () => {
        await db.runAsync(
          'INSERT INTO documents (id, title, folder_id, page_count, thumbnail_uri, deleted_at, is_favorite, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [
            newDocId,
            newTitle.trim(),
            src.folderId,
            0,
            null,
            src.deletedAt ?? null,
            src.isFavorite ? 1 : 0,
            serializeTags(src.tags),
            now,
            now,
          ]
        );
        for (let i = 0; i < plan.movePageIds.length; i++) {
          await db.runAsync('UPDATE pages SET document_id = ?, page_number = ?, updated_at = ? WHERE id = ?', [
            newDocId,
            i + 1,
            now,
            plan.movePageIds[i],
          ]);
        }
        for (let i = 0; i < plan.keepPageIds.length; i++) {
          await db.runAsync('UPDATE pages SET page_number = ?, updated_at = ? WHERE id = ?', [i + 1, now, plan.keepPageIds[i]]);
        }
        await this.refreshSummary(sourceDocId);
        await this.refreshSummary(newDocId);
      });

      const created = await this.getById(newDocId);
      return created ? created.document : null;
    });
  }

  /**
   * Updates the edit state of a page (does not touch files). Changing corners
   * or rotation makes the recognized text stale, so it is purged in the same
   * transaction (it must never stay searchable after a crop-out or rotation).
   */
  updatePage(pageId: string, updates: PageEditState): Promise<void> {
    // tracked synchronously so `waitForPageWrites` sees the edit from the moment it was requested
    return this.trackPageWrite(
      [pageId],
      (async () => {
        const db = await getDatabase();
        const owner = await db.getFirstAsync<{ document_id: string }>('SELECT document_id FROM pages WHERE id = ?', [pageId]);
        if (!owner) return;
        await this.withDocLock(owner.document_id, () => this.updatePageLocked(pageId, updates));
      })()
    );
  }

  private async updatePageLocked(pageId: string, updates: PageEditState, resetRenderKey = false): Promise<void> {
    const db = await getDatabase();
    const current = await db.getFirstAsync<Pick<PageRow, 'corners' | 'rotation'>>(
      'SELECT corners, rotation FROM pages WHERE id = ?',
      [pageId]
    );
    if (!current) return;
    const setClauses: string[] = ['updated_at = ?'];
    const params: (string | number | null)[] = [Date.now()];
    let invalidatesText = false;
    if (updates.filter !== undefined) {
      setClauses.push('filter = ?');
      params.push(normalizeFilter(updates.filter));
    }
    if (updates.rotation !== undefined) {
      const rotation = normalizeRotation(updates.rotation);
      if (rotation !== normalizeRotation(current.rotation)) invalidatesText = true;
      setClauses.push('rotation = ?');
      params.push(rotation);
    }
    if (updates.corners !== undefined) {
      const corners = serializeCorners(updates.corners);
      if (corners !== serializeCorners(parseCorners(current.corners))) invalidatesText = true;
      setClauses.push('corners = ?');
      params.push(corners);
    }
    if (updates.pageFormat !== undefined) {
      setClauses.push('page_format = ?');
      params.push(normalizePageFormat(updates.pageFormat));
    }
    if (updates.adjustments !== undefined) {
      setClauses.push('adjustments = ?');
      params.push(serializeAdjustments(updates.adjustments));
    }
    if (updates.annotations !== undefined) {
      setClauses.push('annotations = ?');
      params.push(serializeAnnotations(updates.annotations));
    }
    if (resetRenderKey) setClauses.push('render_key = NULL');
    params.push(pageId);
    await db.withTransactionAsync(async () => {
      await db.runAsync(`UPDATE pages SET ${setClauses.join(', ')} WHERE id = ?`, params);
      if (invalidatesText) {
        await db.runAsync(DELETE_PAGE_TEXT_SQL, [pageId]);
      } else if (updates.annotations !== undefined) {
        await pageTextRepository.reapplyRedactions(pageId, updates.annotations);
      }
    });
  }

  /** Same edit state for every page of a document (e.g. "apply to all pages"), atomically. */
  async updateAllPages(documentId: string, updates: Pick<PageEditState, 'filter' | 'adjustments'>): Promise<void> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM pages WHERE document_id = ?', [documentId]);
    await this.trackPageWrite(
      rows.map((r) => r.id),
      this.withDocLock(documentId, async () => {
        const now = Date.now();
        const setClauses: string[] = ['updated_at = ?', 'render_key = NULL'];
        const params: (string | number | null)[] = [now];
        if (updates.filter !== undefined) {
          setClauses.push('filter = ?');
          params.push(normalizeFilter(updates.filter));
        }
        if (updates.adjustments !== undefined) {
          setClauses.push('adjustments = ?');
          params.push(serializeAdjustments(updates.adjustments));
        }
        await db.withTransactionAsync(async () => {
          await db.runAsync(`UPDATE pages SET ${setClauses.join(', ')} WHERE document_id = ?`, [...params, documentId]);
        });
      })
    );
  }

  /**
   * Duplicates a single page in-place right after the source page (`pageNumber + 1`),
   * cloning its stored files with rollback cleanup, renumbering subsequent pages
   * transactionally, preserving OCR text, and refreshing the document summary.
   */
  async duplicatePage(pageId: string): Promise<DocumentPage | null> {
    const db = await getDatabase();
    const owner = await db.getFirstAsync<{ document_id: string }>('SELECT document_id FROM pages WHERE id = ?', [pageId]);
    if (!owner) return null;

    return this.trackPageWrite(
      [pageId],
      this.withDocLock(owner.document_id, async () => {
      const row = await db.getFirstAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`, [pageId]);
      if (!row) return null;
      const sourcePage = mapPage(row);
      const [cloned] = await this.clonePages([sourcePage]);
      const newPageId = newId('page');
      const now = Date.now();

      try {
        await db.withTransactionAsync(async () => {
          const existing = await db.getAllAsync<{ id: string }>(
            'SELECT id FROM pages WHERE document_id = ? ORDER BY page_number ASC',
            [row.document_id]
          );
          const idx = existing.findIndex((r) => r.id === pageId);
          const insertPos = idx >= 0 ? idx + 1 : existing.length;

          await db.runAsync(
            `INSERT INTO pages (id, document_id, page_number, original_uri, preview_uri, filter, rotation, corners, page_format, adjustments, annotations, proxy_uri, render_key, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
            [
              newPageId,
              row.document_id,
              insertPos + 1,
              cloned.originalUri,
              cloned.previewUri ?? cloned.originalUri,
              normalizeFilter(cloned.filter ?? 'original'),
              normalizeRotation(cloned.rotation ?? 0),
              serializeCorners(cloned.corners ?? null),
              normalizePageFormat(cloned.pageFormat),
              serializeAdjustments(cloned.adjustments ? normalizeAdjustments(cloned.adjustments) : null),
              serializeAnnotations(cloned.annotations),
              cloned.proxyUri ?? null,
              now,
              now,
            ]
          );

          const orderedIds = [
            ...existing.slice(0, insertPos).map((r) => r.id),
            newPageId,
            ...existing.slice(insertPos).map((r) => r.id),
          ];
          await this.writeOrderRows(db, orderedIds);
          await this.refreshSummary(row.document_id);
        });
      } catch (err) {
        await this.deleteFilesQuietly([cloned.originalUri, cloned.proxyUri]);
        throw err;
      }

      const newPage = await this.getPage(newPageId);
      if (newPage) {
        await this.copyOcrTextForPagePairs([{ from: sourcePage, to: newPage }]);
      }
      return newPage;
    })
    );
  }

  /**
   * Applies edit updates (filter, rotation, corners, pageFormat, adjustments, annotations)
   * to a selected subset of pages within a document atomically under `withDocLock` + `trackPageWrite`.
   * Strictly purges `page_text` whenever rotation or corners change.
   */
  batchUpdatePages(documentId: string, pageIds: string[], updates: PageEditState): Promise<void> {
    const uniqueIds = Array.from(new Set(pageIds));
    if (uniqueIds.length === 0) return Promise.resolve();
    const hasUpdates =
      updates.filter !== undefined ||
      updates.rotation !== undefined ||
      updates.corners !== undefined ||
      updates.pageFormat !== undefined ||
      updates.adjustments !== undefined ||
      updates.annotations !== undefined;
    if (!hasUpdates) return Promise.resolve();

    return this.trackPageWrite(
      uniqueIds,
      this.withDocLock(documentId, async () => {
        const db = await getDatabase();
        const rows: { id: string; corners: string | null; rotation: number }[] = [];
        const CHUNK = 500;
        for (let i = 0; i < uniqueIds.length; i += CHUNK) {
          const chunk = uniqueIds.slice(i, i + CHUNK);
          const placeholders = chunk.map(() => '?').join(', ');
          const chunkRows = await db.getAllAsync<{ id: string; corners: string | null; rotation: number }>(
            `SELECT id, corners, rotation FROM pages WHERE document_id = ? AND id IN (${placeholders})`,
            [documentId, ...chunk]
          );
          rows.push(...chunkRows);
        }
        if (rows.length === 0) return;

        const now = Date.now();
        await db.withTransactionAsync(async () => {
          for (const current of rows) {
            const setClauses: string[] = ['updated_at = ?', 'render_key = NULL'];
            const params: (string | number | null)[] = [now];
            let invalidatesText = false;

            if (updates.filter !== undefined) {
              setClauses.push('filter = ?');
              params.push(normalizeFilter(updates.filter));
            }
            if (updates.rotation !== undefined) {
              const rotation = normalizeRotation(updates.rotation);
              if (rotation !== normalizeRotation(current.rotation)) invalidatesText = true;
              setClauses.push('rotation = ?');
              params.push(rotation);
            }
            if (updates.corners !== undefined) {
              const corners = serializeCorners(updates.corners);
              if (corners !== serializeCorners(parseCorners(current.corners))) invalidatesText = true;
              setClauses.push('corners = ?');
              params.push(corners);
            }
            if (updates.pageFormat !== undefined) {
              setClauses.push('page_format = ?');
              params.push(normalizePageFormat(updates.pageFormat));
            }
            if (updates.adjustments !== undefined) {
              setClauses.push('adjustments = ?');
              params.push(serializeAdjustments(updates.adjustments));
            }
            if (updates.annotations !== undefined) {
              setClauses.push('annotations = ?');
              params.push(serializeAnnotations(updates.annotations));
            }

            params.push(current.id, documentId);
            await db.runAsync(
              `UPDATE pages SET ${setClauses.join(', ')} WHERE id = ? AND document_id = ?`,
              params
            );
            if (invalidatesText) {
              await db.runAsync(DELETE_PAGE_TEXT_SQL, [current.id]);
            } else if (updates.annotations !== undefined) {
              await pageTextRepository.reapplyRedactions(current.id, updates.annotations);
            }
          }
        });
      })
    );
  }

  async getPage(pageId: string): Promise<DocumentPage | null> {
    const db = await getDatabase();
    const row = await db.getFirstAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`, [pageId]);
    return row ? mapPage(row) : null;
  }

  /** Stores a new rendered preview; deletes the previous render file (after the database is consistent). */
  async setPreview(pageId: string, previewUri: string, renderKeyValue: string): Promise<void> {
    const db = await getDatabase();
    const first = await db.getFirstAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`, [pageId]);
    if (!first) {
      await this.deleteFilesQuietly([previewUri]);
      return;
    }
    await this.withDocLock(first.document_id, async () => {
      const row = await db.getFirstAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`, [pageId]);
      if (!row) {
        await this.deleteFilesQuietly([previewUri]);
        return;
      }
      await db.withTransactionAsync(async () => {
        await db.runAsync('UPDATE pages SET preview_uri = ?, render_key = ? WHERE id = ?', [previewUri, renderKeyValue, pageId]);
        if (row.page_number === 1) await this.refreshSummary(row.document_id);
      });
      const old = row.preview_uri;
      if (old && old !== previewUri && old !== row.original_uri && old !== row.proxy_uri && old !== row.legacy_original_uri) {
        await this.deleteFilesQuietly([old]);
      }
    });
  }

  /**
   * Sets new source files (retake / legacy upgrade). Old files are deleted unless still referenced.
   * The recognized text of the old image is purged in the same transaction.
   */
  replacePageSource(
    pageId: string,
    source: { originalUri: string; proxyUri: string | null },
    edit: PageEditState = {}
  ): Promise<void> {
    return this.trackPageWrite(
      [pageId],
      (async () => {
        const db = await getDatabase();
        const first = await db.getFirstAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`, [pageId]);
        if (!first) return;
        await this.withDocLock(first.document_id, async () => {
          const row = await db.getFirstAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`, [pageId]);
          if (!row) return;
          await db.withTransactionAsync(async () => {
            await db.runAsync(
              'UPDATE pages SET original_uri = ?, proxy_uri = ?, preview_uri = ?, render_key = NULL, updated_at = ? WHERE id = ?',
              [source.originalUri, source.proxyUri, source.originalUri, Date.now(), pageId]
            );
            await db.runAsync(DELETE_PAGE_TEXT_SQL, [pageId]);
          });
          if (Object.keys(edit).length > 0) await this.updatePageLocked(pageId, edit);
          if (row.page_number === 1) await this.refreshSummary(row.document_id);
          const keep = new Set([source.originalUri, source.proxyUri, row.legacy_original_uri]);
          await this.deleteFilesQuietly([row.original_uri, row.preview_uri, row.proxy_uri].filter((f) => f && !keep.has(f)));
        });
      })()
    );
  }

  /** Deletes one page (row + files) and renumbers the remaining pages. Database first, files after. */
  async deletePage(pageId: string): Promise<void> {
    const db = await getDatabase();
    const first = await db.getFirstAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`, [pageId]);
    if (!first) return;
    await this.withDocLock(first.document_id, async () => {
      const row = await db.getFirstAsync<PageRow>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`, [pageId]);
      if (!row) return;
      const files = pageFiles(row);
      await db.withTransactionAsync(async () => {
        await db.runAsync('DELETE FROM pages WHERE id = ?', [pageId]);
        const rest = await db.getAllAsync<{ id: string }>('SELECT id FROM pages WHERE document_id = ? ORDER BY page_number ASC', [
          row.document_id,
        ]);
        await this.writeOrderRows(db, rest.map((r) => r.id));
        await this.refreshSummary(row.document_id);
      });
      await this.deleteFilesQuietly(files);
    });
  }

  /** Persists a new page order (ids in display order). */
  async reorderPages(documentId: string, orderedPageIds: string[]): Promise<void> {
    await this.withDocLock(documentId, async () => {
      const db = await getDatabase();
      await db.withTransactionAsync(async () => {
        await this.writeOrderRows(db, orderedPageIds);
        await this.refreshSummary(documentId);
      });
    });
  }

  private async writeOrderRows(db: Awaited<ReturnType<typeof getDatabase>>, ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i++) {
      await db.runAsync('UPDATE pages SET page_number = ? WHERE id = ?', [i + 1, ids[i]]);
    }
  }

  /**
   * Inserts a document restored from a backup: original ids, timestamps, Trash
   * state, favorite flag, tags and page states are kept. The page image files
   * must already be in app storage. No transaction of its own – the caller
   * (BackupService) wraps folders, signatures, documents, pages and page text
   * in ONE transaction so a failed restore leaves the database untouched.
   */
  async insertRestoredDocument(input: RestoredDocumentInput): Promise<void> {
    const db = await getDatabase();
    await db.runAsync(
      'INSERT INTO documents (id, title, folder_id, page_count, thumbnail_uri, deleted_at, is_favorite, tags, title_auto, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        input.id,
        input.title.trim(),
        input.folderId,
        input.pages.length,
        input.pages[0]?.originalUri ?? null,
        input.deletedAt,
        input.isFavorite ? 1 : 0,
        serializeTags(input.tags),
        input.titleAuto ? 1 : 0,
        input.createdAt,
        input.updatedAt,
      ]
    );
    for (let i = 0; i < input.pages.length; i++) {
      const p = input.pages[i];
      await db.runAsync(
        `INSERT INTO pages (id, document_id, page_number, original_uri, preview_uri, filter, rotation, corners, page_format, adjustments, annotations, proxy_uri, render_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          p.id,
          input.id,
          i + 1,
          p.originalUri,
          p.originalUri,
          normalizeFilter(p.filter),
          normalizeRotation(p.rotation),
          serializeCorners(p.corners),
          normalizePageFormat(p.pageFormat),
          serializeAdjustments(normalizeAdjustments(p.adjustments)),
          serializeAnnotations(p.annotations),
          p.createdAt,
          p.updatedAt,
        ]
      );
    }
  }

  /** True when a document with this id exists (Trash included). */
  async exists(id: string): Promise<boolean> {
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ id: string }>('SELECT id FROM documents WHERE id = ?', [id]);
    return !!row;
  }

  /** Returns all document IDs currently in the database (across active and trashed documents). */
  async getAllIds(): Promise<Set<string>> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM documents');
    return new Set(rows.map((r) => r.id));
  }

  /** Returns all page IDs currently in the database (across active and trashed documents). */
  async getAllPageIds(): Promise<string[]> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM pages');
    return rows.map((r) => r.id);
  }

  /** Every document including those in Trash (backups keep Trash items). */
  async getAllIncludingTrashed(): Promise<Document[]> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<DocumentRow>(`SELECT ${DOCUMENT_COLUMNS} FROM documents ORDER BY created_at ASC`);
    return rows.map(mapDocument);
  }
}

export interface RestoredPageInput {
  id: string;
  originalUri: string;
  filter: FilterType;
  rotation: Rotation;
  corners: Quad | null;
  pageFormat: PageFormat;
  adjustments: Adjustments;
  annotations: PageAnnotation[];
  createdAt: number;
  updatedAt: number;
}

export interface RestoredDocumentInput {
  id: string;
  title: string;
  folderId: string | null;
  isFavorite: boolean;
  tags: string[];
  titleAuto: boolean;
  deletedAt: number | null;
  createdAt: number;
  updatedAt: number;
  pages: RestoredPageInput[];
}

export const documentRepository = new DocumentRepository();
