import { PDFDocument, PDFFont, PDFPage, StandardFonts, degrees, rgb } from 'pdf-lib';
import { drawTextLayer } from '../ocr/pdfTextLayer';
import type { OcrLine } from '../ocr/types';
import { safeWarn } from '../utils/safeLog';

/**
 * PDF builder on pdf-lib (pure JS, works in Expo Go / Hermes and Node).
 * One full-bleed JPEG per page at the exact page size in points, optionally
 * with an invisible OCR text layer (searchable PDF).
 */

export interface PdfPageInput {
  /** JPEG as base64 (no data: prefix) or bytes. */
  jpeg: string | Uint8Array;
  widthPt: number;
  heightPt: number;
  /** Recognized text of the page (normalized boxes) → invisible, searchable text layer. */
  text?: OcrLine[] | null;
}

/** Extra drawing hook on a finished page (after image and text layer, before the watermark). */
export interface PdfTextLayerContext {
  doc: PDFDocument;
  page: PDFPage;
  pageIndex: number;
  widthPt: number;
  heightPt: number;
}
export type PdfTextLayerHook = (ctx: PdfTextLayerContext) => Promise<void> | void;

export interface PdfBuildOptions {
  title: string;
  creationDate?: Date;
  /** Optional diagonal watermark text (e.g. "VERTRAULICH"). Latin-1 only. */
  watermark?: string;
  textLayer?: PdfTextLayerHook;
  onProgress?: (done: number, total: number) => void;
}

export const PDF_PRODUCER = 'ScanFlow';

/**
 * Builds the PDF page by page; `getPage` is awaited sequentially so only one
 * rendered page needs to exist outside pdf-lib at a time.
 */
export async function buildPdf(
  pageCount: number,
  getPage: (index: number) => Promise<PdfPageInput>,
  opts: PdfBuildOptions
): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const now = opts.creationDate ?? new Date();
  doc.setTitle(opts.title, { showInWindowTitleBar: true });
  doc.setProducer(PDF_PRODUCER);
  doc.setCreator(PDF_PRODUCER);
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  const font = opts.watermark ? await doc.embedFont(StandardFonts.HelveticaBold) : null;
  let textFont: PDFFont | null = null;

  for (let i = 0; i < pageCount; i++) {
    const input = await getPage(i);
    const page = doc.addPage([input.widthPt, input.heightPt]);
    const img = await doc.embedJpg(input.jpeg);
    page.drawImage(img, { x: 0, y: 0, width: input.widthPt, height: input.heightPt });
    if (input.text && input.text.length > 0) {
      textFont ??= await doc.embedFont(StandardFonts.Helvetica);
      try {
        drawTextLayer(page, textFont, input.text, input.widthPt, input.heightPt);
      } catch (err) {
        // the page stays an image-only page
        safeWarn(`[pdf] text layer skipped on page ${i + 1}`, err);
      }
    }
    if (opts.textLayer) {
      await opts.textLayer({ doc, page, pageIndex: i, widthPt: input.widthPt, heightPt: input.heightPt });
    }
    if (opts.watermark && font) drawWatermark(page, opts.watermark, font, input.widthPt, input.heightPt);
    opts.onProgress?.(i + 1, pageCount);
  }
  return doc;
}

function drawWatermark(
  page: PDFPage,
  text: string,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  w: number,
  h: number
) {
  const size = Math.min(w, h) * 0.09;
  const tw = font.widthOfTextAtSize(text, size);
  const angle = Math.atan2(h, w);
  const cx = w / 2 - (Math.cos(angle) * tw) / 2 + (Math.sin(angle) * size) / 3;
  const cy = h / 2 - (Math.sin(angle) * tw) / 2 - (Math.cos(angle) * size) / 3;
  page.drawText(text, {
    x: cx,
    y: cy,
    size,
    font,
    color: rgb(0.86, 0.08, 0.24),
    opacity: 0.2,
    rotate: degrees((angle * 180) / Math.PI),
  });
}

/** JPEG quality (0–100) per export quality preset. */
export const JPEG_QUALITY = { low: 55, medium: 75, high: 90 } as const;

/** Mail-size limit presets. */
export type MailSizePreset = 'none' | '2mb' | '5mb' | '10mb';

export const MAIL_SIZE_LIMITS: Record<Exclude<MailSizePreset, 'none'>, number> = {
  '2mb': 2 * 1024 * 1024,
  '5mb': 5 * 1024 * 1024,
  '10mb': 10 * 1024 * 1024,
};

/**
 * Filter size multipliers for size estimation: B&W documents compress
 * significantly smaller than full-color photos.
 */
export function filterSizeMultiplier(filter?: string): number {
  switch (filter) {
    case 'blackAndWhite':
      return 0.38;
    case 'grayscale':
      return 0.65;
    default:
      return 1.0;
  }
}

/**
 * Approximate size in KB of one dense text page (A4, Auto filter) per DPI and
 * quality. 150 dpi measured with the Skia JPEG encoder on the synthetic invoice
 * (__tests__/renderer.test.ts: 213 / 274 / 410 KB); 200 / 300 dpi scaled by
 * pixel count. Real pages with more white space are usually smaller.
 */
export const ESTIMATED_PAGE_KB: Record<number, Record<'low' | 'medium' | 'high', number>> = {
  150: { low: 215, medium: 275, high: 410 },
  200: { low: 380, medium: 490, high: 730 },
  300: { low: 850, medium: 1100, high: 1640 },
};

/**
 * Filter-aware PDF size estimation in KB.
 */
export function estimatePdfKb(
  pageCount: number,
  dpi: number,
  quality: 'low' | 'medium' | 'high',
  pageFilters?: (string | undefined)[]
): number {
  const row = ESTIMATED_PAGE_KB[dpi] ?? ESTIMATED_PAGE_KB[200];
  const basePageKb = row[quality];
  if (!pageFilters || pageFilters.length === 0) {
    return Math.round(pageCount * basePageKb + 2);
  }
  let total = 0;
  const count = Math.min(pageCount, pageFilters.length);
  for (let i = 0; i < count; i++) {
    total += basePageKb * filterSizeMultiplier(pageFilters[i]);
  }
  // If more pages than provided filter entries, assume default for remainder
  if (pageCount > count) {
    total += (pageCount - count) * basePageKb;
  }
  return Math.max(1, Math.round(total + 2));
}

/**
 * Parses a 1-based page range string (e.g. "1-3, 5", "2", "1, 3-4")
 * into 0-based page indices, clamped to [0, pageCount - 1], deduplicated,
 * and sorted in ascending order.
 *
 * Clamps bounds against pageCount before allocating/looping to prevent DoS (e.g. "1-999999").
 * Returns null if the spec is invalid or produces no valid pages within the document.
 */
export function parsePageRange(spec: string, pageCount: number): number[] | null {
  if (pageCount <= 0) return null;
  const trimmed = spec.trim();
  if (!trimmed) return null;

  const parts = trimmed.split(',');
  const indices = new Set<number>();

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return null;

    if (/^\d+$/.test(part)) {
      const pageNum = parseInt(part, 10);
      if (pageNum >= 1 && pageNum <= pageCount) {
        indices.add(pageNum - 1);
      }
    } else {
      const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (!rangeMatch) return null;

      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (start > end || start < 1) return null;

      // Clamped against pageCount before looping (DoS protection)
      const clampedStart = Math.max(1, start);
      const clampedEnd = Math.min(pageCount, end);

      for (let p = clampedStart; p <= clampedEnd; p++) {
        indices.add(p - 1);
      }
    }
  }

  if (indices.size === 0) return null;
  return Array.from(indices).sort((a, b) => a - b);
}

export interface PlanMailBudgetOptions {
  hasTextLayer?: boolean;
  hasPassword?: boolean;
}

export interface MailBudgetPlan {
  maxBytes: number;
  pageCount: number;
  pdfOverheadBytes: number;
  textLayerOverheadBytes: number;
  encryptionOverheadBytes: number;
  safetyMarginBytes: number;
  imageBudgetBytes: number;
  targetBytesPerPage: number;
  plannedDpi: number;
  plannedQuality: number; // 0..100
}

/**
 * Plans a mail-size budget reserving overhead for PDF structure, invisible OCR text
 * layer (~25 KB/page), and optional PDFKit encryption (~6%).
 */
export function planMailBudget(
  pageCount: number,
  maxBytes: number,
  opts?: PlanMailBudgetOptions
): MailBudgetPlan {
  const count = Math.max(1, pageCount);
  const pdfOverheadBytes = 16 * 1024; // ~16 KB structure overhead
  const textLayerOverheadBytes = opts?.hasTextLayer ? count * 25 * 1024 : 0; // ~25 KB/page
  const encryptionOverheadBytes = opts?.hasPassword ? Math.round(maxBytes * 0.06) : 0; // ~6%
  const totalOverhead = pdfOverheadBytes + textLayerOverheadBytes + encryptionOverheadBytes;

  // 5% safety margin on the overall budget
  const usableBudget = Math.max(0, maxBytes * 0.95 - totalOverhead);
  const targetBytesPerPage = Math.floor(usableBudget / count);

  // Determine initial planned DPI and quality based on per-page budget
  let plannedDpi = 200;
  let plannedQuality = 75;

  if (targetBytesPerPage >= 500 * 1024) {
    plannedDpi = 200;
    plannedQuality = 80;
  } else if (targetBytesPerPage >= 350 * 1024) {
    plannedDpi = 200;
    plannedQuality = 70;
  } else if (targetBytesPerPage >= 220 * 1024) {
    plannedDpi = 150;
    plannedQuality = 70;
  } else if (targetBytesPerPage >= 140 * 1024) {
    plannedDpi = 150;
    plannedQuality = 55;
  } else if (targetBytesPerPage >= 90 * 1024) {
    plannedDpi = 100;
    plannedQuality = 50;
  } else {
    plannedDpi = 72;
    plannedQuality = 38;
  }

  return {
    maxBytes,
    pageCount: count,
    pdfOverheadBytes,
    textLayerOverheadBytes,
    encryptionOverheadBytes,
    safetyMarginBytes: Math.round(maxBytes * 0.05),
    imageBudgetBytes: usableBudget,
    targetBytesPerPage,
    plannedDpi,
    plannedQuality,
  };
}
