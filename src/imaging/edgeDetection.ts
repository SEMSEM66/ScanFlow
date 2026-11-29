import type { Quad, RgbaImage } from './types';
import { insetQuad, orderQuad } from './geometry';
import { prepare, edgeMap } from './edge/planes';
import { houghLines, addBorderLines } from './edge/hough';
import { createScoringScratch } from './edge/scoring';
import { bestQuad, DETECTION_THRESHOLD, FALLBACK_INSET } from './edge/quadSearch';

export interface DetectionResult {
  /** Normalized (0…1) corners TL, TR, BR, BL. */
  corners: Quad;
  detected: boolean;
  /** 0…1, heuristic. */
  confidence: number;
  method: 'lines' | 'fallback';
}

// Re-export sub-module symbols for internal callers & test suites
export * from './edge/planes';
export * from './edge/hough';
export * from './edge/scoring';
export * from './edge/quadSearch';

/**
 * Document corner detection (pure TypeScript, designed for Hermes / Expo Go).
 *
 * Input: a downscaled RGBA copy of the photo (the pipeline passes ≤ 400 px long
 * side; much larger inputs are box-downscaled internally by an integer factor).
 *
 *  1. Luminance + chroma planes, Gaussian blur, Sobel gradients (per pixel the
 *     stronger of both channels → paper on a light wooden table still has an
 *     edge), non-maximum suppression.
 *  2. Orientation-restricted Hough transform: every edge pixel only votes for
 *     lines perpendicular to its own gradient (±4°) – long straight edges win,
 *     wood grain / noise do not.
 *  3. Peak lines are refined by a total-least-squares fit and get a support
 *     profile (where along the line an edge with matching orientation exists).
 *     The image borders are added as "virtual" lines so a page that is cut off
 *     by the frame can still be found.
 *  4. Every combination of two roughly parallel line pairs forms a candidate
 *     quadrilateral (stage 1: edge coverage between the corners × shape ×
 *     area). The best candidates are re-scored (stage 2): a document side must
 *     separate the paper from a *different* surface (text rows, table rules,
 *     printed frames and paragraph boundaries have paper on both sides), its
 *     corners must not be T-junctions (an inner line meeting a page side that
 *     keeps going), and a border side is only plausible where the page
 *     visibly runs out of the frame.
 *  5. A sheet lying on a larger light object (sleeve, binder, the next sheet
 *     of a stack) is preferred over the outer outline when the strip between
 *     both is plain and visibly a different surface – like the reference
 *     scanners do.
 *
 * Returns normalized corners (TL, TR, BR, BL). If nothing plausible is found,
 * an inset full rectangle with `detected: false` is returned.
 */
export function detectDocument(image: RgbaImage): DetectionResult {
  const fallback: DetectionResult = {
    corners: insetQuad(FALLBACK_INSET),
    detected: false,
    confidence: 0,
    method: 'fallback',
  };
  if (image.width < 16 || image.height < 16) return fallback;
  const plane = prepare(image);
  const { w, h, L } = plane;

  // Blank / featureless frame → nothing to detect.
  let mean = 0;
  for (let i = 0; i < L.length; i++) mean += L[i];
  mean /= L.length;
  let variance = 0;
  for (let i = 0; i < L.length; i++) variance += (L[i] - mean) * (L[i] - mean);
  if (Math.sqrt(variance / L.length) < 0.02) return fallback;

  const edges = edgeMap(plane);
  const lines = houghLines(edges, w, h);
  addBorderLines(lines, w, h);
  const scratch = createScoringScratch();
  const best = bestQuad(lines, plane, edges, scratch);
  if (!best || best.score < DETECTION_THRESHOLD) {
    return { ...fallback, confidence: best ? Math.max(0, Math.min(1, best.score)) : 0 };
  }
  const ordered = orderQuad(best.pts);
  const snap = (v: number) => (v < 0.004 ? 0 : v > 0.996 ? 1 : v);
  const corners = ordered.map((p) => ({
    x: snap(Math.min(1, Math.max(0, (p.x + 0.5) / w))),
    y: snap(Math.min(1, Math.max(0, (p.y + 0.5) / h))),
  })) as Quad;
  return { corners, detected: true, confidence: Math.min(1, best.score), method: 'lines' };
}
