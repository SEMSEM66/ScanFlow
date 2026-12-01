/// <reference types="node" />
/**
 * Always-On Fast Headless End-to-End Scan Pipeline Regression Suite (IMG-1).
 * Chains: downscale -> detectDocument -> PageRenderer (all 7 filters in FILTER_ORDER)
 *         -> encodeJpeg -> buildPdf + drawTextLayer -> extractPdfTextFromBytes.
 *
 * Runs headless with 0 disk writes unless SCANFLOW_SAMPLES_DIR is set.
 * Strictly verifies AGENTS.md §8 quality gates without loosening any threshold.
 */
import { describe, expect, it } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { loadHeadlessSkia } from './helpers/skia';
import { cornerError, makeFlatPage, pageMetrics, photograph } from './helpers/synthetic';
import { PageRenderer } from '../src/imaging/renderer';
import { detectDocument } from '../src/imaging/edgeDetection';
import { buildPdf, JPEG_QUALITY } from '../src/imaging/pdf';
import { FILTER_ORDER } from '../src/imaging/filters';
import { extractPdfTextFromBytes } from '../src/docx/pdfTextExtractor';
import type { FilterType, Quad } from '../src/imaging/types';
import type { OcrLine } from '../src/ocr/types';

const OUT = process.env.SCANFLOW_SAMPLES_DIR;

describe('Always-On E2E Scan Pipeline Regression Suite', () => {
  it('runs full scan pipeline: detect -> all 7 filters -> encode -> buildPdf + OCR text -> extract', async () => {
    const { Skia } = await loadHeadlessSkia();
    const r = new PageRenderer(Skia);

    const FW = 900;
    const FH = 1200;
    const page = makeFlatPage(1240, 1754, 11);
    const corners = [[150, 120], [770, 150], [810, 1090], [110, 1060]].map(([x, y]) => ({ x, y })) as Quad;
    const truthCorners: Quad = corners.map((p) => ({ x: p.x / FW, y: p.y / FH })) as Quad;

    const photo = photograph(page, {
      frameWidth: FW,
      frameHeight: FH,
      corners,
      background: 'wood',
      gradient: 0.4,
      shadow: 0.5,
      noise: 0.02,
    });

    const src = r.imageFromRgba(photo.data, FW, FH);

    let dir: string | null = null;
    if (OUT) {
      dir = path.resolve(OUT);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, '00-photo.jpg'), Buffer.from(r.encodeJpeg(src, 90), 'base64'));
    }

    // 1. Downscale & Edge Detection
    const small = r.downscale(src, 300);
    const det = detectDocument(r.readRgba(small));
    small.dispose?.();

    expect(det.detected).toBe(true);
    // AGENTS.md §8 detection gate: corner error <= 0.02 (2 %)
    expect(cornerError(det.corners, truthCorners)).toBeLessThanOrEqual(0.02);

    // 2. Render all 7 filters in FILTER_ORDER
    const cleanFilters: FilterType[] = ['auto', 'magicColor', 'grayscale', 'blackAndWhite', 'removeShadows'];

    for (const f of FILTER_ORDER) {
      const res = r.render(src, {
        corners: det.corners,
        rotation: 0,
        filter: f,
        pageFormat: 'auto',
        dpi: 150,
        maxLongSide: 800,
      });

      const rgba = r.readRgba(res.image);
      const m = pageMetrics(rgba, page);

      if (cleanFilters.includes(f)) {
        // AGENTS.md §8 quality gates
        expect(m.paperMean).toBeGreaterThanOrEqual(245);
        expect(m.paperGradient).toBeLessThanOrEqual(8);
        expect(m.borderP1).toBeGreaterThanOrEqual(235);
        const maxText = f === 'removeShadows' ? 110 : 70;
        expect(m.textMean).toBeLessThanOrEqual(maxText);
      } else if (f === 'lighten') {
        // Deterministic 'lighten' filter lift verification
        expect(m.paperMean).toBeGreaterThanOrEqual(230);
        expect(m.borderP1).toBeGreaterThanOrEqual(220);
        expect(m.paperGradient).toBeLessThan(15);
      } else if (f === 'original') {
        // Preserves photographic gradient without normalization
        expect(m.paperGradient).toBeGreaterThan(15);
      }

      if (dir) {
        fs.writeFileSync(
          path.join(dir, `${String(FILTER_ORDER.indexOf(f) + 1).padStart(2, '0')}-${f}.jpg`),
          Buffer.from(r.encodeJpeg(res.image, 85), 'base64')
        );
      }

      res.image.dispose?.();
    }

    // 3. Round-trip PDF build with invisible OCR text layer (3 Tr) and text extraction
    const ocrLines: OcrLine[] = [
      {
        text: 'ScanFlow True Irreversible Redaction E2E Test',
        confidence: 0.99,
        box: { x: 0.1, y: 0.1, w: 0.8, h: 0.04 },
        words: [
          { text: 'ScanFlow', box: { x: 0.1, y: 0.1, w: 0.15, h: 0.04 } },
          { text: 'True', box: { x: 0.28, y: 0.1, w: 0.08, h: 0.04 } },
          { text: 'Irreversible', box: { x: 0.38, y: 0.1, w: 0.18, h: 0.04 } },
          { text: 'Redaction', box: { x: 0.58, y: 0.1, w: 0.15, h: 0.04 } },
          { text: 'Test', box: { x: 0.75, y: 0.1, w: 0.08, h: 0.04 } },
        ],
      },
    ];

    const doc = await buildPdf(
      2,
      async (i) => {
        const res = r.render(src, {
          corners: det.corners,
          rotation: 0,
          filter: i === 0 ? 'auto' : 'blackAndWhite',
          pageFormat: 'a4',
          dpi: 200,
          maxLongSide: 800,
        });
        const jpeg = r.encodeJpeg(res.image, JPEG_QUALITY.medium);
        res.image.dispose?.();
        return {
          jpeg,
          widthPt: res.page.widthPt,
          heightPt: res.page.heightPt,
          text: i === 0 ? ocrLines : undefined,
        };
      },
      { title: 'ScanFlow Regression Test', watermark: 'VERTRAULICH' }
    );

    const pdfBytes = await doc.save();
    expect(pdfBytes.byteLength).toBeGreaterThan(1000);

    // Verify PDF text extraction recovers the text layer
    const extracted = await extractPdfTextFromBytes(pdfBytes);
    expect(extracted).toHaveLength(2);
    expect(extracted[0].text).toContain('ScanFlow');
    expect(extracted[0].text).toContain('Redaction');

    if (dir) {
      fs.writeFileSync(path.join(dir, 'sample.pdf'), Buffer.from(pdfBytes));
      fs.writeFileSync(
        path.join(dir, 'detection.json'),
        JSON.stringify({ detected: det, truth: truthCorners }, null, 2)
      );
    }

    src.dispose?.();
  }, 30000);
});
