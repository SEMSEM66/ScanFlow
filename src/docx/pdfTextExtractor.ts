import { PDFDocument } from 'pdf-lib';
import { pageText } from '../ocr/text';
import type { OcrLine } from '../ocr/types';
import {
  MAX_CMAP_ENTRIES,
  MAX_DECOMPRESSED_STREAM_BYTES,
  extractPageFontDecoders,
  parseToUnicodeCMap,
  safeDecodePDFRawStream,
  type FontDecoder,
} from './pdfCmap';
import { extractPageSpans, readPageContentString } from './pdfContentParser';
import { spansToOcrLines } from './pdfLayoutLines';

export {
  MAX_CMAP_ENTRIES,
  MAX_DECOMPRESSED_STREAM_BYTES,
  parseToUnicodeCMap,
  safeDecodePDFRawStream,
  type FontDecoder,
};

export interface ExtractedPdfPage {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  lines: OcrLine[];
  text: string;
}

/**
 * Pure-TypeScript extractor that reads embedded text and bounding boxes from
 * PDF bytes (works in Expo Go, IPA, and Node tests).
 */
export async function extractPdfTextFromBytes(pdfBytes: Uint8Array): Promise<ExtractedPdfPage[]> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPages();
  const result: ExtractedPdfPage[] = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const { width, height } = page.getSize();
    const content = readPageContentString(page);
    const fontDecoders = extractPageFontDecoders(page);
    const spans = extractPageSpans(content, fontDecoders, width, height);
    const lines = spansToOcrLines(spans, width, height);
    const text = pageText(lines);

    result.push({
      pageNumber: i + 1,
      widthPt: width,
      heightPt: height,
      lines,
      text,
    });
  }

  return result;
}
