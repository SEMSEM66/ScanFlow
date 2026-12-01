import {
  PDFDict,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
  type PDFPage,
} from 'pdf-lib';

/**
 * WinAnsiEncoding mapping for bytes 0x80..0x9F (standard PDF Latin encoding).
 * Bytes 0x20..0x7E and 0xA0..0xFF match Unicode code points directly.
 */
const WIN_ANSI_80_9F: Record<number, number> = {
  0x80: 0x20ac, // €
  0x82: 0x201a, // ‚
  0x83: 0x0192, // ƒ
  0x84: 0x201e, // „
  0x85: 0x2026, // …
  0x86: 0x2020, // †
  0x87: 0x2021, // ‡
  0x88: 0x02c6, // ˆ
  0x89: 0x2030, // ‰
  0x8a: 0x0160, // Š
  0x8b: 0x2039, // ‹
  0x8c: 0x0152, // Œ
  0x8e: 0x017d, // Ž
  0x91: 0x2018, // ‘
  0x92: 0x2019, // ’
  0x93: 0x201c, // “
  0x94: 0x201d, // ”
  0x95: 0x2022, // •
  0x96: 0x2013, // –
  0x97: 0x2014, // —
  0x98: 0x02dc, // ˜
  0x99: 0x2122, // ™
  0x9a: 0x0161, // š
  0x9b: 0x203a, // ›
  0x9c: 0x0153, // œ
  0x9e: 0x017e, // ž
  0x9f: 0x0178, // Ÿ
};

export function decodeWinAnsiByte(b: number): string {
  const byte = b & 0xff;
  const mapped = WIN_ANSI_80_9F[byte];
  if (mapped !== undefined) return String.fromCodePoint(mapped);
  return String.fromCodePoint(byte);
}

export type FontCMap = Map<number, string>;

export const MAX_CMAP_ENTRIES = 4096;
export const MAX_DECOMPRESSED_STREAM_BYTES = 16 * 1024 * 1024; // 16 MB decompressed cap (SEC-4)

/**
 * Decompresses a PDFRawStream enforcing a maximum decompressed byte limit
 * against zip/flate bombs (SEC-4).
 */
export function safeDecodePDFRawStream(
  stream: PDFRawStream,
  maxBytes: number = MAX_DECOMPRESSED_STREAM_BYTES
): Uint8Array {
  const decoded = decodePDFRawStream(stream).decode();
  if (decoded.byteLength > maxBytes) {
    throw new Error(`Decompressed stream size (${decoded.byteLength} bytes) exceeds limit of ${maxBytes} bytes`);
  }
  return decoded;
}

export interface FontDecoder {
  cmap: FontCMap | null;
  twoByte: boolean;
}

export function parseToUnicodeCMap(cmapText: string): FontDecoder {
  const cmap: FontCMap = new Map();
  let twoByte = false;

  const csRangeMatch = cmapText.match(/begincodespacerange[\s\S]*?<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/);
  if (csRangeMatch && csRangeMatch[1].length >= 4) {
    twoByte = true;
  }

  const decodeHexUtf16 = (hex: string): string => {
    const clean = hex.replace(/\s+/g, '');
    if (clean.length <= 2) {
      const cp = parseInt(clean, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    }
    const padded = clean.length % 2 === 1 ? `0${clean}` : clean;
    let out = '';
    for (let i = 0; i + 3 < padded.length; i += 4) {
      const unit = parseInt(padded.slice(i, i + 4), 16);
      if (Number.isFinite(unit)) out += String.fromCharCode(unit);
    }
    return out;
  };

  // Parse beginbfchar ... endbfchar
  const bfCharBlocks = cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const block of bfCharBlocks) {
    const pairs = block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g);
    for (const pair of pairs) {
      if (cmap.size >= MAX_CMAP_ENTRIES) break;
      if (pair[1].length >= 4) twoByte = true;
      const code = parseInt(pair[1], 16);
      const str = decodeHexUtf16(pair[2]);
      if (Number.isFinite(code) && str) cmap.set(code, str);
    }
  }

  // Parse beginbfrange ... endbfrange
  // Supports both:
  // 1. <srcLo> <srcHi> [ <dst1> <dst2> ... ] (array form)
  // 2. <srcLo> <srcHi> <dstStart> (consecutive form, supporting multi-unit hex without RangeError)
  const bfRangeBlocks = cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const block of bfRangeBlocks) {
    const ranges = block[1].matchAll(
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:\[([\s\S]*?)\]|<([0-9A-Fa-f]+)>)/g
    );
    for (const r of ranges) {
      if (cmap.size >= MAX_CMAP_ENTRIES) break;
      const startHex = r[1];
      const endHex = r[2];
      const arrayContent = r[3];
      const directHex = r[4];

      if (startHex.length >= 4) twoByte = true;
      const start = parseInt(startHex, 16);
      const end = parseInt(endHex, 16);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
      const count = Math.min(256, end - start + 1);

      if (arrayContent !== undefined) {
        // Array of destination strings: <d1> <d2> ...
        const dstMatches = arrayContent.matchAll(/<([0-9A-Fa-f]+)>/g);
        let i = 0;
        for (const dm of dstMatches) {
          if (i >= count || cmap.size >= MAX_CMAP_ENTRIES) break;
          const str = decodeHexUtf16(dm[1]);
          cmap.set(start + i, str);
          i++;
        }
      } else if (directHex !== undefined) {
        // Direct start code or multi-unit hex
        if (directHex.length <= 4) {
          const dstStart = parseInt(directHex, 16);
          if (Number.isFinite(dstStart)) {
            for (let i = 0; i < count; i++) {
              if (cmap.size >= MAX_CMAP_ENTRIES) break;
              cmap.set(start + i, String.fromCodePoint(dstStart + i));
            }
          }
        } else {
          // Multi-unit UTF-16BE hex ligature or string, e.g. <00660069> ('fi')
          const units: number[] = [];
          for (let j = 0; j + 3 < directHex.length; j += 4) {
            units.push(parseInt(directHex.slice(j, j + 4), 16));
          }
          for (let i = 0; i < count; i++) {
            if (cmap.size >= MAX_CMAP_ENTRIES) break;
            const currUnits = [...units];
            if (currUnits.length > 0) {
              currUnits[currUnits.length - 1] = (currUnits[currUnits.length - 1] + i) & 0xffff;
            }
            cmap.set(start + i, String.fromCharCode(...currUnits));
          }
        }
      }
    }
  }

  return { cmap: cmap.size > 0 ? cmap : null, twoByte };
}

export function extractPageFontDecoders(page: PDFPage): Map<string, FontDecoder> {
  const result = new Map<string, FontDecoder>();
  try {
    const resources = page.node.Resources();
    const fontDict = resources?.lookup(PDFName.of('Font'));
    if (!(fontDict instanceof PDFDict)) return result;

    for (const [keyObj, valRef] of fontDict.entries()) {
      const fontName = keyObj.asString(); // e.g. "/F1"
      const cleanName = fontName.startsWith('/') ? fontName.slice(1) : fontName;
      const fontObj = page.doc.context.lookup(valRef);
      if (!(fontObj instanceof PDFDict)) continue;

      const toUnicodeRef = fontObj.get(PDFName.of('ToUnicode'));
      const toUnicodeStream = toUnicodeRef ? page.doc.context.lookup(toUnicodeRef) : undefined;
      if (toUnicodeStream instanceof PDFRawStream) {
        try {
          const decoded = safeDecodePDFRawStream(toUnicodeStream);
          let text = '';
          for (let i = 0; i < decoded.length; i++) {
            text += String.fromCharCode(decoded[i]);
          }
          result.set(cleanName, parseToUnicodeCMap(text));
        } catch {
          // ignore malformed ToUnicode stream
        }
      }
    }
  } catch {
    // ignore font dictionary lookup errors
  }
  return result;
}

export function decodePdfBytes(bytes: number[], decoder?: FontDecoder): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }

  if (decoder?.cmap) {
    const { cmap, twoByte } = decoder;
    if (twoByte && bytes.length % 2 === 0) {
      let out = '';
      for (let i = 0; i < bytes.length; i += 2) {
        const code = (bytes[i] << 8) | bytes[i + 1];
        out += cmap.get(code) ?? decodeWinAnsiByte(bytes[i + 1]);
      }
      return out;
    }
    let out = '';
    for (const b of bytes) {
      out += cmap.get(b) ?? decodeWinAnsiByte(b);
    }
    return out;
  }

  let out = '';
  for (const b of bytes) {
    out += decodeWinAnsiByte(b);
  }
  return out;
}
