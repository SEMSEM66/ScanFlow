/// <reference types="node" />
import { beforeAll, describe, expect, it } from '@jest/globals';
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream } from 'pdf-lib';
import {
  buildPdf,
  estimatePdfKb,
  formatPageNumberLabel,
  MAX_WATERMARK_LENGTH,
  parsePageRange,
  planMailBudget,
  PDF_PRODUCER,
  sanitizeWatermarkText,
} from '../src/imaging/pdf';
import { A4_PT, LETTER_PT, pagePixelSize } from '../src/imaging/pageFormat';
import { PageRenderer } from '../src/imaging/renderer';
import { loadHeadlessSkia } from './helpers/skia';

let jpegA4: string;
let jpegLetter: string;
const DPI = 150;

beforeAll(async () => {
  const { Skia } = await loadHeadlessSkia();
  const r = new PageRenderer(Skia);
  const make = (w: number, h: number) => {
    const data = new Uint8Array(w * h * 4).fill(255);
    for (let y = 40; y < 60; y++) for (let x = 40; x < w - 40; x++) data.set([20, 20, 20, 255], (y * w + x) * 4);
    const img = r.imageFromRgba(data, w, h);
    const b64 = r.encodeJpeg(img, 75);
    img.dispose?.();
    return b64;
  };
  const a4 = pagePixelSize({ widthPt: A4_PT.width, heightPt: A4_PT.height, standard: 'a4' }, DPI);
  const lt = pagePixelSize({ widthPt: LETTER_PT.width, heightPt: LETTER_PT.height, standard: 'letter' }, DPI);
  jpegA4 = make(a4.width, a4.height);
  jpegLetter = make(lt.width, lt.height);
});

function imageXObjects(doc: PDFDocument) {
  const out: { width: number; height: number; filter: string }[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') {
      out.push({
        width: (obj.dict.get(PDFName.of('Width')) as PDFNumber).asNumber(),
        height: (obj.dict.get(PDFName.of('Height')) as PDFNumber).asNumber(),
        filter: String(obj.dict.get(PDFName.of('Filter'))),
      });
    }
  }
  return out;
}

describe('PDF export (pdf-lib)', () => {
  it('one full-bleed JPEG per page at the exact page size, with metadata', async () => {
    const hookCalls: number[] = [];
    const progress: number[] = [];
    const doc = await buildPdf(
      2,
      async (i) =>
        i === 0
          ? { jpeg: jpegA4, widthPt: A4_PT.width, heightPt: A4_PT.height }
          : { jpeg: jpegLetter, widthPt: LETTER_PT.width, heightPt: LETTER_PT.height },
      {
        title: 'Rechnung März – Ä Ö Ü',
        creationDate: new Date('2025-01-02T03:04:05Z'),
        textLayer: ({ pageIndex }) => void hookCalls.push(pageIndex),
        onProgress: (d) => progress.push(d),
      }
    );
    const bytes = await doc.save();
    const loaded = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(loaded.getPageCount()).toBe(2);
    const [p1, p2] = loaded.getPages();
    expect(p1.getMediaBox().width).toBeCloseTo(A4_PT.width, 2);
    expect(p1.getMediaBox().height).toBeCloseTo(A4_PT.height, 2);
    expect(p2.getMediaBox().width).toBeCloseTo(LETTER_PT.width, 2);
    expect(p2.getMediaBox().height).toBeCloseTo(LETTER_PT.height, 2);
    expect(loaded.getTitle()).toBe('Rechnung März – Ä Ö Ü');
    expect(loaded.getProducer()).toBe(PDF_PRODUCER);
    expect(loaded.getCreator()).toBe(PDF_PRODUCER);
    expect(loaded.getCreationDate()?.toISOString()).toBe('2025-01-02T03:04:05.000Z');
    const imgs = imageXObjects(loaded);
    expect(imgs).toHaveLength(2);
    expect(imgs.every((i) => i.filter === '/DCTDecode')).toBe(true);
    // pixel size / page size ⇒ effective DPI
    const a4img = imgs.find((i) => i.width < 1260 && i.width > 1230)!;
    expect((a4img.width / A4_PT.width) * 72).toBeCloseTo(DPI, 0);
    expect((a4img.height / A4_PT.height) * 72).toBeCloseTo(DPI, 0);
    // content stream draws the image over the full page
    const contents = p1.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
    const content = refs
      .map((r) => {
        const s = (r instanceof PDFRef ? loaded.context.lookup(r) : r) as PDFRawStream;
        return Buffer.from(decodePDFRawStream(s).decode()).toString('latin1');
      })
      .join('\n');
    expect(content).toMatch(new RegExp(`${A4_PT.width} 0 0 ${A4_PT.height} 0 0 cm`));
    expect(hookCalls).toEqual([0, 1]);
    expect(progress).toEqual([1, 2]);
  });

  it('adds a watermark without changing the page size', async () => {
    const doc = await buildPdf(1, async () => ({ jpeg: jpegA4, widthPt: A4_PT.width, heightPt: A4_PT.height }), {
      title: 'x',
      watermark: 'VERTRAULICH',
    });
    const loaded = await PDFDocument.load(await doc.save());
    expect(loaded.getPage(0).getMediaBox().width).toBeCloseTo(A4_PT.width, 2);
    const fonts = loaded.getPage(0).node.Resources()?.get(PDFName.of('Font'));
    expect(fonts).toBeTruthy();
  });

  it('size estimate scales with pages, DPI and quality', () => {
    expect(estimatePdfKb(2, 150, 'medium')).toBeGreaterThan(estimatePdfKb(1, 150, 'medium'));
    expect(estimatePdfKb(1, 300, 'medium')).toBeGreaterThan(estimatePdfKb(1, 200, 'medium'));
    expect(estimatePdfKb(1, 200, 'high')).toBeGreaterThan(estimatePdfKb(1, 200, 'low'));
  });

  it('filter-aware size estimate accounts for B&W compression savings', () => {
    const colorKb = estimatePdfKb(2, 200, 'medium', ['auto', 'auto']);
    const bwKb = estimatePdfKb(2, 200, 'medium', ['blackAndWhite', 'blackAndWhite']);
    expect(bwKb).toBeLessThan(colorKb * 0.5);
  });

  it('parses 1-based page ranges safely into 0-based indices and protects against DoS', () => {
    expect(parsePageRange('1-3, 5', 5)).toEqual([0, 1, 2, 4]);
    expect(parsePageRange(' 2, 4-5 ', 10)).toEqual([1, 3, 4]);
    expect(parsePageRange('1', 5)).toEqual([0]);
    expect(parsePageRange('2, 2, 2', 5)).toEqual([1]); // deduplicated

    // Clamps against pageCount before looping (DoS protection against "1-999999")
    const clamped = parsePageRange('1-999999', 4);
    expect(clamped).toEqual([0, 1, 2, 3]);

    // Invalid formats return null
    expect(parsePageRange('', 5)).toBeNull();
    expect(parsePageRange('   ', 5)).toBeNull();
    expect(parsePageRange('abc', 5)).toBeNull();
    expect(parsePageRange('5-2', 5)).toBeNull();
    expect(parsePageRange('10-20', 5)).toBeNull();
    expect(parsePageRange('0', 5)).toBeNull();
    expect(parsePageRange('1, -3', 5)).toBeNull();
  });

  it('plans mail size budget with overhead reservations and readability floor', () => {
    const plan2Mb = planMailBudget(5, 2 * 1024 * 1024, { hasTextLayer: true, hasPassword: true });
    expect(plan2Mb.pdfOverheadBytes).toBe(16 * 1024);
    expect(plan2Mb.textLayerOverheadBytes).toBe(5 * 25 * 1024);
    expect(plan2Mb.encryptionOverheadBytes).toBe(Math.round(2 * 1024 * 1024 * 0.06));
    expect(plan2Mb.imageBudgetBytes).toBeLessThan(2 * 1024 * 1024);
    expect(plan2Mb.plannedDpi).toBeGreaterThanOrEqual(72);
    expect(plan2Mb.plannedQuality).toBeGreaterThanOrEqual(38);

    const plan10Mb = planMailBudget(2, 10 * 1024 * 1024, { hasTextLayer: false, hasPassword: false });
    expect(plan10Mb.plannedDpi).toBe(200);
    expect(plan10Mb.plannedQuality).toBe(80);
  });

  it('draws corner page numbers for 1-page and N-page docs and clamps inside narrow A5 margins', async () => {
    const decodePageStream = (loaded: PDFDocument, idx: number) => {
      const contents = loaded.getPage(idx).node.Contents();
      const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
      return refs
        .map((r) => {
          const s = (r instanceof PDFRef ? loaded.context.lookup(r) : r) as PDFRawStream;
          return Buffer.from(decodePDFRawStream(s).decode()).toString('latin1');
        })
        .join('\n');
    };

    // 1-page short format
    const singleDoc = await buildPdf(
      1,
      async () => ({ jpeg: jpegA4, widthPt: A4_PT.width, heightPt: A4_PT.height }),
      { title: 'single', pageNumbers: { format: 'short' } }
    );
    const loadedSingle = await PDFDocument.load(await singleDoc.save());
    expect(decodePageStream(loadedSingle, 0)).toContain('Tf');
    expect(formatPageNumberLabel(1, 1, { format: 'short' })).toBe('1 / 1');

    // N-page full format on narrow A5 (419.53 x 595.28 pt)
    const a5W = 419.53;
    const a5H = 595.28;
    const multiDoc = await buildPdf(
      3,
      async () => ({ jpeg: jpegA4, widthPt: a5W, heightPt: a5H }),
      {
        title: 'multi',
        pageNumbers: { format: 'full', labelPage: 'Seite', labelOf: 'von' },
      }
    );
    const loadedMulti = await PDFDocument.load(await multiDoc.save());
    expect(loadedMulti.getPageCount()).toBe(3);
    const stream2 = decodePageStream(loadedMulti, 1);
    expect(stream2).toContain('Tj');
    // Check Tm translation x coordinate is safely inside [8, a5W - 8]
    const tmMatches = [...stream2.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)];
    expect(tmMatches.length).toBeGreaterThan(0);
    const lastTm = tmMatches[tmMatches.length - 1];
    const x = parseFloat(lastTm[1]);
    const y = parseFloat(lastTm[2]);
    expect(x).toBeGreaterThanOrEqual(8);
    expect(x).toBeLessThan(a5W - 8);
    expect(y).toBeGreaterThanOrEqual(8);
    expect(y).toBeLessThan(a5H);
    expect(formatPageNumberLabel(2, 3, { format: 'full', labelPage: 'Seite', labelOf: 'von' })).toBe(
      'Seite 2 von 3'
    );
  });

  it('sanitizes custom watermarks via WinAnsi, strips control chars, and caps at 40 chars', async () => {
    const raw = '  GEHEIM\r\n\tARCHIV\u0007 — 123456789012345678901234567890  ';
    const clean = sanitizeWatermarkText(raw);
    expect(clean.length).toBeLessThanOrEqual(MAX_WATERMARK_LENGTH);
    expect(clean).not.toMatch(/[\r\n\t\u0007]/);
    expect(clean.startsWith('GEHEIM ARCHIV')).toBe(true);

    // Non-WinAnsi emoji/cyrillic is safely handled without throwing in buildPdf
    const doc = await buildPdf(
      1,
      async () => ({ jpeg: jpegA4, widthPt: A4_PT.width, heightPt: A4_PT.height }),
      { title: 'wm', watermark: 'VERTRAULICH 🔒 ' + 'X'.repeat(50) }
    );
    const bytes = await doc.save();
    expect(bytes.byteLength).toBeGreaterThan(0);
  });
});
