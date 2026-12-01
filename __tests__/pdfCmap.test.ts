import { describe, expect, it } from '@jest/globals';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import {
  MAX_CMAP_ENTRIES,
  MAX_DECOMPRESSED_STREAM_BYTES,
  decodePdfBytes,
  decodeWinAnsiByte,
  parseToUnicodeCMap,
  safeDecodePDFRawStream,
} from '../src/docx/pdfCmap';

describe('pdfCmap', () => {
  it('parses beginbfchar and single/multi-UTF16 beginbfrange entries', () => {
    const cmapText = `
      /CIDInit /ProcSet findresource begin
      1 begincodespacerange
        <0000> <FFFF>
      endcodespacerange
      2 beginbfchar
        <0001> <0041>
        <0002> <00E4>
      endbfchar
      2 beginbfrange
        <0010> <0012> <0030>
        <0020> <0021> <00660069>
      endbfrange
      1 beginbfrange
        <0030> <0031> [<0058> <0059>]
      endbfrange
    `;
    const decoder = parseToUnicodeCMap(cmapText);
    expect(decoder.twoByte).toBe(true);
    expect(decoder.cmap).not.toBeNull();
    expect(decoder.cmap?.get(0x0001)).toBe('A');
    expect(decoder.cmap?.get(0x0002)).toBe('ä');
    expect(decoder.cmap?.get(0x0010)).toBe('0');
    expect(decoder.cmap?.get(0x0012)).toBe('2');
    expect(decoder.cmap?.get(0x0020)).toBe('fi');
    expect(decoder.cmap?.get(0x0021)).toBe('fj');
    expect(decoder.cmap?.get(0x0030)).toBe('X');
    expect(decoder.cmap?.get(0x0031)).toBe('Y');
  });

  it('caps CMap entries at MAX_CMAP_ENTRIES', () => {
    const lines: string[] = ['beginbfchar'];
    for (let i = 0; i < MAX_CMAP_ENTRIES + 50; i++) {
      const hex = i.toString(16).padStart(4, '0');
      lines.push(`<${hex}> <0041>`);
    }
    lines.push('endbfchar');
    const decoder = parseToUnicodeCMap(lines.join('\n'));
    expect(decoder.cmap?.size).toBe(MAX_CMAP_ENTRIES);
  });

  it('decodes WinAnsi 0x80..0x9F bytes and UTF-16BE BOM strings', () => {
    expect(decodeWinAnsiByte(0x80)).toBe('€');
    expect(decodeWinAnsiByte(0x96)).toBe('–');
    expect(decodeWinAnsiByte(0xe4)).toBe('ä');
    expect(decodePdfBytes([0xfe, 0xff, 0x00, 0x48, 0x00, 0x69])).toBe('Hi');
  });

  it('enforces MAX_DECOMPRESSED_STREAM_BYTES cap in safeDecodePDFRawStream', async () => {
    expect(MAX_DECOMPRESSED_STREAM_BYTES).toBe(16 * 1024 * 1024);
    const pdfDoc = await PDFDocument.create();
    const raw = pdfDoc.context.stream(new Uint8Array([65, 66, 67, 68]));
    expect(raw).toBeInstanceOf(PDFRawStream);
    expect(Array.from(safeDecodePDFRawStream(raw, 10))).toEqual([65, 66, 67, 68]);
    expect(() => safeDecodePDFRawStream(raw, 2)).toThrow(/exceeds limit/);
  });
});
