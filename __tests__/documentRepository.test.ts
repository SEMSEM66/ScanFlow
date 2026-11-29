/// <reference types="node" />
/**
 * DocumentRepository against a real SQLite (node:sqlite, real transactions) and an
 * in-memory file system: transactional page mutations, file cleanup on failure,
 * DB-first deletes, stale-OCR purge and the per-page write barrier.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BASE_DIR, createAsyncDb, env, files, resetEnv, type AsyncTestDb } from './helpers/asyncSqlite';
import { documentRepository } from '../src/services/DocumentRepository';
import { pageTextRepository } from '../src/services/PageTextRepository';
import { ocrKey } from '../src/ocr/text';
import type { Quad } from '../src/imaging/types';

jest.mock('../src/db/database', () => ({
  getDatabase: async () => require('./helpers/asyncSqlite').getTestDb(),
}));
jest.mock('../src/services/StorageService', () => require('./helpers/asyncSqlite').fakeStorageModule());

let db: AsyncTestDb;

const QUAD: Quad = [
  { x: 0.1, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.9, y: 0.9 },
  { x: 0.1, y: 0.9 },
];

function seed(name: string, content = 'QUJD'): string {
  const uri = `${BASE_DIR}${name}`;
  files.set(uri, content);
  return uri;
}

async function makeDoc(title: string, pageCount = 3, extra: { isFavorite?: boolean; tags?: string[] } = {}) {
  return documentRepository.create({
    title,
    ...extra,
    pages: Array.from({ length: pageCount }, (_, i) => ({ originalUri: seed(`${title}_${i}.jpg`, `P${i}`) })),
  });
}

async function pagesOf(docId: string) {
  return (await documentRepository.getById(docId))!.pages;
}

async function saveText(pageId: string, key = 'k') {
  await pageTextRepository.save(pageId, {
    key,
    engine: 'apple-vision',
    languages: ['de-DE'],
    lines: [{ text: 'Rechnung', confidence: 1, box: { x: 0, y: 0, w: 1, h: 0.1 }, words: [] }],
  });
}

const textCount = (pageId: string) => db.raw.all('SELECT page_id FROM page_text WHERE page_id = ?', [pageId]).length;

beforeEach(() => {
  resetEnv();
  db = createAsyncDb();
});

describe('clone / copy failures never leave orphan files or ghost documents', () => {
  it('duplicate(): a failing copy removes the files copied so far and creates no document', async () => {
    const doc = await makeDoc('Vertrag', 3);
    const filesBefore = files.size;
    env.copyCalls = 0;
    env.failCopyOnCall = 2; // 2nd copy of the 3-page document fails
    await expect(documentRepository.duplicate(doc.id)).rejects.toThrow('disk full');
    expect(files.size).toBe(filesBefore); // OLD CODE: leaked the 1st copied JPEG
    expect((await documentRepository.getAll()).map((d) => d.id)).toEqual([doc.id]);
  });

  it('addPages(): files copied from outside storage are removed again when the insert fails', async () => {
    const doc = await makeDoc('Brief', 1);
    files.set('file:///cache/DocumentScanner/a.jpg', 'AAA');
    files.set('file:///cache/DocumentScanner/b.jpg', 'BBB');
    const before = files.size;
    env.copyCalls = 0;
    env.failCopyOnCall = 2;
    await expect(
      documentRepository.addPages(doc.id, [
        { originalUri: 'file:///cache/DocumentScanner/a.jpg' },
        { originalUri: 'file:///cache/DocumentScanner/b.jpg' },
      ])
    ).rejects.toThrow('disk full');
    expect(files.size).toBe(before);
    expect((await pagesOf(doc.id)).length).toBe(1);
  });

  it('create(): a failing import deletes the empty document row', async () => {
    files.set('file:///cache/DocumentScanner/x.jpg', 'X');
    env.copyCalls = 0;
    env.failCopyOnCall = 1;
    await expect(
      documentRepository.create({ title: 'Ghost', pages: [{ originalUri: 'file:///cache/DocumentScanner/x.jpg' }] })
    ).rejects.toThrow('disk full');
    expect(db.raw.all('SELECT id FROM documents')).toEqual([]);
  });

  it('clonePages copies original + proxy only and re-renders the preview on demand', async () => {
    const original = seed('o.jpg');
    const proxy = seed('proxies_p.jpg');
    const preview = seed('prev.jpg');
    const doc = await documentRepository.create({
      title: 'Mit Vorschau',
      pages: [{ originalUri: original, proxyUri: proxy, previewUri: preview, renderKey: 'rk1' }],
    });
    const before = files.size;
    const copy = (await documentRepository.duplicate(doc.id))!;
    expect(files.size - before).toBe(2); // OLD CODE: 3 (original + proxy + preview)
    const [page] = await pagesOf(copy.id);
    expect(page.previewUri).toBe(page.originalUri);
    expect(page.renderKey).toBeNull();
  });
});

describe('database first, files after', () => {
  it('permanentlyDelete(): the rows are gone before the first file is unlinked', async () => {
    const doc = await makeDoc('Weg', 2);
    const pageFiles = (await pagesOf(doc.id)).map((p) => p.originalUri);
    const seenRows: number[] = [];
    env.onDelete = () => seenRows.push(db.raw.all('SELECT id FROM documents WHERE id = ?', [doc.id]).length);
    await documentRepository.permanentlyDelete(doc.id);
    expect(seenRows.length).toBe(pageFiles.length);
    expect(seenRows.every((n) => n === 0)).toBe(true); // OLD CODE: files first → ghost doc on a crash
    for (const f of pageFiles) expect(files.has(f)).toBe(false);
  });

  it('deletePage(): renumbers, refreshes the summary and deletes files after the commit', async () => {
    const doc = await makeDoc('Seiten', 3);
    const pages = await pagesOf(doc.id);
    const seen: number[] = [];
    env.onDelete = () => seen.push(db.raw.all('SELECT id FROM pages WHERE id = ?', [pages[0].id]).length);
    await documentRepository.deletePage(pages[0].id);
    expect(seen).toEqual([0]);
    const rest = await pagesOf(doc.id);
    expect(rest.map((p) => p.pageNumber)).toEqual([1, 2]);
    const summary = (await documentRepository.getById(doc.id))!.document;
    expect(summary.pageCount).toBe(2);
    expect(summary.thumbnailUri).toBe(rest[0].previewUri);
    expect(files.has(pages[0].originalUri)).toBe(false);
  });

  it('reorderPages() and getAllIncludingTrashed()', async () => {
    const a = await makeDoc('A', 3);
    const [p1, p2, p3] = await pagesOf(a.id);
    await documentRepository.reorderPages(a.id, [p3.id, p1.id, p2.id]);
    expect((await pagesOf(a.id)).map((p) => p.id)).toEqual([p3.id, p1.id, p2.id]);
    expect((await documentRepository.getById(a.id))!.document.thumbnailUri).toBe(p3.previewUri);

    const b = await makeDoc('B', 1);
    await documentRepository.delete(b.id);
    expect((await documentRepository.getAll()).map((d) => d.id)).toEqual([a.id]);
    expect((await documentRepository.getAllIncludingTrashed()).map((d) => d.id).sort()).toEqual([a.id, b.id].sort());
  });
});

describe('splitDocumentAtPage inherits organization state (QA-4)', () => {
  it('keeps Trash state, favorite flag and tags and refreshes both summaries', async () => {
    const doc = await makeDoc('Gross', 4, { isFavorite: true, tags: ['Steuer', 'Haus'] });
    await documentRepository.delete(doc.id);
    const created = (await documentRepository.splitDocumentAtPage(doc.id, 3, 'Teil 2'))!;
    expect(created.deletedAt).not.toBeNull(); // OLD CODE: split half of a trashed doc re-appeared in the library
    expect(created.isFavorite).toBe(true);
    expect(created.tags).toEqual(['Steuer', 'Haus']);
    expect(created.pageCount).toBe(2);
    const source = (await documentRepository.getById(doc.id))!.document;
    expect(source.pageCount).toBe(2);
    expect(created.thumbnailUri).not.toBeNull();
  });
});

describe('stale OCR text is purged (SKEP-2)', () => {
  it('updatePage(): corners / rotation changes purge page_text, filter changes keep it', async () => {
    const doc = await makeDoc('Ocr', 1);
    const [page] = await pagesOf(doc.id);
    await saveText(page.id);

    await documentRepository.updatePage(page.id, { filter: 'blackAndWhite' });
    expect(textCount(page.id)).toBe(1);

    await documentRepository.updatePage(page.id, { corners: null }); // unchanged → text stays valid
    expect(textCount(page.id)).toBe(1);

    await documentRepository.updatePage(page.id, { rotation: 90 });
    expect(textCount(page.id)).toBe(0); // OLD CODE: rotated page still matched the old text

    await saveText(page.id);
    await documentRepository.updatePage(page.id, { corners: QUAD });
    expect(textCount(page.id)).toBe(0);
  });

  it('replacePageSource(): retake purges the text of the old image', async () => {
    const doc = await makeDoc('Retake', 1);
    const [page] = await pagesOf(doc.id);
    await saveText(page.id, ocrKey(page));
    const fresh = seed('retake_new.jpg');
    await documentRepository.replacePageSource(page.id, { originalUri: fresh, proxyUri: null });
    expect(textCount(page.id)).toBe(0);
    expect(files.has(page.originalUri)).toBe(false);
    expect((await pagesOf(doc.id))[0].originalUri).toBe(fresh);
  });
});

describe('setPreview', () => {
  it('refreshes the thumbnail before the old preview is deleted and never deletes the original', async () => {
    const doc = await makeDoc('Prev', 1);
    const [page] = await pagesOf(doc.id);
    const seenThumbnail: (string | null)[] = [];
    env.onDelete = () =>
      seenThumbnail.push(
        (db.raw.all('SELECT thumbnail_uri FROM documents WHERE id = ?', [doc.id])[0] as { thumbnail_uri: string }).thumbnail_uri
      );

    const first = seed('render1.jpg');
    await documentRepository.setPreview(page.id, first, 'rk1'); // old preview === original → kept
    expect(env.onDelete).toBeTruthy();
    expect(seenThumbnail).toEqual([]);
    expect(files.has(page.originalUri)).toBe(true);

    const second = seed('render2.jpg');
    await documentRepository.setPreview(page.id, second, 'rk2');
    expect(seenThumbnail).toEqual([second]); // OLD CODE: thumbnail still pointed at the deleted file
    expect(files.has(first)).toBe(false);
    expect((await documentRepository.getById(doc.id))!.document.thumbnailUri).toBe(second);
  });
});

describe('per-document mutex and page write barrier (SKEP-3 / SKEP-5)', () => {
  it('waitForPageWrites() resolves only after a pending updatePage() has committed', async () => {
    const doc = await makeDoc('Barrier', 1);
    const [page] = await pagesOf(doc.id);
    const pending = documentRepository.updatePage(page.id, { filter: 'grayscale' });
    await documentRepository.waitForPageWrites(page.id);
    expect((await documentRepository.getPage(page.id))!.filter).toBe('grayscale'); // OLD CODE: no barrier → stale read
    await pending;
  });

  it('concurrent edits of one document are serialized and none is lost', async () => {
    const doc = await makeDoc('Race', 3);
    const [p1, p2, p3] = await pagesOf(doc.id);
    await Promise.all([
      documentRepository.updatePage(p1.id, { filter: 'blackAndWhite' }),
      documentRepository.reorderPages(doc.id, [p3.id, p2.id, p1.id]),
      documentRepository.updatePage(p2.id, { rotation: 180 }),
      documentRepository.deletePage(p3.id),
    ]);
    const rest = await pagesOf(doc.id);
    expect(rest.map((p) => p.pageNumber)).toEqual([1, 2]);
    expect(rest.find((p) => p.id === p1.id)!.filter).toBe('blackAndWhite');
    expect(rest.find((p) => p.id === p2.id)!.rotation).toBe(180);
    expect((await documentRepository.getById(doc.id))!.document.pageCount).toBe(2);
  });

  it('updateAllPages() is atomic and resets render keys', async () => {
    const doc = await makeDoc('All', 2);
    const pages = await pagesOf(doc.id);
    for (const p of pages) await documentRepository.setPreview(p.id, seed(`r_${p.id}.jpg`), 'rk');
    await documentRepository.updateAllPages(doc.id, { filter: 'grayscale' });
    for (const p of await pagesOf(doc.id)) {
      expect(p.filter).toBe('grayscale');
      expect(p.renderKey).toBeNull();
    }
  });
});

describe('search snippets (PROD-2 / SKEP-2)', () => {
  it('return the page number of the hit and skip trashed documents', async () => {
    const doc = await makeDoc('Suche', 3);
    const pages = await pagesOf(doc.id);
    await pageTextRepository.save(pages[1].id, {
      key: 'k',
      engine: 'apple-vision',
      languages: ['de-DE'],
      lines: [{ text: 'Stromrechnung Mai', confidence: 1, box: { x: 0, y: 0, w: 1, h: 0.1 }, words: [] }],
    });
    const hits = await pageTextRepository.snippets([doc.id], 'rechnung');
    expect(hits.get(doc.id)?.pageNumber).toBe(2);

    await documentRepository.delete(doc.id);
    expect((await pageTextRepository.snippets([doc.id], 'rechnung')).size).toBe(0); // OLD CODE: trashed text leaked
  });
});
