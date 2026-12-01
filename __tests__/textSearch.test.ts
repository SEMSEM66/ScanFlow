/// <reference types="node" />
import { beforeEach, describe, expect, it } from '@jest/globals';
import {
  CREATE_DOCUMENTS_TABLE,
  CREATE_FOLDERS_TABLE,
  CREATE_INDEXES,
  CREATE_PAGES_TABLE,
  CREATE_PAGE_TEXT_TABLE,
} from '../src/db/schema';
import {
  COPY_PAGE_TEXT_SQL,
  DELETE_PAGE_TEXT_SQL,
  PAGE_STATES_SQL,
  SNIPPET_SQL,
  UPSERT_PAGE_TEXT_SQL,
  documentSearchClauses,
  snippetTerm,
} from '../src/db/textSearch';
import { escapeLike, findSnippet, ocrKey, pageText, parseLines, searchTextOf, serializeLines } from '../src/ocr/text';
import { redactOcrLines } from '../src/ocr/redaction';
import type { PageAnnotation } from '../src/imaging/annotations';
import type { OcrLine } from '../src/ocr/types';

/* eslint-disable @typescript-eslint/no-require-imports */
type Row = Record<string, unknown>;
type Db = {
  exec(sql: string): void;
  run(sql: string, params?: unknown[]): void;
  all<T = Row>(sql: string, params?: unknown[]): T[];
};

// Real SQLite (Node ≥ 22 built-in) with the app's schema and foreign keys on (like database.ts)
function openDb(): Db {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const s of [CREATE_FOLDERS_TABLE, CREATE_DOCUMENTS_TABLE, CREATE_PAGES_TABLE, CREATE_INDEXES, CREATE_PAGE_TEXT_TABLE]) db.exec(s);
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params = []) => void db.prepare(sql).run(...params),
    all: <T,>(sql: string, params: unknown[] = []) => db.prepare(sql).all(...params) as T[],
  };
}

let db: Db;

function addDoc(id: string, title: string, createdAt = 1) {
  db.run('INSERT INTO documents (id, title, page_count, created_at, updated_at) VALUES (?, ?, 0, ?, ?)', [id, title, createdAt, createdAt]);
}

function addPage(id: string, documentId: string, pageNumber: number, text?: string, key = `key-${id}`) {
  db.run(
    `INSERT INTO pages (id, document_id, page_number, original_uri, preview_uri, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, 1)`,
    [id, documentId, pageNumber, `file:///${id}.jpg`, `file:///${id}.jpg`]
  );
  if (text !== undefined) {
    db.run(UPSERT_PAGE_TEXT_SQL, [id, key, 'apple-vision', 'de-DE,en-US', text, searchTextOf(text), '[]', 1]);
  }
}

/** Same WHERE as DocumentRepository.getAll. */
function search(query: string): string[] {
  const { clauses, params } = documentSearchClauses(query);
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.all<{ id: string }>(`SELECT id FROM documents ${where} ORDER BY id`, params).map((r) => r.id);
}

beforeEach(() => {
  db = openDb();
  addDoc('d-invoice', 'Rechnung Stadtwerke');
  addPage('p1', 'd-invoice', 1, 'Stadtwerke Stuttgart\nKundennummer 4711\nBetrag 50% Rabatt');
  addDoc('d-letter', 'Brief');
  addPage('p2', 'd-letter', 1, 'Sehr geehrter Herr MÜLLER,\nHauptstraße 5\nIhre Rech-\nnung vom 3. März 2024');
  addPage('p3', 'd-letter', 2, 'Seite zwei ohne Treffer');
  addDoc('d-scan', 'Scan 12.03.2024');
  addPage('p4', 'd-scan', 1); // not recognized yet
  addDoc('d-percent', 'Preisliste');
  addPage('p5', 'd-percent', 1, 'Artikel 500 Euro, Code a_b');
});

describe('library search (title + recognized text)', () => {
  it('finds titles and page text, ignoring case and diacritics', () => {
    expect(search('rechnung')).toEqual(['d-invoice', 'd-letter']); // title / hyphenated text
    expect(search('Müller')).toEqual(['d-letter']);
    expect(search('muller')).toEqual(['d-letter']);
    expect(search('HAUPTSTRASSE')).toEqual(['d-letter']);
    expect(search('maerz')).toEqual([]);
    expect(search('märz')).toEqual(['d-letter']);
    expect(search('12.03')).toEqual(['d-scan']);

    // Title search also ignores case and umlauts/ß even when a page has no OCR text yet
    addDoc('d-umlaut-title', 'Vertrag Müller — Kaufbeleg Hauptstraße');
    expect(search('MÜLLER')).toEqual(['d-letter', 'd-umlaut-title']);
    expect(search('muller')).toEqual(['d-letter', 'd-umlaut-title']);
    expect(search('kaufbeleg')).toEqual(['d-umlaut-title']);
    expect(search('KAUFBELEG HAUPTSTRASSE')).toEqual(['d-umlaut-title']);
  });

  it('requires every word (in the title or in the text)', () => {
    expect(search('Rechnung 4711')).toEqual(['d-invoice']);
    expect(search('Brief Hauptstraße')).toEqual(['d-letter']);
    expect(search('Brief 4711')).toEqual([]);
    expect(search('  ')).toEqual(['d-invoice', 'd-letter', 'd-percent', 'd-scan']);
  });

  it('treats LIKE wildcards literally', () => {
    expect(search('50%')).toEqual(['d-invoice']);
    expect(search('a_b')).toEqual(['d-percent']);
    expect(search('5_0')).toEqual([]);
    expect(search('%')).toEqual(['d-invoice']);
  });

  it('finds a document only through text that belongs to its pages', () => {
    db.run('DELETE FROM page_text WHERE page_id = ?', ['p1']);
    expect(search('4711')).toEqual([]);
  });
});

describe('snippets', () => {
  it('takes the first matching page of each document', () => {
    addPage('p6', 'd-letter', 3, 'Noch einmal Müller am Ende');
    const term = snippetTerm('Müller Brief');
    expect(term).toBe('muller');
    const rows = db.all<{ document_id: string; n: number; text: string }>(SNIPPET_SQL, [`%${escapeLike(term)}%`]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ document_id: 'd-letter', n: 1 });
    expect(findSnippet(rows[0].text, term)?.match).toBe('MÜLLER');
  });

  it('uses the lowest page number, not the insertion order', () => {
    addDoc('d-multi', 'Mehrseitig');
    addPage('m3', 'd-multi', 3, 'Treffer drei');
    addPage('m2', 'd-multi', 2, 'Treffer zwei');
    addPage('m1', 'd-multi', 1, 'nichts');
    const rows = db.all<{ document_id: string; n: number; text: string }>(SNIPPET_SQL, ['%treffer%']);
    const multi = rows.find((r) => r.document_id === 'd-multi');
    expect(multi).toMatchObject({ n: 2, text: 'Treffer zwei' });
  });

  it('has no term for queries without searchable characters', () => {
    expect(snippetTerm('')).toBe('');
    expect(snippetTerm('  \u00ad ')).toBe('');
    expect(documentSearchClauses('\u00ad').clauses).toEqual(["title LIKE ? ESCAPE '\\'"]);
  });
});

describe('page_text rows', () => {
  it('lists every page with the key of its stored text', () => {
    const rows = db.all<{ id: string; ocr_key: string | null; doc_created_at: number }>(PAGE_STATES_SQL);
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(rows).toHaveLength(5);
    expect(byId.get('p1')?.ocr_key).toBe('key-p1');
    expect(byId.get('p4')?.ocr_key).toBeNull();
    expect(byId.get('p4')?.doc_created_at).toBe(1);
  });

  it('copies text to duplicated pages only while the source text is current', () => {
    addDoc('d-copy', 'Rechnung Stadtwerke (Kopie)');
    addPage('c1', 'd-copy', 1);
    addPage('c2', 'd-copy', 2);
    db.run(COPY_PAGE_TEXT_SQL, ['c1', 'key-c1', 'p1', 'key-p1']);
    db.run(COPY_PAGE_TEXT_SQL, ['c2', 'key-c2', 'p2', 'outdated-key']);
    const copied = db.all<{ page_id: string; ocr_key: string; text: string; search_text: string }>(
      'SELECT page_id, ocr_key, text, search_text FROM page_text WHERE page_id IN (?, ?)',
      ['c1', 'c2']
    );
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatchObject({ page_id: 'c1', ocr_key: 'key-c1' });
    expect(copied[0].text).toContain('Kundennummer 4711');
    expect(search('4711')).toEqual(['d-copy', 'd-invoice']);
  });

  it('replaces the text of a page on save', () => {
    db.run(UPSERT_PAGE_TEXT_SQL, ['p1', 'key-new', 'apple-vision', 'de-DE', 'Neu', searchTextOf('Neu'), '[]', 2]);
    const rows = db.all<{ ocr_key: string; text: string }>('SELECT ocr_key, text FROM page_text WHERE page_id = ?', ['p1']);
    expect(rows).toEqual([{ ocr_key: 'key-new', text: 'Neu' }]);
  });

  it('disappears with its page and with its document', () => {
    db.run('DELETE FROM pages WHERE id = ?', ['p3']);
    expect(db.all('SELECT page_id FROM page_text WHERE page_id = ?', ['p3'])).toEqual([]);
    db.run('DELETE FROM documents WHERE id = ?', ['d-letter']);
    expect(db.all('SELECT page_id FROM page_text WHERE page_id = ?', ['p2'])).toEqual([]);
    expect(db.all<{ n: number }>('SELECT COUNT(*) AS n FROM page_text')[0].n).toBe(2);
  });

  it('rejects text for pages that do not exist', () => {
    expect(() => db.run(UPSERT_PAGE_TEXT_SQL, ['ghost', 'k', 'apple-vision', '', '', '', '[]', 1])).toThrow();
  });
});

describe('snippets skip trashed documents and purge stale text (SKEP-2)', () => {
  it('does not return text of documents in the Trash', () => {
    db.run('UPDATE documents SET deleted_at = 5 WHERE id = ?', ['d-letter']);
    const rows = db.all<{ document_id: string }>(SNIPPET_SQL, ['%muller%']);
    expect(rows.map((r) => r.document_id)).not.toContain('d-letter'); // OLD SNIPPET_SQL: trashed text leaked into search results
    db.run('UPDATE documents SET deleted_at = NULL WHERE id = ?', ['d-letter']);
    expect(db.all<{ document_id: string }>(SNIPPET_SQL, ['%muller%']).map((r) => r.document_id)).toEqual(['d-letter']);
  });

  it('DELETE_PAGE_TEXT_SQL removes the text of exactly one page', () => {
    db.run(DELETE_PAGE_TEXT_SQL, ['p2']);
    const left = db.all<{ page_id: string }>('SELECT page_id FROM page_text ORDER BY page_id').map((r) => r.page_id);
    expect(left).toEqual(['p1', 'p3', 'p5']);
    expect(search('Müller')).toEqual([]);
  });
});

describe('SEC2-1 redaction scrubbing in SQLite search and snippets', () => {
  const sampleLines: OcrLine[] = [
    {
      text: 'Konto DE89370400440532013000 aktiv',
      confidence: 0.99,
      box: { x: 0.1, y: 0.2, w: 0.7, h: 0.04 },
      words: [
        { text: 'Konto', box: { x: 0.1, y: 0.2, w: 0.12, h: 0.04 } },
        { text: 'DE89370400440532013000', box: { x: 0.24, y: 0.2, w: 0.42, h: 0.04 } },
        { text: 'aktiv', box: { x: 0.68, y: 0.2, w: 0.12, h: 0.04 } },
      ],
    },
  ];

  const ibanRedaction: PageAnnotation[] = [
    {
      id: 'red-1',
      type: 'redaction',
      x: 0.23,
      y: 0.19,
      width: 0.44,
      height: 0.06,
      rotation: 0,
      opacity: 1,
      color: '#000000',
    },
  ];

  it('scrubs redacted IBAN from search and snippets while keeping unredacted lines, and restores on removal', () => {
    addDoc('d-iban', 'Kontoauszug');
    db.run(
      `INSERT INTO pages (id, document_id, page_number, original_uri, preview_uri, annotations, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 1)`,
      ['p-iban', 'd-iban', 1, 'file:///p-iban.jpg', 'file:///p-iban.jpg', JSON.stringify(ibanRedaction)]
    );

    // Simulate OCR finishing after redaction box was already drawn
    const redactedText = pageText(redactOcrLines(sampleLines, ibanRedaction));
    db.run(UPSERT_PAGE_TEXT_SQL, [
      'p-iban',
      'key-iban',
      'apple-vision',
      'de-DE,en-US',
      redactedText,
      searchTextOf(redactedText),
      serializeLines(sampleLines),
      1,
    ]);

    expect(search('DE89370400440532013000')).toEqual([]);
    expect(search('Konto aktiv')).toEqual(['d-iban']);
    const snippetRows = db.all<{ document_id: string; text: string }>(SNIPPET_SQL, ['%de89370400440532013000%']);
    expect(snippetRows).toEqual([]);

    // Stored lines remain unredacted (non-destructive G3)
    const storedRow = db.all<{ lines: string; text: string }>('SELECT lines, text FROM page_text WHERE page_id = ?', ['p-iban'])[0];
    expect(parseLines(storedRow.lines)[0].text).toContain('DE89370400440532013000');
    expect(storedRow.text).not.toContain('DE89370400440532013000');

    // Removing redaction restores searchability and snippets from stored lines
    const restoredText = pageText(redactOcrLines(parseLines(storedRow.lines), []));
    db.run('UPDATE page_text SET text = ?, search_text = ? WHERE page_id = ?', [
      restoredText,
      searchTextOf(restoredText),
      'p-iban',
    ]);
    expect(search('DE89370400440532013000')).toEqual(['d-iban']);
    const restoredSnippets = db.all<{ document_id: string; text: string }>(SNIPPET_SQL, ['%de89370400440532013000%']);
    expect(restoredSnippets).toHaveLength(1);
    expect(restoredSnippets[0].text).toContain('DE89370400440532013000');
  });

  it('QA3-1: COPY_PAGE_TEXT_SQL preserves non-default languages when ocrKey uses stored languages', () => {
    const langs = ['de-DE', 'fr-FR'];
    const srcState = { originalUri: 'file:///src.jpg', corners: null, rotation: 0 as const };
    const dstState = { originalUri: 'file:///dst.jpg', corners: null, rotation: 0 as const };
    const srcKey = ocrKey(srcState, langs);
    const dstKey = ocrKey(dstState, langs);

    addDoc('d-lang', 'Facture');
    db.run(
      `INSERT INTO pages (id, document_id, page_number, original_uri, preview_uri, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 1)`,
      ['p-src', 'd-lang', 1, srcState.originalUri, srcState.originalUri]
    );
    db.run(
      `INSERT INTO pages (id, document_id, page_number, original_uri, preview_uri, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 1)`,
      ['p-dst', 'd-lang', 2, dstState.originalUri, dstState.originalUri]
    );
    db.run(UPSERT_PAGE_TEXT_SQL, ['p-src', srcKey, 'apple-vision', langs.join(','), 'Bonjour', 'bonjour', '[]', 1]);

    // Copying with default-language ocrKey(srcState) fails to match
    db.run(COPY_PAGE_TEXT_SQL, ['p-dst', ocrKey(dstState), 'p-src', ocrKey(srcState)]);
    expect(db.all('SELECT page_id FROM page_text WHERE page_id = ?', ['p-dst'])).toHaveLength(0);

    // Copying with stored languages succeeds
    db.run(COPY_PAGE_TEXT_SQL, ['p-dst', dstKey, 'p-src', srcKey]);
    const copied = db.all<{ ocr_key: string; languages: string; text: string }>(
      'SELECT ocr_key, languages, text FROM page_text WHERE page_id = ?',
      ['p-dst']
    );
    expect(copied).toEqual([{ ocr_key: dstKey, languages: 'de-DE,fr-FR', text: 'Bonjour' }]);
  });
});