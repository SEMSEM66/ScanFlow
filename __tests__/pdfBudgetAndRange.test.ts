/// <reference types="node" />
import { beforeAll, describe, expect, it, jest } from '@jest/globals';

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: {
    manipulate: jest.fn(() => ({
      renderAsync: jest.fn(async () => ({
        saveAsync: jest.fn(async () => ({ uri: 'file:///fake/manipulated.jpg', width: 1000, height: 1000 })),
        release: jest.fn(),
      })),
      release: jest.fn(),
    })),
  },
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///data/user/0/com.scanflow/',
  cacheDirectory: 'file:///data/user/0/com.scanflow/cache/',
  getInfoAsync: jest.fn(async () => ({ exists: true })),
  makeDirectoryAsync: jest.fn(async () => {}),
  deleteAsync: jest.fn(async () => {}),
  copyAsync: jest.fn(async () => {}),
  moveAsync: jest.fn(async () => {}),
  readAsStringAsync: jest.fn(async () => ''),
  writeAsStringAsync: jest.fn(async () => {}),
  EncodingType: { Base64: 'base64', UTF8: 'utf8' },
}));

import { PDFDocument } from 'pdf-lib';
import { A4_PT, pagePixelSize } from '../src/imaging/pageFormat';
import { DEFAULT_ADJUSTMENTS } from '../src/imaging/types';
import { PageRenderer } from '../src/imaging/renderer';
import { buildPdf, parsePageRange, planMailBudget } from '../src/imaging/pdf';
import { sanitizeWinAnsi } from '../src/ocr/pdfTextLayer';
import { ImagePipelineService } from '../src/services/ImagePipelineService';
import type { DocumentPage } from '../src/types';
import { loadHeadlessSkia } from './helpers/skia';

let testImageB64: string;
const DPI = 150;

beforeAll(async () => {
  const { Skia } = await loadHeadlessSkia();
  const r = new PageRenderer(Skia);
  const a4 = pagePixelSize({ widthPt: A4_PT.width, heightPt: A4_PT.height, standard: 'a4' }, DPI);
  const data = new Uint8Array(a4.width * a4.height * 4).fill(250);
  for (let y = 100; y < 300; y++) {
    for (let x = 100; x < a4.width - 100; x++) {
      data.set([20, 20, 20, 255], (y * a4.width + x) * 4);
    }
  }
  const img = r.imageFromRgba(data, a4.width, a4.height);
  testImageB64 = r.encodeJpeg(img, 85);
  img.dispose?.();
});

describe('Mail-size budget rendering & proxy integrity (__tests__/pdfBudgetAndRange.test.ts)', () => {
  it('renderForExportBudget decodes originalUri strictly once and fits within target byte budget', async () => {
    const { Skia } = await loadHeadlessSkia();
    const pipeline = new ImagePipelineService(Skia);

    // Spy on decodeFile to verify originalUri is decoded strictly ONCE
    const decodeSpy = jest.spyOn(pipeline as any, 'decodeFile').mockImplementation(async () => {
      return (pipeline as any).r.decode(testImageB64);
    });

    const page: DocumentPage = {
      id: 'p1',
      documentId: 'doc1',
      pageNumber: 1,
      originalUri: 'file:///fake/orig_01.jpg',
      proxyUri: 'file:///fake/proxy_01.jpg',
      previewUri: 'file:///fake/prev_01.jpg',
      renderKey: 'rk1',
      legacyOriginalUri: null,
      filter: 'auto',
      rotation: 0,
      corners: null,
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      pageFormat: 'a4',
      annotations: undefined,
      createdAt: 0,
      updatedAt: 0,
    };

    // Budget: 150 KB (lower than default ~300 KB for 150 dpi at q=80)
    const targetBytes = 150 * 1024;
    const rendered = await pipeline.renderForExportBudget(page, targetBytes, 150, 80);

    // Verify decode was called strictly 1 time
    expect(decodeSpy).toHaveBeenCalledTimes(1);

    // Verify rendered size fits within budget
    const renderedBytes = Math.round((rendered.base64.length * 3) / 4);
    expect(renderedBytes).toBeLessThanOrEqual(targetBytes);
    expect(rendered.dpi).toBeGreaterThanOrEqual(72);
  });

  it('ensureProxy writes ONLY the proxy file and NEVER replaces originalUri', async () => {
    const { Skia } = await loadHeadlessSkia();
    const pipeline = new ImagePipelineService(Skia);

    const origUri = 'file:///fake/persistent_original.jpg';

    // Mock decodeFile to return a synthetic image
    jest.spyOn(pipeline as any, 'decodeFile').mockImplementation(async () => {
      return (pipeline as any).r.decode(testImageB64);
    });

    // Mock makeProxy
    const makeProxySpy = jest
      .spyOn(pipeline as any, 'makeProxy')
      .mockResolvedValue('file:///fake/proxies/proxy_created.jpg');

    const result = await pipeline.ensureProxy({
      originalUri: origUri,
      proxyUri: null as any,
    });

    // originalUri must stay bit-identical to avoid invalidating ocrKey
    expect(result.originalUri).toBe(origUri);
    expect(result.proxyUri).toBe('file:///fake/proxies/proxy_created.jpg');
    expect(result.changed).toBe(true);
    expect(makeProxySpy).toHaveBeenCalledWith(origUri, expect.any(Number), expect.any(Number));
  });

  it('generates a multi-page PDF fitting within mail-size limit (2 MB preset)', async () => {
    const { Skia } = await loadHeadlessSkia();
    const pipeline = new ImagePipelineService(Skia);

    jest.spyOn(pipeline as any, 'decodeFile').mockImplementation(async () => {
      return (pipeline as any).r.decode(testImageB64);
    });

    const makePage = (n: number): DocumentPage => ({
      id: `p${n}`,
      documentId: 'doc1',
      pageNumber: n,
      originalUri: `file:///fake/orig_${n}.jpg`,
      proxyUri: `file:///fake/proxy_${n}.jpg`,
      previewUri: `file:///fake/prev_${n}.jpg`,
      renderKey: `rk${n}`,
      legacyOriginalUri: null,
      filter: 'auto',
      rotation: 0,
      corners: null,
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      pageFormat: 'a4',
      annotations: undefined,
      createdAt: 0,
      updatedAt: 0,
    });

    const pages = [makePage(1), makePage(2), makePage(3)];
    const plan = planMailBudget(pages.length, 2 * 1024 * 1024, { hasTextLayer: true, hasPassword: false });

    let usedBytes = 0;
    const doc = await buildPdf(
      pages.length,
      async (i) => {
        const remainingPages = pages.length - i;
        const overhead = plan.pdfOverheadBytes + (remainingPages * 25 * 1024);
        const dynamicBudget = Math.max(
          30 * 1024,
          Math.floor((plan.maxBytes * 0.95 - overhead - usedBytes) / remainingPages)
        );
        const r = await pipeline.renderForExportBudget(pages[i], dynamicBudget, plan.plannedDpi, plan.plannedQuality);
        usedBytes += Math.round((r.base64.length * 3) / 4);
        return { jpeg: r.base64, widthPt: r.widthPt, heightPt: r.heightPt };
      },
      {
        title: 'Rechnung',
        watermark: sanitizeWinAnsi('VERTRAULICH – GROẞHANDEL'),
      }
    );

    const pdfBytes = await doc.save();
    expect(pdfBytes.byteLength).toBeLessThanOrEqual(2 * 1024 * 1024);

    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBe(3);
  });

  it('parses page scope and ranges for selective export', () => {
    const pages = [1, 2, 3, 4, 5];
    const range1 = parsePageRange('1-2, 4', pages.length);
    expect(range1).toEqual([0, 1, 3]);

    const range2 = parsePageRange('3', pages.length);
    expect(range2).toEqual([2]);

    const rangeAll = parsePageRange('1-999999', pages.length);
    expect(rangeAll).toEqual([0, 1, 2, 3, 4]);
  });
});
