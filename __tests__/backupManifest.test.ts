import { describe, expect, it } from '@jest/globals';
import {
  BACKUP_MANIFEST_VERSION,
  isSafeRelativePath,
  isValidOcrLinesJson,
  parseBackupManifest,
  serializeBackupManifest,
  type BackupManifest,
} from '../src/utils/backupManifest';
import { MAX_ZIP_ENTRIES, base64ToUint8, buildZip, readZip, utf8Encode, utf8Decode } from '../src/docx/zip';

describe('M3 Backup: manifest serialization & parsing', () => {
  const sampleManifest: BackupManifest = {
    format: 'scanflow-backup',
    version: 1,
    exportedAt: 1770000000000,
    appVersion: '1.11.0',
    folders: [
      { id: 'f1', name: 'Finanzen', createdAt: 1770000000000, updatedAt: 1770000000000 },
    ],
    documents: [
      {
        id: 'doc1',
        title: 'Gehaltsabrechnung',
        folderId: 'f1',
        isFavorite: true,
        tags: ['Gehalt', '2026'],
        titleAuto: false,
        createdAt: 1770000000000,
        updatedAt: 1770000000000,
        pages: [
          {
            id: 'p1',
            pageNumber: 1,
            originalPath: 'originals/doc1_p1.jpg',
            filter: 'magicColor',
            rotation: 0,
            corners: [
              { x: 0.05, y: 0.05 },
              { x: 0.95, y: 0.05 },
              { x: 0.95, y: 0.95 },
              { x: 0.05, y: 0.95 },
            ],
            pageFormat: 'a4',
            adjustments: { brightness: 0, contrast: 0, sharpness: 0, denoise: false },
            annotations: [
              {
                id: 'ann1',
                type: 'signature',
                x: 0.4,
                y: 0.7,
                width: 0.3,
                height: 0.1,
                rotation: 0,
                color: '#0B2E6B',
                opacity: 1,
                strokes: [[{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }]],
              },
            ],
            ocrText: {
              ocrKey: 'ocr_sample_key',
              engine: 'apple-vision',
              languages: 'de-DE',
              text: 'Bruttoentgelt 4500,00 EUR',
              linesJson: '[]',
              createdAt: 1770000000000,
            },
            createdAt: 1770000000000,
            updatedAt: 1770000000000,
          },
        ],
      },
    ],
    signatures: [
      {
        id: 'sig1',
        name: 'Meine Unterschrift',
        strokes: [[{ x: 0, y: 0 }, { x: 1, y: 1 }]],
        color: '#0B2E6B',
        aspectRatio: 2.5,
        imagePngBase64: null,
        createdAt: 1770000000000,
      },
    ],
  };

  it('serializes and parses round-trip faithfully', () => {
    const json = serializeBackupManifest(sampleManifest);
    const parsed = parseBackupManifest(json);
    expect(parsed.format).toBe('scanflow-backup');
    expect(parsed.version).toBe(1); // v1 manifests stay readable
    expect(parsed.folders.length).toBe(1);
    expect(parsed.documents.length).toBe(1);
    expect(parsed.documents[0].isFavorite).toBe(true);
    expect(parsed.documents[0].tags).toEqual(['Gehalt', '2026']);
    expect(parsed.documents[0].pages[0].filter).toBe('magicColor');
    expect(parsed.documents[0].pages[0].ocrText?.text).toBe('Bruttoentgelt 4500,00 EUR');
    expect(parsed.signatures.length).toBe(1);
  });

  it('rejects unsupported versions or corrupted format', () => {
    expect(() => parseBackupManifest('{}')).toThrow('unrecognized format');
    expect(() =>
      parseBackupManifest(JSON.stringify({ format: 'scanflow-backup', version: 99 }))
    ).toThrow('Unsupported backup manifest version');
    expect(() => parseBackupManifest('not json')).toThrow('malformed JSON');
  });

  it('packs and unpacks ZIP archive containing manifest and files', () => {
    const manifestJson = serializeBackupManifest(sampleManifest);
    const fakeImageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

    const zipBytes = buildZip([
      { name: 'manifest.json', data: manifestJson },
      { name: 'originals/doc1_p1.jpg', data: fakeImageBytes },
    ]);

    expect(zipBytes.length).toBeGreaterThan(50);

    const unpacked = readZip(zipBytes);
    expect(unpacked.has('manifest.json')).toBe(true);
    expect(unpacked.has('originals/doc1_p1.jpg')).toBe(true);

    const readManifestText = utf8Decode(unpacked.get('manifest.json')!);
    const parsed = parseBackupManifest(readManifestText);
    expect(parsed.documents[0].title).toBe('Gehaltsabrechnung');

    const readImgBytes = unpacked.get('originals/doc1_p1.jpg')!;
    expect(readImgBytes).toEqual(fakeImageBytes);
  });

  it('rejects path traversal attempts in ZIP entries', () => {
    const malformedZip = buildZip([
      { name: '../etc/passwd', data: 'root:x:0:0:' },
    ]);
    expect(() => readZip(malformedZip)).toThrow('Unsafe ZIP entry path');
  });
});

// ── Round 1 hardening: manifest v2, sanitization and hostile ZIP archives ──────────────────

const baseDoc = (over: Record<string, unknown> = {}, pageOver: Record<string, unknown> = {}) => ({
  id: 'd1',
  title: 'Doc',
  pages: [{ id: 'p1', originalPath: 'originals/a.jpg', ...pageOver }],
  ...over,
});

const manifestJson = (over: Record<string, unknown>) =>
  JSON.stringify({ format: 'scanflow-backup', version: 2, exportedAt: 5, appVersion: '2.1.0', ...over });

describe('Backup manifest v2', () => {
  it('writes version 2 and accepts both v1 and v2', () => {
    expect(BACKUP_MANIFEST_VERSION).toBe(2);
    expect(parseBackupManifest(manifestJson({ version: 1 })).version).toBe(1);
    expect(parseBackupManifest(manifestJson({ version: 2 })).version).toBe(2);
    expect(() => parseBackupManifest(manifestJson({ version: 1.5 }))).toThrow('Unsupported backup manifest version');
    expect(() => parseBackupManifest(manifestJson({ version: 3 }))).toThrow('Unsupported backup manifest version');
  });

  it('keeps deletedAt (Trash) and defaults it to null for v1 documents', () => {
    const m = parseBackupManifest(
      manifestJson({ documents: [baseDoc({ deletedAt: 1234 }), baseDoc({ id: 'd2' }), baseDoc({ id: 'd3', deletedAt: 'x' })] })
    );
    expect(m.documents.map((d) => d.deletedAt)).toEqual([1234, null, null]);
  });
});

describe('Backup manifest sanitization', () => {
  it('sanitizes signatures (strokes, color, aspect ratio, PNG size)', () => {
    const m = parseBackupManifest(
      manifestJson({
        signatures: [
          {
            id: 's1',
            name: 'Sig',
            strokes: [[{ x: 5, y: -3 }, { x: 'a', y: 1 }, 'bad'], 'not-an-array'],
            color: 'javascript:alert(1)',
            aspectRatio: -4,
            imagePngBase64: 'not base64!!',
          },
          { id: 's2', name: 'Big', color: '#abcdef', aspectRatio: Infinity, imagePngBase64: 'A'.repeat(2 * 1024 * 1024 + 4) },
          { id: 's3', name: 'Ok', color: '#abcdef', aspectRatio: 3, imagePngBase64: 'iVBORw0KGgo=' },
        ],
      })
    );
    expect(m.signatures[0].strokes).toEqual([[{ x: 1, y: 0 }]]);
    expect(m.signatures[0].color).toBe('#0B2E6B');
    expect(m.signatures[0].aspectRatio).toBe(2.4);
    expect(m.signatures[0].imagePngBase64).toBeNull();
    expect(m.signatures[1].aspectRatio).toBe(2.4);
    expect(m.signatures[1].imagePngBase64).toBeNull();
    expect(m.signatures[2]).toMatchObject({ color: '#ABCDEF', aspectRatio: 3, imagePngBase64: 'iVBORw0KGgo=' });
  });

  it('drops pages with unsafe originalPath and ignores an unsafe pdfPath', () => {
    const bad = ['..\\evil.jpg', 'a\\b.jpg', '/abs.jpg', 'a/../b.jpg', 'a/./b.jpg', 'c:/x.jpg', 'a\u0000b.jpg', 'a\nb.jpg', 'x//y.jpg'];
    for (const originalPath of bad) {
      const m = parseBackupManifest(manifestJson({ documents: [baseDoc({}, { originalPath })] }));
      expect(m.documents).toEqual([]);
    }
    const ok = parseBackupManifest(manifestJson({ documents: [baseDoc({ pdfPath: 'pdfs/Rechnung.pdf' })] }));
    expect(ok.documents[0].pdfPath).toBe('pdfs/Rechnung.pdf');
    for (const pdfPath of ['../x.pdf', 'pdfs\\x.pdf', '/x.pdf', 'p/\u0007.pdf']) {
      const m = parseBackupManifest(manifestJson({ documents: [baseDoc({ pdfPath })] }));
      expect(m.documents[0].pdfPath).toBeUndefined();
    }
    expect(isSafeRelativePath('originals/doc_1_p1.jpg')).toBe(true);
  });

  it('validates ocrText.linesJson as a JSON array of object-shape OcrLines', () => {
    const goodLines = [{ text: 'Hallo', confidence: 0.9, box: { x: 0, y: 0, w: 1, h: 1 }, words: [{ text: 'Hallo', box: { x: 0, y: 0, w: 1, h: 1 } }] }];
    expect(isValidOcrLinesJson(JSON.stringify(goodLines))).toBe(true);
    expect(isValidOcrLinesJson('[]')).toBe(true);
    for (const bad of ['{}', 'null', 'oops', '["tuple", 1]', '[{"text":"x"}]', '[{"text":"x","confidence":1,"box":{"x":0},"words":[]}]']) {
      expect(isValidOcrLinesJson(bad)).toBe(false);
    }
    const page = (linesJson: unknown) => ({ ocrText: { ocrKey: 'k', text: 't', linesJson } });
    const keep = parseBackupManifest(manifestJson({ documents: [baseDoc({}, page(JSON.stringify(goodLines)))] }));
    expect(keep.documents[0].pages[0].ocrText?.text).toBe('t');
    const drop = parseBackupManifest(manifestJson({ documents: [baseDoc({}, page('{"not":"an array"}'))] }));
    expect(drop.documents[0].pages[0].ocrText).toBeNull();
  });
});

// ── hostile ZIP archives ──────────────────────────────────────────────────

function u32(buf: Uint8Array, off: number, v: number) {
  buf[off] = v & 0xff;
  buf[off + 1] = (v >>> 8) & 0xff;
  buf[off + 2] = (v >>> 16) & 0xff;
  buf[off + 3] = (v >>> 24) & 0xff;
}

/** Offset of the first central-directory record of an archive made by buildZip. */
function centralOffset(zip: Uint8Array): number {
  const eocd = zip.length - 22;
  return zip[eocd + 16] | (zip[eocd + 17] << 8) | (zip[eocd + 18] << 16) | (zip[eocd + 19] << 24);
}

describe('readZip hardening (SEC-4)', () => {
  const ok = () => buildZip([{ name: 'a.txt', data: 'hello' }]);

  it('still reads archives from buildZip and returns independent buffers', () => {
    const zip = buildZip([{ name: 'a/b.txt', data: 'hi' }]);
    const entry = readZip(zip).get('a/b.txt')!;
    expect(utf8Decode(entry)).toBe('hi');
    expect(entry.buffer).not.toBe(zip.buffer); // a kept entry never pins the whole archive
    expect(entry.buffer.byteLength).toBe(entry.length);
  });

  it('rejects duplicate entry names', () => {
    expect(() => readZip(buildZip([{ name: 'manifest.json', data: '{}' }, { name: 'manifest.json', data: '{"x":1}' }]))).toThrow(
      'Duplicate ZIP entry'
    );
  });

  it('rejects encrypted and data-descriptor entries (local header flags)', () => {
    for (const flag of [0x0001, 0x0008]) {
      const zip = ok();
      zip[6] = flag | 0x00;
      expect(() => readZip(zip)).toThrow('Unsupported ZIP entry');
    }
  });

  it('rejects central-directory flags and symlink entries', () => {
    const flagged = ok();
    flagged[centralOffset(flagged) + 8] = 0x01;
    expect(() => readZip(flagged)).toThrow('encrypted');

    const link = ok();
    u32(link, centralOffset(link) + 38, (0o120777 << 16) >>> 0);
    expect(() => readZip(link)).toThrow('symbolic link');

    const regular = ok();
    u32(regular, centralOffset(regular) + 38, (0o100644 << 16) >>> 0);
    expect(readZip(regular).has('a.txt')).toBe(true);
  });

  it('rejects an archive whose central directory was stripped or truncated', () => {
    const valid = ok();
    const truncated = valid.subarray(0, centralOffset(valid)); // stops right before Central Directory
    expect(() => readZip(truncated)).toThrow('Invalid ZIP archive:');

    // Truncated inside Central Directory
    const cutMidCD = valid.subarray(0, centralOffset(valid) + 47);
    expect(() => readZip(cutMidCD)).toThrow('truncated central directory');
  });

  it('rejects control characters, drive colons, backslashes and dot segments in names', () => {
    for (const name of ['a\u0000b', 'a\u001fb', 'a\u007fb', 'C:evil', 'dir/c:x', './a', 'a/./b', 'a/../b', '../a', '/abs', 'a//b', 'a/']) {
      expect(() => readZip(buildZip([{ name, data: 'x' }]))).toThrow('Unsafe ZIP entry path');
    }
    // a raw backslash inside the stored name (buildZip would rewrite it, so patch the bytes)
    const zip = buildZip([{ name: 'a|b', data: 'x' }], new Date('2026-01-01T00:00:00Z'));
    const at = Array.from(zip).indexOf('|'.charCodeAt(0));
    zip[at] = '\\'.charCodeAt(0);
    expect(() => readZip(zip)).toThrow('Unsafe ZIP entry path');
  });

  it('enforces the entry-count limit', () => {
    const many = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => ({ name: `f${i}`, data: '' }));
    expect(() => readZip(buildZip(many))).toThrow('too many entries');
    const exactly = Array.from({ length: 50 }, (_, i) => ({ name: `f${i}`, data: '' }));
    expect(readZip(buildZip(exactly)).size).toBe(50);
  });
});

describe('base64ToUint8 validation (SEC-4)', () => {
  it('rejects invalid characters and lengths instead of silently corrupting bytes', () => {
    for (const bad of ['@@@@', 'AAA*', 'AA=A', 'AAAAA', 'A', '====']) {
      expect(() => base64ToUint8(bad)).toThrow('Invalid base64');
    }
    expect(Array.from(base64ToUint8('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(base64ToUint8('AQI='))).toEqual([1, 2]);
    expect(Array.from(base64ToUint8('AQ=='))).toEqual([1]);
    expect(Array.from(base64ToUint8('AQ\nID\r\n'))).toEqual([1, 2, 3]); // whitespace is still tolerated
    expect(base64ToUint8('').length).toBe(0);
  });
});
