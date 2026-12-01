import type { PageAnnotation } from '../imaging/annotations';
import type { OcrBox, OcrLine, OcrWord } from './types';

interface Point {
  x: number;
  y: number;
}

const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/**
 * Returns true if the line's word boxes match the heuristic fallback
 * `proportionalBoxes()`, which spreads word boxes across the line purely
 * by character count. In that case, variable-width font characters can
 * slightly exceed the estimated word bounds, warranting a wider horizontal pad.
 */
export function looksProportionallySpaced(line: OcrLine): boolean {
  if (line.words.length <= 1) return false;
  const sameYAndH = line.words.every(
    (w) => Math.abs(w.box.y - line.box.y) < 1e-3 && Math.abs(w.box.h - line.box.h) < 1e-3
  );
  if (!sameYAndH) return false;

  const lengths = line.words.map((w) => Math.max(1, Array.from(w.text).length));
  const total = lengths.reduce((a, b) => a + b, 0) + Math.max(0, line.words.length - 1);
  if (total <= 0) return false;

  return line.words.every((w, i) => {
    const expectedW = (lengths[i] / total) * line.box.w;
    return Math.abs(w.box.w - expectedW) < 0.008;
  });
}

/**
 * Separating Axis Theorem (SAT) intersection test between two convex polygons.
 * Handles both axis-aligned and arbitrary rotated quadrilaterals.
 */
function satOverlap(polyA: readonly Point[], polyB: readonly Point[]): boolean {
  // Test separating axes from both polygons' edge normals
  const edges: Point[] = [];
  for (let i = 0; i < polyA.length; i++) {
    const p1 = polyA[i];
    const p2 = polyA[(i + 1) % polyA.length];
    edges.push({ x: -(p2.y - p1.y), y: p2.x - p1.x });
  }
  for (let i = 0; i < polyB.length; i++) {
    const p1 = polyB[i];
    const p2 = polyB[(i + 1) % polyB.length];
    edges.push({ x: -(p2.y - p1.y), y: p2.x - p1.x });
  }

  for (const axis of edges) {
    const len = Math.hypot(axis.x, axis.y);
    if (len < 1e-7) continue;
    const nx = axis.x / len;
    const ny = axis.y / len;

    let minA = Infinity;
    let maxA = -Infinity;
    for (const p of polyA) {
      const dot = p.x * nx + p.y * ny;
      if (dot < minA) minA = dot;
      if (dot > maxA) maxA = dot;
    }

    let minB = Infinity;
    let maxB = -Infinity;
    for (const p of polyB) {
      const dot = p.x * nx + p.y * ny;
      if (dot < minB) minB = dot;
      if (dot > maxB) maxB = dot;
    }

    // If there is an axis with a gap, the polygons are separated
    if (maxA < minB || maxB < minA) {
      return false;
    }
  }

  return true;
}

/**
 * Computes the 4 corners of an oriented redaction rectangle.
 * Rotation is in degrees around the center of the annotation box.
 */
function getRedactionVertices(ann: PageAnnotation): Point[] {
  const x0 = ann.x;
  const x1 = ann.x + ann.width;
  const y0 = ann.y;
  const y1 = ann.y + ann.height;

  if (ann.rotation === 0) {
    return [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ];
  }

  const cx = ann.x + ann.width / 2;
  const cy = ann.y + ann.height / 2;
  const rad = (ann.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const raw = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];

  return raw.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    return {
      x: cx + dx * cos - dy * sin,
      y: cy + dx * sin + dy * cos,
    };
  });
}

/**
 * Returns true if an OCR word intersects with any redaction annotation.
 */
export function isWordRedacted(
  word: OcrWord,
  redactions: readonly PageAnnotation[],
  padX: number,
  padY: number
): boolean {
  const wordPoly: Point[] = [
    { x: word.box.x - padX, y: word.box.y - padY },
    { x: word.box.x + word.box.w + padX, y: word.box.y - padY },
    { x: word.box.x + word.box.w + padX, y: word.box.y + word.box.h + padY },
    { x: word.box.x - padX, y: word.box.y + word.box.h + padY },
  ];

  for (const red of redactions) {
    const redPoly = getRedactionVertices(red);
    if (satOverlap(wordPoly, redPoly)) {
      return true;
    }
  }

  return false;
}

/**
 * Pure irreversible OCR text redaction.
 *
 * Strips every OCR word whose bounding box intersects with any `'redaction'` annotation,
 * using Separating Axis Theorem (SAT) on oriented bounding boxes with safety padding.
 * Recomputes `line.text` and `line.box` strictly from surviving words, and drops empty lines.
 */
export function redactOcrLines(
  lines: readonly OcrLine[],
  annotations: readonly PageAnnotation[] | undefined,
  pad = 0.004
): OcrLine[] {
  if (!annotations || annotations.length === 0) {
    return lines.map((l) => ({ ...l, words: [...l.words] }));
  }

  const redactions = annotations.filter((a) => a.type === 'redaction');
  if (redactions.length === 0) {
    return lines.map((l) => ({ ...l, words: [...l.words] }));
  }

  const result: OcrLine[] = [];

  for (const line of lines) {
    const isProportional = looksProportionallySpaced(line);
    const padX = isProportional ? Math.max(pad, 0.012) : pad;
    const padY = pad;

    const survivingWords = line.words.filter(
      (w) => !isWordRedacted(w, redactions, padX, padY)
    );

    if (survivingWords.length === 0) {
      continue; // drop line entirely
    }

    // Recompute line.box strictly from surviving words
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const w of survivingWords) {
      if (w.box.x < minX) minX = w.box.x;
      if (w.box.y < minY) minY = w.box.y;
      const right = w.box.x + w.box.w;
      const bottom = w.box.y + w.box.h;
      if (right > maxX) maxX = right;
      if (bottom > maxY) maxY = bottom;
    }

    const recomputedBox: OcrBox = {
      x: r4(minX),
      y: r4(minY),
      w: r4(Math.max(0, maxX - minX)),
      h: r4(Math.max(0, maxY - minY)),
    };

    result.push({
      text: survivingWords.map((w) => w.text).join(' '),
      confidence: line.confidence,
      box: recomputedBox,
      words: survivingWords,
    });
  }

  return result;
}
