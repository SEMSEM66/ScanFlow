import {
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setCharacterSqueeze,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  TextRenderingMode,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
} from 'pdf-lib';
import type { OcrBox, OcrLine } from './types';

/**
 * Invisible OCR text layer ("searchable PDF"): every recognized word is drawn
 * with text render mode 3 (neither filled nor stroked) exactly over its box
 * in the page image – font size from the box height, horizontal scaling (Tz)
 * from the box width. PDF viewers can then search, select and copy the text.
 */

/** Close ASCII fallbacks for letters outside WinAnsi (pdf-lib standard fonts). */
export const FALLBACK: Record<string, string> = {
  // Latin extensions
  ł: 'l', Ł: 'L', ś: 's', Ś: 'S', ź: 'z', Ź: 'Z', ż: 'z', Ż: 'Z', ć: 'c', Ć: 'C', ń: 'n', Ń: 'N',
  ę: 'e', Ę: 'E', ą: 'a', Ą: 'A', č: 'c', Č: 'C', ř: 'r', Ř: 'R', ě: 'e', Ě: 'E', ů: 'u', Ů: 'U',
  ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ş: 's', Ş: 'S', ș: 's', Ș: 'S', ț: 't', Ț: 'T', ő: 'o', Ő: 'O',
  ű: 'u', Ű: 'U', ď: 'd', Ď: 'D', ť: 't', Ť: 'T', ň: 'n', Ň: 'N', ĺ: 'l', Ĺ: 'L', ľ: 'l', Ľ: 'L',

  // Capital sharp S
  'ẞ': 'SS',

  // Typographic ligatures
  'ﬀ': 'ff',
  'ﬁ': 'fi',
  'ﬂ': 'fl',
  'ﬃ': 'ffi',
  'ﬄ': 'ffl',
  'ﬅ': 'st',
  'ﬆ': 'st',

  // Unicode spaces
  '\u00a0': ' ',
  '\u2000': ' ', '\u2001': ' ', '\u2002': ' ', '\u2003': ' ', '\u2004': ' ',
  '\u2005': ' ', '\u2006': ' ', '\u2007': ' ', '\u2008': ' ', '\u2009': ' ',
  '\u200a': ' ', '\u200b': '', '\u202f': ' ', '\u205f': ' ', '\u3000': ' ',

  // Unicode dashes & hyphens
  '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '–', '\u2014': '—',
  '\u2015': '—', '\u2212': '-',

  // Quotes
  '\u2018': '‘', '\u2019': '’', '\u201a': '‚', '\u201b': '‘',
  '\u201c': '“', '\u201d': '”', '\u201e': '„', '\u201f': '“',

  // Arrows
  '→': '->', '←': '<-', '↔': '<->', '⇒': '=>', '⇐': '<=', '⇔': '<=>',
  '➔': '->', '➜': '->', '➤': '->',

  // Checkmarks & crosses
  '✓': 'v', '✔': 'v', '✗': 'x', '✘': 'x',

  // Currencies outside direct WinAnsi
  '₹': 'INR', '₽': 'RUB', '₺': 'TL', '₩': 'KRW', '฿': 'THB', '₿': 'BTC',
  '₫': 'VND', '₴': 'UAH', '₦': 'NGN',
};

/** WinAnsi code points in 0x80..0x9F range. */
export const WIN_ANSI_80_9F_CODEPOINTS = new Set<number>([
  0x20ac, // € (0x80)
  0x201a, // ‚ (0x82)
  0x0192, // ƒ (0x83)
  0x201e, // „ (0x84)
  0x2026, // … (0x85)
  0x2020, // † (0x86)
  0x2021, // ‡ (0x87)
  0x02c6, // ˆ (0x88)
  0x2030, // ‰ (0x89)
  0x0160, // Š (0x8a)
  0x2039, // ‹ (0x8b)
  0x0152, // Œ (0x8c)
  0x017d, // Ž (0x8e)
  0x2018, // ‘ (0x91)
  0x2019, // ’ (0x92)
  0x201c, // “ (0x93)
  0x201d, // ” (0x94)
  0x2022, // • (0x95)
  0x2013, // – (0x96)
  0x2014, // — (0x97)
  0x02dc, // ˜ (0x98)
  0x2122, // ™ (0x99)
  0x0161, // š (0x9a)
  0x203a, // › (0x9b)
  0x0153, // œ (0x9c)
  0x017e, // ž (0x9e)
  0x0178, // Ÿ (0x9f)
]);

export function isWinAnsi(cp: number): boolean {
  return (
    (cp >= 0x20 && cp <= 0x7e) ||
    (cp >= 0xa0 && cp <= 0xff) ||
    WIN_ANSI_80_9F_CODEPOINTS.has(cp)
  );
}

/**
 * Shared WinAnsi sanitizer for watermarks and standard PDF fonts:
 * Preserves all WinAnsi characters (including €, –, „“, etc.), normalizes NFC,
 * maps 'ẞ' -> 'SS', expands ligatures and applies close base-letter fallbacks.
 */
export function sanitizeWinAnsi(text: string): string {
  const normalized = text.normalize('NFC');
  let out = '';
  for (const c of normalized) {
    if (c === 'ẞ') {
      out += 'SS';
      continue;
    }
    const cp = c.codePointAt(0) as number;
    if (isWinAnsi(cp)) {
      out += c;
      continue;
    }
    const f = FALLBACK[c];
    if (f !== undefined) {
      let fOk = true;
      for (const fc of f) {
        if (!isWinAnsi(fc.codePointAt(0) as number)) {
          fOk = false;
          break;
        }
      }
      if (fOk) {
        out += f;
        continue;
      }
    }
    const base = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (base.length > 0) {
      let baseOk = true;
      for (const bc of base) {
        if (!isWinAnsi(bc.codePointAt(0) as number)) {
          baseOk = false;
          break;
        }
      }
      if (baseOk) {
        out += base;
      }
    }
  }
  return out;
}

const charsets = new WeakMap<PDFFont, Set<number>>();
function charsetOf(font: PDFFont): Set<number> {
  let set = charsets.get(font);
  if (!set) {
    set = new Set(font.getCharacterSet());
    charsets.set(font, set);
  }
  return set;
}

/** Text restricted to characters the font can encode (fallback letter or '?'). */
export function encodableText(text: string, font: PDFFont): string {
  const set = charsetOf(font);
  const normalized = text.normalize('NFC');
  let out = '';
  for (const c of normalized) {
    if (c === 'ẞ') {
      out += 'SS';
      continue;
    }
    const cp = c.codePointAt(0) as number;
    if (set.has(cp)) out += c;
    else {
      const f = FALLBACK[c];
      if (f !== undefined && Array.from(f).every((x) => set.has(x.codePointAt(0) as number))) {
        out += f;
        continue;
      }
      const base = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (base.length > 0 && Array.from(base).every((x) => set.has(x.codePointAt(0) as number))) {
        out += base;
      } else {
        out += '?';
      }
    }
  }
  return out;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function clampBox(b: OcrBox): OcrBox {
  const x = clamp(b.x, 0, 1);
  const y = clamp(b.y, 0, 1);
  return { x, y, w: clamp(b.w, 0, 1 - x), h: clamp(b.h, 0, 1 - y) };
}

/** Advance width at size 1, without kerning (Tj does not kern). */
function widthAt1(font: PDFFont, text: string, cache: Map<string, number>): number {
  let w = 0;
  for (const c of text) {
    let cw = cache.get(c);
    if (cw === undefined) {
      cw = font.widthOfTextAtSize(c, 1);
      cache.set(c, cw);
    }
    w += cw;
  }
  return w;
}

/**
 * Draws the invisible text of `lines` (normalized, origin top-left) onto a
 * page of widthPt × heightPt. Returns the number of words drawn.
 */
export function drawTextLayer(page: PDFPage, font: PDFFont, lines: OcrLine[], widthPt: number, heightPt: number): number {
  if (lines.length === 0) return 0;
  const fullHeight = font.heightAtSize(1, { descender: true }); // ascent + descent (Helvetica 0.925)
  const descent = fullHeight - font.heightAtSize(1, { descender: false }); // Helvetica 0.207
  const widths = new Map<string, number>();
  const ops: PDFOperator[] = [];
  let words = 0;
  for (const line of lines) {
    line.words.forEach((word, i) => {
      const text = encodableText(word.text, font);
      if (!text.trim()) return;
      const box = clampBox(word.box);
      const wPt = box.w * widthPt;
      const hPt = box.h * heightPt;
      if (wPt < 0.5 || hPt < 0.5) return;
      const size = hPt / fullHeight;
      const natural = widthAt1(font, text, widths) * size;
      if (natural <= 0) return;
      const scale = clamp((100 * wPt) / natural, 5, 1000);
      const x = box.x * widthPt;
      const baseline = heightPt - (box.y + box.h) * heightPt + descent * size;
      // a trailing space keeps words apart when the text is copied (it lies in the gap to the next word)
      const shown = i < line.words.length - 1 ? `${text} ` : text;
      ops.push(
        setFontAndSize(fontKeyOf(page, font), round2(size)),
        setCharacterSqueeze(round2(scale)),
        setTextMatrix(1, 0, 0, 1, round2(x), round2(baseline)),
        showText(font.encodeText(shown))
      );
      words++;
    });
  }
  if (words === 0) return 0;
  page.pushOperators(pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible), ...ops, endText(), popGraphicsState());
  return words;
}

const fontKeys = new WeakMap<PDFPage, { font: PDFFont; key: ReturnType<PDFPage['node']['newFontDictionary']> }>();
/** One font resource entry per page. */
function fontKeyOf(page: PDFPage, font: PDFFont) {
  const hit = fontKeys.get(page);
  if (hit && hit.font === font) return hit.key;
  const key = page.node.newFontDictionary(font.name, font.ref);
  fontKeys.set(page, { font, key });
  return key;
}
