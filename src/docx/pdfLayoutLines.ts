import { readingOrder } from '../ocr/text';
import type { OcrBox, OcrLine, OcrWord } from '../ocr/types';
import type { PositionedSpan } from './pdfContentParser';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const r4 = (v: number) => Math.round(v * 10000) / 10000;

export function spansToOcrLines(spans: PositionedSpan[], pageWidthPt: number, pageHeightPt: number): OcrLine[] {
  if (spans.length === 0 || pageWidthPt <= 0 || pageHeightPt <= 0) return [];

  const words: OcrWord[] = [];
  for (const s of spans) {
    const x = clamp01(s.xPt / pageWidthPt);
    const y = clamp01(s.yTopPt / pageHeightPt);
    const w = clamp01(Math.min(1 - x, Math.max(0.005, s.wPt / pageWidthPt)));
    const h = clamp01(Math.min(1 - y, Math.max(0.005, s.hPt / pageHeightPt)));
    if (w <= 0 || h <= 0) continue;

    const parts = s.text.split(/\s+/).filter(Boolean);
    if (parts.length <= 1) {
      words.push({ text: s.text, box: { x: r4(x), y: r4(y), w: r4(w), h: r4(h) } });
    } else {
      const totalChars = parts.reduce((acc, p) => acc + p.length, 0) + (parts.length - 1);
      let offset = 0;
      for (const p of parts) {
        const pw = Math.max(0.004, (p.length / totalChars) * w);
        const px = Math.min(1 - pw, x + (offset / totalChars) * w);
        words.push({ text: p, box: { x: r4(px), y: r4(y), w: r4(pw), h: r4(h) } });
        offset += p.length + 1;
      }
    }
  }

  if (words.length === 0) return [];

  // Group words that lie on the same visual baseline and are horizontally adjacent into lines
  const sortedWords = [...words].sort((a, b) => {
    const cyA = a.box.y + a.box.h / 2;
    const cyB = b.box.y + b.box.h / 2;
    const tol = Math.min(a.box.h, b.box.h) * 0.55;
    if (Math.abs(cyA - cyB) <= tol) return a.box.x - b.box.x;
    return cyA - cyB;
  });

  const groupedWords: OcrWord[][] = [];
  for (const w of sortedWords) {
    const cy = w.box.y + w.box.h / 2;
    let placed = false;
    for (let i = groupedWords.length - 1; i >= 0; i--) {
      const group = groupedWords[i];
      const last = group[group.length - 1];
      const lastCy = last.box.y + last.box.h / 2;
      const tolY = Math.max(last.box.h, w.box.h) * 0.6;
      const gapX = w.box.x - (last.box.x + last.box.w);
      if (Math.abs(cy - lastCy) <= tolY && gapX >= -last.box.h * 0.8 && gapX <= Math.max(0.12, last.box.h * 4.5)) {
        group.push(w);
        placed = true;
        break;
      }
    }
    if (!placed) {
      groupedWords.push([w]);
    }
  }

  const lines: OcrLine[] = groupedWords.map((group) => {
    group.sort((a, b) => a.box.x - b.box.x);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const w of group) {
      if (w.box.x < minX) minX = w.box.x;
      if (w.box.y < minY) minY = w.box.y;
      if (w.box.x + w.box.w > maxX) maxX = w.box.x + w.box.w;
      if (w.box.y + w.box.h > maxY) maxY = w.box.y + w.box.h;
    }
    const box: OcrBox = {
      x: r4(clamp01(minX)),
      y: r4(clamp01(minY)),
      w: r4(clamp01(maxX - minX)),
      h: r4(clamp01(maxY - minY)),
    };
    return {
      text: group.map((w) => w.text).join(' '),
      confidence: 1,
      box,
      words: group,
    };
  });

  return readingOrder(lines);
}
