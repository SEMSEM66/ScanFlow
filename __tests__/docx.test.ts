/// <reference types="node" />
import { describe, expect, it } from '@jest/globals';
import { PDFContext, PDFDict, PDFDocument, PDFRawStream, StandardFonts } from 'pdf-lib';
import {
  parseToUnicodeCMap,
  safeDecodePDFRawStream,
  MAX_CMAP_ENTRIES,
  MAX_DECOMPRESSED_STREAM_BYTES,
} from '../src/docx/pdfTextExtractor';
import {
  base64ToUint8,
  buildDocx,
  buildDocxBase64,
  buildZip,
  crc32,
  escapeXml,
  extractPdfTextFromBytes,
  reconstructPageBlocks,
  uint8ToBase64,
  utf8Encode,
} from '../src/docx';
import { reconstructPageElements } from '../src/docx/docxBuilder';
import { buildPdf } from '../src/imaging/pdf';
import { A4_PT } from '../src/imaging/pageFormat';
import type { OcrLine } from '../src/ocr/types';

// 8×8 white JPEG for searchable PDF test
const WHITE_JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAAIAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AQH//2Q==';

/** Reads stored (method 0) entries out of a ZIP byte array for verification. */
function readZipEntries(zip: Uint8Array): Map<string, string> {
  const entries = new Map<string, string>();
  let pos = 0;
  const u16 = (o: number) => zip[o] | (zip[o + 1] << 8);
  const u32 = (o: number) =>
    (zip[o] | (zip[o + 1] << 8) | (zip[o + 2] << 16) | (zip[o + 3] << 24)) >>> 0;

  while (pos + 4 <= zip.length) {
    const sig = u32(pos);
    if (sig !== 0x04034b50) break;
    const compSize = u32(pos + 18);
    const nameLen = u16(pos + 26);
    const extraLen = u16(pos + 28);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = Buffer.from(zip.subarray(nameStart, nameStart + nameLen)).toString('utf8');
    const content = Buffer.from(zip.subarray(dataStart, dataStart + compSize)).toString('utf8');
    entries.set(name, content);
    pos = dataStart + compSize;
  }
  return entries;
}

describe('ZIP & Base64 helpers (src/docx/zip.ts)', () => {
  it('computes standard IEEE 802.3 CRC-32 and round-trips Base64 for all byte lengths', () => {
    expect(crc32(utf8Encode('123456789'))).toBe(0xcbf43926);
    for (let len = 0; len <= 35; len++) {
      const input = new Uint8Array(len);
      for (let i = 0; i < len; i++) input[i] = (i * 37 + 11) & 0xff;
      const b64 = uint8ToBase64(input);
      expect(b64).toBe(Buffer.from(input).toString('base64'));
      expect(base64ToUint8(b64)).toEqual(input);
    }
  });

  it('builds a valid ZIP container with local headers, central directory and EOCD', () => {
    const zip = buildZip([
      { name: 'hello.txt', data: 'Größe 12 €' },
      { name: 'sub/data.xml', data: '<root/>' },
    ]);
    // Local header PK\x03\x04
    expect(zip[0]).toBe(0x50);
    expect(zip[1]).toBe(0x4b);
    expect(zip[2]).toBe(0x03);
    expect(zip[3]).toBe(0x04);
    // EOCD at the end PK\x05\x06
    const eocd = zip.length - 22;
    expect(zip[eocd]).toBe(0x50);
    expect(zip[eocd + 1]).toBe(0x4b);
    expect(zip[eocd + 2]).toBe(0x05);
    expect(zip[eocd + 3]).toBe(0x06);

    const parsed = readZipEntries(zip);
    expect(parsed.get('hello.txt')).toBe('Größe 12 €');
    expect(parsed.get('sub/data.xml')).toBe('<root/>');
  });

  it('handles multi-chunk Base64 round-trip, inline ASCII whitespace, and rejects malformed/non-ASCII input', () => {
    // Multi-chunk (> 16383 bytes) with remainder 1 and 2
    for (const size of [16382, 16383, 16384, 32767, 50000]) {
      const buf = new Uint8Array(size);
      for (let i = 0; i < size; i++) buf[i] = (i * 73 + 5) & 0xff;
      const b64 = uint8ToBase64(buf);
      expect(b64).toBe(Buffer.from(buf).toString('base64'));
      expect(base64ToUint8(b64)).toEqual(buf);
    }

    // Inline ASCII whitespace (\r, \n, ' ', \t)
    const sample = utf8Encode('ScanFlow Steuer-Export 2026 €');
    const b64 = uint8ToBase64(sample);
    const withWhitespace = `  ${b64.slice(0, 8)}\r\n\t${b64.slice(8, 16)} ${b64.slice(16)}\n`;
    expect(base64ToUint8(withWhitespace)).toEqual(sample);
    expect(base64ToUint8('   \r\n\t  ')).toEqual(new Uint8Array(0));

    // Malformed padding and non-ASCII / invalid characters (SEC-4)
    expect(() => base64ToUint8('ABC')).toThrow('Invalid base64 input');
    expect(() => base64ToUint8('AA=A')).toThrow('Invalid base64 input');
    expect(() => base64ToUint8('====')).toThrow('Invalid base64 input');
    expect(() => base64ToUint8('A===')).toThrow('Invalid base64 input');
    expect(() => base64ToUint8('AB!D')).toThrow('Invalid base64 input');
    expect(() => base64ToUint8('ABäD')).toThrow('Invalid base64 input');
    expect(() => base64ToUint8('SGVsbG8=SGVs')).toThrow('Invalid base64 input');
  });

  it('rejects oversized base64 before allocating when outLen > maxBytes and decodes <= maxBytes identically (SEC4-3)', () => {
    const payload = utf8Encode('0123456789A'); // 11 bytes
    const b64 = uint8ToBase64(payload);

    expect(base64ToUint8(b64, 11)).toEqual(payload);
    expect(base64ToUint8(b64, 64)).toEqual(payload);
    expect(() => base64ToUint8(b64, 10)).toThrow(/exceeds limit/);

    // Even a huge declared size (e.g. 16 bytes) is rejected when maxBytes is 12 without allocating
    const sixteen = uint8ToBase64(new Uint8Array(16));
    expect(() => base64ToUint8(sixteen, 12)).toThrow(/exceeds limit/);
  });
});

describe('DOCX layout reconstruction & OpenXML builder (src/docx/docxBuilder.ts)', () => {
  it('escapes XML special characters and strips invalid control chars', () => {
    expect(escapeXml('A & B < C > "D" \'E\'\u0000\u0007')).toBe(
      'A &amp; B &lt; C &gt; &quot;D&quot; &apos;E&apos;'
    );
  });

  it('detects headings, merges wrapped body lines, joins hyphenated words and splits paragraphs', () => {
    const lines: OcrLine[] = [
      {
        text: 'Mietvertrag',
        confidence: 0.99,
        box: { x: 0.1, y: 0.08, w: 0.35, h: 0.04 },
        words: [{ text: 'Mietvertrag', box: { x: 0.1, y: 0.08, w: 0.35, h: 0.04 } }],
      },
      {
        text: 'Zwischen dem Vermieter und der Rechnungs-',
        confidence: 0.96,
        box: { x: 0.1, y: 0.16, w: 0.78, h: 0.02 },
        words: [],
      },
      {
        text: 'stelle wird folgender Vertrag geschlossen.',
        confidence: 0.96,
        box: { x: 0.1, y: 0.185, w: 0.65, h: 0.02 },
        words: [],
      },
      {
        text: 'Der Mietzins beträgt monatlich 850 €.',
        confidence: 0.97,
        box: { x: 0.1, y: 0.25, w: 0.62, h: 0.02 },
        words: [],
      },
    ];

    const blocks = reconstructPageBlocks({ pageNumber: 1, lines });
    expect(blocks).toEqual([
      { style: 'Heading1', text: 'Mietvertrag' },
      {
        style: 'Normal',
        text: 'Zwischen dem Vermieter und der Rechnungsstelle wird folgender Vertrag geschlossen.',
      },
      { style: 'Normal', text: 'Der Mietzins beträgt monatlich 850 €.' },
    ]);
  });

  it('builds a complete OpenXML .docx archive with styles, metadata and page breaks', () => {
    const docxBytes = buildDocx({
      title: 'Quartalsbericht & Analyse',
      pages: [
        {
          pageNumber: 1,
          text: 'Quartalsbericht 2026\n\nDies ist der erste Absatz auf Seite 1.\nEr geht über zwei Zeilen.',
        },
        {
          pageNumber: 2,
          text: 'Zweite Seite mit weiteren Details.',
        },
      ],
    });

    const entries = readZipEntries(docxBytes);
    expect([...entries.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'docProps/app.xml',
      'word/_rels/document.xml.rels',
      'word/styles.xml',
      'word/document.xml',
    ]);

    const coreXml = entries.get('docProps/core.xml')!;
    expect(coreXml).toContain('<dc:title>Quartalsbericht &amp; Analyse</dc:title>');

    const docXml = entries.get('word/document.xml')!;
    expect(docXml).toContain('<w:pStyle w:val="Heading1"/>');
    expect(docXml).toContain('Quartalsbericht 2026');
    expect(docXml).toContain('Dies ist der erste Absatz auf Seite 1. Er geht über zwei Zeilen.');
    expect(docXml).toContain('<w:br w:type="page"/>');
    expect(docXml).toContain('Zweite Seite mit weiteren Details.');

    const b64 = buildDocxBase64({ title: 'Test', pages: [{ text: 'Hallo Welt' }] });
    expect(b64.startsWith('UEsDB')).toBe(true); // Base64 of "PK\x03\x04"
  });
});

describe('Pure-TS PDF text extractor & PDF-to-Word round-trip (src/docx/pdfTextExtractor.ts)', () => {
  it('extracts text and layout lines from a digital PDF created with pdf-lib', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page1 = pdf.addPage([A4_PT.width, A4_PT.height]);
    page1.drawText('Projektauftrag 2026', { x: 50, y: 760, size: 22, font });
    page1.drawText('Die Lieferung erfolgt frei Haus.', { x: 50, y: 700, size: 12, font });

    const page2 = pdf.addPage([A4_PT.width, A4_PT.height]);
    page2.drawText('Anhang A: Preisliste', { x: 50, y: 760, size: 16, font });

    const bytes = await pdf.save();
    const extracted = await extractPdfTextFromBytes(bytes);

    expect(extracted).toHaveLength(2);
    expect(extracted[0].text).toContain('Projektauftrag 2026');
    expect(extracted[0].text).toContain('Die Lieferung erfolgt frei Haus.');
    expect(extracted[1].text).toContain('Anhang A: Preisliste');
  });

  it('extracts the invisible OCR text layer from a ScanFlow searchable PDF and converts it to .docx', async () => {
    const ocrLines: OcrLine[] = [
      {
        text: 'Rechnung Nr. 2026-42',
        confidence: 0.99,
        box: { x: 0.1, y: 0.1, w: 0.5, h: 0.035 },
        words: [
          { text: 'Rechnung', box: { x: 0.1, y: 0.1, w: 0.22, h: 0.035 } },
          { text: 'Nr.', box: { x: 0.34, y: 0.1, w: 0.07, h: 0.035 } },
          { text: '2026-42', box: { x: 0.43, y: 0.1, w: 0.17, h: 0.035 } },
        ],
      },
      {
        text: 'Betrag: 120 € inklusive MwSt.',
        confidence: 0.95,
        box: { x: 0.1, y: 0.22, w: 0.55, h: 0.02 },
        words: [
          { text: 'Betrag:', box: { x: 0.1, y: 0.22, w: 0.12, h: 0.02 } },
          { text: '120', box: { x: 0.24, y: 0.22, w: 0.06, h: 0.02 } },
          { text: '€', box: { x: 0.32, y: 0.22, w: 0.03, h: 0.02 } },
          { text: 'inklusive', box: { x: 0.37, y: 0.22, w: 0.15, h: 0.02 } },
          { text: 'MwSt.', box: { x: 0.54, y: 0.22, w: 0.11, h: 0.02 } },
        ],
      },
    ];

    const pdfDoc = await buildPdf(
      1,
      async () => ({
        jpeg: WHITE_JPEG,
        widthPt: A4_PT.width,
        heightPt: A4_PT.height,
        text: ocrLines,
      }),
      { title: 'Rechnung' }
    );
    const pdfBytes = await pdfDoc.save();

    const extractedPages = await extractPdfTextFromBytes(pdfBytes);
    expect(extractedPages).toHaveLength(1);
    expect(extractedPages[0].text).toContain('Rechnung Nr. 2026-42');
    expect(extractedPages[0].text).toContain('Betrag: 120 € inklusive MwSt.');

    const docxBytes = buildDocx({
      title: 'Rechnung',
      pages: extractedPages,
    });
    const docxXml = readZipEntries(docxBytes).get('word/document.xml')!;
    expect(docxXml).toContain('Rechnung Nr. 2026-42');
    expect(docxXml).toContain('Betrag: 120 € inklusive MwSt.');
  });

  it('parses ToUnicode CMaps with multi-unit UTF-16BE ligatures without RangeError (regression test for <00660069>)', () => {
    // Regression test: <0001> <0001> <00660069> threw RangeError: Invalid code point 6684777 in String.fromCodePoint
    const cmapText = `
/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Custom-ToUnicode def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0001> <0002> <00660069>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end
`;
    const decoder = parseToUnicodeCMap(cmapText);
    expect(decoder.cmap).not.toBeNull();
    expect(decoder.cmap?.get(1)).toBe('fi');
    expect(decoder.cmap?.get(2)).toBe('fj');
  });

  it('supports ToUnicode CMap array ranges <lo> <hi> [<d1> <d2>] and caps entries at <= 4096', () => {
    const cmapText = `
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0010> <0012> [ <0041> <0042> <0043> ]
endbfrange
`;
    const decoder = parseToUnicodeCMap(cmapText);
    expect(decoder.cmap?.get(0x10)).toBe('A');
    expect(decoder.cmap?.get(0x11)).toBe('B');
    expect(decoder.cmap?.get(0x12)).toBe('C');

    // Test CMap entry cap:
    let hugeCmap = '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
    hugeCmap += 'beginbfchar\n';
    for (let i = 0; i < 5000; i++) {
      const hex = i.toString(16).padStart(4, '0');
      hugeCmap += `<${hex}> <0041>\n`;
    }
    hugeCmap += 'endbfchar\n';

    const cappedDecoder = parseToUnicodeCMap(hugeCmap);
    expect(cappedDecoder.cmap?.size).toBe(MAX_CMAP_ENTRIES);
  });

  it('enforces decompressed byte cap on safeDecodePDFRawStream (SEC-4)', () => {
    const context = PDFContext.create();
    const dict = PDFDict.withContext(context);
    // 100 bytes stream
    const smallData = new Uint8Array(100).fill(0x41);
    const rawStream = PDFRawStream.of(dict, smallData);

    const decoded = safeDecodePDFRawStream(rawStream, 1024);
    expect(decoded.byteLength).toBe(100);

    // Should throw if stream exceeds maxBytes cap
    expect(() => {
      safeDecodePDFRawStream(rawStream, 50);
    }).toThrow(/exceeds limit of 50 bytes/);
  });
});

describe('DOCX table reconstruction for German invoices (Seed #13)', () => {
  const makeCell = (text: string, x: number, y: number, w: number, h = 0.02): OcrLine => ({
    text,
    confidence: 0.98,
    box: { x, y, w, h },
    words: [{ text, box: { x, y, w, h } }],
  });

  it('reconstructs consecutive multi-column aligned OCR rows into OpenXML <w:tbl> while keeping prose paragraphs', () => {
    const invoiceLines: OcrLine[] = [
      // Heading
      makeCell('Rechnung Nr. 2026-108', 0.08, 0.08, 0.45, 0.04),
      // Table header (4 columns)
      makeCell('Pos.', 0.08, 0.18, 0.05),
      makeCell('Beschreibung', 0.16, 0.18, 0.22),
      makeCell('Menge', 0.56, 0.18, 0.09),
      makeCell('Betrag', 0.78, 0.18, 0.10),
      // Row 1 (right-aligned amount at x+w = 0.88)
      makeCell('1', 0.08, 0.22, 0.02),
      makeCell('Beratung & Konzeption', 0.16, 0.22, 0.30),
      makeCell('8 Std.', 0.56, 0.22, 0.08),
      makeCell('1.200,00 €', 0.74, 0.22, 0.14),
      // Row 2
      makeCell('2', 0.08, 0.26, 0.02),
      makeCell('Hosting & Wartung', 0.16, 0.26, 0.26),
      makeCell('1 Stk.', 0.56, 0.26, 0.08),
      makeCell('240,00 €', 0.77, 0.26, 0.11),
      // Summary row (2 columns aligned to Beschreibung + Betrag)
      makeCell('Gesamtbetrag (netto)', 0.16, 0.30, 0.28),
      makeCell('1.440,00 €', 0.74, 0.30, 0.14),
      // Trailing prose paragraph
      makeCell('Bitte überweisen Sie den Betrag innerhalb von 14 Tagen.', 0.08, 0.40, 0.72),
    ];

    const elements = reconstructPageElements({ pageNumber: 1, lines: invoiceLines });
    expect(elements).toHaveLength(3);
    expect(elements[0]).toEqual({
      kind: 'paragraph',
      block: { style: 'Heading1', text: 'Rechnung Nr. 2026-108' },
    });
    expect(elements[1].kind).toBe('table');
    if (elements[1].kind === 'table') {
      expect(elements[1].table.rows).toEqual([
        ['Pos.', 'Beschreibung', 'Menge', 'Betrag'],
        ['1', 'Beratung & Konzeption', '8 Std.', '1.200,00 €'],
        ['2', 'Hosting & Wartung', '1 Stk.', '240,00 €'],
        ['', 'Gesamtbetrag (netto)', '', '1.440,00 €'],
      ]);
      const sumWidths = elements[1].table.columnWidthsTwips.reduce((a, b) => a + b, 0);
      expect(sumWidths).toBe(9026);
    }
    expect(elements[2]).toEqual({
      kind: 'paragraph',
      block: {
        style: 'Normal',
        text: 'Bitte überweisen Sie den Betrag innerhalb von 14 Tagen.',
      },
    });

    const docxBytes = buildDocx({
      title: 'Rechnung 2026-108',
      pages: [{ pageNumber: 1, lines: invoiceLines }],
    });
    const docXml = readZipEntries(docxBytes).get('word/document.xml')!;
    expect(docXml).toContain('<w:tbl>');
    expect(docXml).toContain('<w:tblGrid>');
    expect(docXml).toContain('<w:tblBorders>');
    expect(docXml).toContain('<w:tblCellMar>');
    expect(docXml).toContain('<w:tr>');
    expect(docXml).toContain('<w:tc>');
    expect(docXml).toContain('Beratung &amp; Konzeption');
    expect(docXml).toContain('1.440,00 €');
    expect(docXml).toContain('Bitte überweisen Sie den Betrag innerhalb von 14 Tagen.');
  });

  it('does not create a false-positive table for non-aligned or single-column rows', () => {
    const proseLines: OcrLine[] = [
      makeCell('Sehr geehrte Damen und Herren,', 0.1, 0.1, 0.45),
      makeCell('vielen Dank für Ihre Anfrage vom 12.11.2026.', 0.1, 0.13, 0.55),
      makeCell('Mit freundlichen Grüßen', 0.1, 0.2, 0.32),
    ];

    const elements = reconstructPageElements({ pageNumber: 1, lines: proseLines });
    expect(elements.every((e) => e.kind === 'paragraph')).toBe(true);

    const docXml = readZipEntries(
      buildDocx({ title: 'Brief', pages: [{ pageNumber: 1, lines: proseLines }] })
    ).get('word/document.xml')!;
    expect(docXml).not.toContain('<w:tbl>');
  });

  it('strips unpaired UTF-16 surrogates in paragraphs and table cells while preserving valid emoji pairs (SEC2-2)', () => {
    const loneHigh = '\uD83D';
    const loneLow = '\uDCC4';
    const validEmoji = '📄';
    expect(escapeXml(`A${loneHigh}B${loneLow}C ${validEmoji}`)).toBe(`ABC ${validEmoji}`);

    const lines: OcrLine[] = [
      makeCell(`Titel ${loneHigh} ${validEmoji}`, 0.08, 0.1, 0.5),
      makeCell('ColA', 0.08, 0.2, 0.15),
      makeCell('ColB', 0.45, 0.2, 0.15),
      makeCell(`Cell${loneLow}1`, 0.08, 0.25, 0.15),
      makeCell(`Cell${loneHigh}2 ${validEmoji}`, 0.45, 0.25, 0.2),
    ];
    const docxBytes = buildDocx({
      title: `Doc ${loneHigh}`,
      pages: [{ pageNumber: 1, lines }],
    });
    const docXml = readZipEntries(docxBytes).get('word/document.xml')!;
    expect(docXml).toContain('<w:tbl>');
    expect(docXml).toContain(validEmoji);
    expect(docXml).toContain('Cell1');
    expect(docXml).toContain(`Cell2 ${validEmoji}`);
    for (let i = 0; i < docXml.length; i++) {
      const code = docXml.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = docXml.charCodeAt(i + 1);
        expect(next).toBeGreaterThanOrEqual(0xdc00);
        expect(next).toBeLessThanOrEqual(0xdfff);
        i++;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        throw new Error(`Unpaired low surrogate at index ${i}`);
      }
    }
  });
});
