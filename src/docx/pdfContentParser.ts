import { PDFArray, PDFRawStream, type PDFPage } from 'pdf-lib';
import { cleanText } from '../ocr/vision';
import { decodePdfBytes, safeDecodePDFRawStream, type FontDecoder } from './pdfCmap';

export interface PdfToken {
  type: 'num' | 'name' | 'lit' | 'hex' | 'array' | 'op';
  value: string;
  items?: PdfToken[];
}

export interface PositionedSpan {
  text: string;
  xPt: number;
  yTopPt: number;
  wPt: number;
  hPt: number;
}

export function parseLiteralBytes(raw: string): number[] {
  const bytes: number[] = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch !== '\\') {
      bytes.push(raw.charCodeAt(i) & 0xff);
      i++;
      continue;
    }
    i++;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc >= '0' && esc <= '7') {
      let oct = esc;
      i++;
      if (i < raw.length && raw[i] >= '0' && raw[i] <= '7') {
        oct += raw[i++];
        if (i < raw.length && raw[i] >= '0' && raw[i] <= '7') {
          oct += raw[i++];
        }
      }
      bytes.push(parseInt(oct, 8) & 0xff);
    } else if (esc === 'n') {
      bytes.push(10);
      i++;
    } else if (esc === 'r') {
      bytes.push(13);
      i++;
    } else if (esc === 't') {
      bytes.push(9);
      i++;
    } else if (esc === 'b') {
      bytes.push(8);
      i++;
    } else if (esc === 'f') {
      bytes.push(12);
      i++;
    } else if (esc === '\r' || esc === '\n') {
      if (esc === '\r' && raw[i + 1] === '\n') i++;
      i++;
    } else {
      bytes.push(raw.charCodeAt(i) & 0xff);
      i++;
    }
  }
  return bytes;
}

export function parseHexBytes(hexContent: string): number[] {
  const clean = hexContent.replace(/\s+/g, '');
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    const val = parseInt(padded.slice(i, i + 2), 16);
    if (Number.isFinite(val)) bytes.push(val);
  }
  return bytes;
}

export function tokenizeTextBlock(block: string): PdfToken[] {
  const tokens: PdfToken[] = [];
  let i = 0;
  const len = block.length;

  const readLiteral = (): string => {
    i++; // skip '('
    let depth = 1;
    let out = '';
    while (i < len && depth > 0) {
      const ch = block[i];
      if (ch === '\\') {
        out += ch;
        i++;
        if (i < len) {
          out += block[i];
          i++;
        }
        continue;
      }
      if (ch === '(') {
        depth++;
        out += ch;
      } else if (ch === ')') {
        depth--;
        if (depth > 0) out += ch;
      } else {
        out += ch;
      }
      i++;
    }
    return out;
  };

  const readHex = (): string => {
    i++; // skip '<'
    let out = '';
    while (i < len && block[i] !== '>') {
      out += block[i++];
    }
    if (i < len && block[i] === '>') i++;
    return out;
  };

  while (i < len) {
    const ch = block[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '%') {
      while (i < len && block[i] !== '\n' && block[i] !== '\r') i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lit', value: readLiteral() });
      continue;
    }
    if (ch === '<' && block[i + 1] !== '<') {
      tokens.push({ type: 'hex', value: readHex() });
      continue;
    }
    if (ch === '<' && block[i + 1] === '<') {
      i += 2;
      continue;
    }
    if (ch === '>' && block[i + 1] === '>') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      i++;
      const items: PdfToken[] = [];
      while (i < len && block[i] !== ']') {
        const c = block[i];
        if (/\s/.test(c)) {
          i++;
          continue;
        }
        if (c === '(') {
          items.push({ type: 'lit', value: readLiteral() });
        } else if (c === '<' && block[i + 1] !== '<') {
          items.push({ type: 'hex', value: readHex() });
        } else {
          let word = '';
          while (i < len && !/[\s()<>[\]/]/.test(block[i])) {
            word += block[i++];
          }
          if (!word) {
            i++;
            continue;
          }
          if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
            items.push({ type: 'num', value: word });
          } else {
            items.push({ type: 'op', value: word });
          }
        }
      }
      if (i < len && block[i] === ']') i++;
      tokens.push({ type: 'array', value: '', items });
      continue;
    }
    if (ch === '/') {
      i++;
      let name = '';
      while (i < len && !/[\s()<>[\]/%]/.test(block[i])) {
        name += block[i++];
      }
      tokens.push({ type: 'name', value: name });
      continue;
    }

    let word = '';
    while (i < len && !/[\s()<>[\]/%]/.test(block[i])) {
      word += block[i++];
    }
    if (!word) {
      i++;
      continue;
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      tokens.push({ type: 'num', value: word });
    } else {
      tokens.push({ type: 'op', value: word });
    }
  }

  return tokens;
}

export function extractPageSpans(
  content: string,
  fontDecoders: Map<string, FontDecoder>,
  pageWidthPt: number,
  pageHeightPt: number
): PositionedSpan[] {
  const spans: PositionedSpan[] = [];
  const btBlocks = content.matchAll(/\bBT\b([\s\S]*?)\bET\b/g);

  for (const match of btBlocks) {
    const tokens = tokenizeTextBlock(match[1]);
    const stack: PdfToken[] = [];

    let fontName = '';
    let fontSize = 12;
    let horizScale = 100;
    let leading = 0;

    // Text matrix [a, b, c, d, e, f] and line matrix [la, lb, lc, ld, le, lf]
    let tm = [1, 0, 0, 1, 0, 0];
    let tlm = [1, 0, 0, 1, 0, 0];

    const decodeToken = (tok: PdfToken): string => {
      const dec = fontDecoders.get(fontName);
      if (tok.type === 'lit') return decodePdfBytes(parseLiteralBytes(tok.value), dec);
      if (tok.type === 'hex') return decodePdfBytes(parseHexBytes(tok.value), dec);
      return '';
    };

    const emitText = (rawText: string) => {
      const scaleX = Math.hypot(tm[0], tm[1]) || 1;
      const scaleY = Math.hypot(tm[2], tm[3]) || 1;
      const effFontPt = Math.max(2, fontSize * scaleY);
      const charWidthPt = effFontPt * 0.52 * (horizScale / 100) * (scaleX / scaleY);
      const advancePt = Math.max(1, rawText.length * charWidthPt);

      const trimmed = cleanText(rawText);
      if (trimmed) {
        const xPt = tm[4];
        const baselinePt = tm[5];
        const hPt = effFontPt * 0.925;
        const descentPt = effFontPt * 0.207;
        const yBottomPt = baselinePt - descentPt;
        const yTopPt = pageHeightPt - (yBottomPt + hPt);
        const wPt = Math.max(1, trimmed.length * charWidthPt);

        spans.push({
          text: trimmed,
          xPt,
          yTopPt,
          wPt,
          hPt,
        });
      }

      tm[4] += advancePt;
    };

    for (const tok of tokens) {
      if (tok.type !== 'op') {
        stack.push(tok);
        continue;
      }

      const op = tok.value;
      if (op === 'Tf' && stack.length >= 2) {
        const sizeTok = stack.pop()!;
        const nameTok = stack.pop()!;
        const parsedSize = parseFloat(sizeTok.value);
        if (Number.isFinite(parsedSize) && parsedSize > 0) fontSize = parsedSize;
        if (nameTok.type === 'name') fontName = nameTok.value;
      } else if (op === 'Tz' && stack.length >= 1) {
        const scaleTok = stack.pop()!;
        const parsed = parseFloat(scaleTok.value);
        if (Number.isFinite(parsed) && parsed > 0) horizScale = parsed;
      } else if (op === 'TL' && stack.length >= 1) {
        const leadTok = stack.pop()!;
        const parsed = parseFloat(leadTok.value);
        if (Number.isFinite(parsed)) leading = parsed;
      } else if (op === 'Tm' && stack.length >= 6) {
        const vals = stack.splice(stack.length - 6, 6).map((t) => parseFloat(t.value));
        if (vals.every(Number.isFinite)) {
          tm = [...vals];
          tlm = [...vals];
        }
      } else if ((op === 'Td' || op === 'TD') && stack.length >= 2) {
        const ty = parseFloat(stack.pop()!.value);
        const tx = parseFloat(stack.pop()!.value);
        if (Number.isFinite(tx) && Number.isFinite(ty)) {
          if (op === 'TD') leading = -ty;
          const newE = tx * tlm[0] + ty * tlm[2] + tlm[4];
          const newF = tx * tlm[1] + ty * tlm[3] + tlm[5];
          tlm[4] = newE;
          tlm[5] = newF;
          tm = [...tlm];
        }
      } else if (op === 'T*') {
        const ty = -leading;
        const newE = ty * tlm[2] + tlm[4];
        const newF = ty * tlm[3] + tlm[5];
        tlm[4] = newE;
        tlm[5] = newF;
        tm = [...tlm];
      } else if (op === 'Tj' && stack.length >= 1) {
        const strTok = stack.pop()!;
        emitText(decodeToken(strTok));
      } else if (op === "'" && stack.length >= 1) {
        const strTok = stack.pop()!;
        const ty = -leading;
        tlm[4] += ty * tlm[2];
        tlm[5] += ty * tlm[3];
        tm = [...tlm];
        emitText(decodeToken(strTok));
      } else if (op === '"' && stack.length >= 3) {
        const strTok = stack.pop()!;
        stack.pop(); // ac
        stack.pop(); // aw
        const ty = -leading;
        tlm[4] += ty * tlm[2];
        tlm[5] += ty * tlm[3];
        tm = [...tlm];
        emitText(decodeToken(strTok));
      } else if (op === 'TJ' && stack.length >= 1) {
        const arrTok = stack.pop()!;
        if (arrTok.type === 'array' && arrTok.items) {
          let buf = '';
          for (const item of arrTok.items) {
            if (item.type === 'lit' || item.type === 'hex') {
              buf += decodeToken(item);
            } else if (item.type === 'num') {
              const adj = parseFloat(item.value);
              if (Number.isFinite(adj) && adj < -180) {
                if (buf && !buf.endsWith(' ')) buf += ' ';
              }
            }
          }
          if (buf) emitText(buf);
        }
      }
      stack.length = 0;
    }
  }

  return spans.filter(
    (s) =>
      s.text.length > 0 &&
      Number.isFinite(s.xPt) &&
      Number.isFinite(s.yTopPt) &&
      s.xPt < pageWidthPt * 1.1 &&
      s.yTopPt < pageHeightPt * 1.1
  );
}

export function readPageContentString(page: PDFPage): string {
  const contents = page.node.Contents();
  if (!contents) return '';
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((ref) => page.doc.context.lookup(ref))
      : [page.doc.context.lookup(contents) ?? contents];

  const parts: string[] = [];
  for (const s of streams) {
    if (s instanceof PDFRawStream) {
      try {
        const bytes = safeDecodePDFRawStream(s);
        let str = '';
        const chunk = 8192;
        for (let i = 0; i < bytes.length; i += chunk) {
          const sub = bytes.subarray(i, Math.min(bytes.length, i + chunk));
          str += String.fromCharCode(...sub);
        }
        parts.push(str);
      } catch {
        // skip undecodable stream
      }
    }
  }
  return parts.join('\n');
}
