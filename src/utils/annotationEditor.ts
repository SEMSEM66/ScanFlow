import type { PageAnnotation, SavedSignature } from '../types';

export const DEFAULT_PAGE_ASPECT_RATIO = 3 / 4;

export interface PreviewBoxSize {
  width: number;
  height: number;
  aspectRatio: number;
}

export interface AnnotationHistoryState {
  past: PageAnnotation[][];
  present: PageAnnotation[];
  future: PageAnnotation[][];
}

let annotationSeq = 0;

/**
 * Generates a collision-free annotation ID across app launches and existing page annotations.
 */
export function createAnnotationId(
  existingIds?: ReadonlySet<string> | readonly string[]
): string {
  const used =
    existingIds instanceof Set
      ? existingIds
      : existingIds
      ? new Set(existingIds)
      : null;

  while (true) {
    annotationSeq += 1;
    const candidate = `ann_${Date.now()}_${annotationSeq}`;
    if (!used || !used.has(candidate)) {
      return candidate;
    }
  }
}

/**
 * Computes preview box dimensions that preserve the page's natural aspect ratio
 * within the given maximum bounds, falling back to 3:4 when dimensions are invalid.
 */
export function computePreviewBoxSize(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth = 280,
  maxHeight = 380
): PreviewBoxSize {
  const hasValidDims =
    Number.isFinite(naturalWidth) &&
    Number.isFinite(naturalHeight) &&
    naturalWidth > 0 &&
    naturalHeight > 0;

  const aspectRatio = hasValidDims
    ? naturalWidth / naturalHeight
    : DEFAULT_PAGE_ASPECT_RATIO;

  const safeMaxW = Math.max(1, maxWidth);
  const safeMaxH = Math.max(1, maxHeight);

  if (safeMaxW / safeMaxH > aspectRatio) {
    const height = Math.round(safeMaxH);
    const width = Math.max(1, Math.round(height * aspectRatio));
    return { width, height, aspectRatio };
  }

  const width = Math.round(safeMaxW);
  const height = Math.max(1, Math.round(width / aspectRatio));
  return { width, height, aspectRatio };
}

export function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Translates an annotation by pixel deltas normalized against valid non-zero preview dimensions.
 * Returns the annotation unchanged if preview dimensions are not yet valid.
 */
export function moveAnnotation(
  ann: PageAnnotation,
  dxPx: number,
  dyPx: number,
  previewWidth: number,
  previewHeight: number
): PageAnnotation {
  if (
    !Number.isFinite(previewWidth) ||
    !Number.isFinite(previewHeight) ||
    previewWidth <= 0 ||
    previewHeight <= 0
  ) {
    return ann;
  }

  const dxNorm = dxPx / previewWidth;
  const dyNorm = dyPx / previewHeight;

  return {
    ...ann,
    x: Math.max(0, Math.min(1 - ann.width, ann.x + dxNorm)),
    y: Math.max(0, Math.min(1 - ann.height, ann.y + dyNorm)),
  };
}

/**
 * Scales an annotation uniformly within safe normalized bounds and keeps it inside [0, 1].
 */
export function scaleAnnotation(ann: PageAnnotation, factor: number): PageAnnotation {
  const width = Math.max(0.08, Math.min(0.92, ann.width * factor));
  const height = Math.max(0.03, Math.min(0.5, ann.height * factor));
  return {
    ...ann,
    width,
    height,
    x: Math.max(0, Math.min(1 - width, ann.x)),
    y: Math.max(0, Math.min(1 - height, ann.y)),
  };
}

/**
 * Rotates an annotation by deltaDeg, clamped to [-180, 180].
 */
export function rotateAnnotation(ann: PageAnnotation, deltaDeg: number): PageAnnotation {
  return {
    ...ann,
    rotation: Math.max(-180, Math.min(180, ann.rotation + deltaDeg)),
  };
}

export function createSignatureAnnotation(
  sig: SavedSignature,
  existingIds?: ReadonlySet<string> | readonly string[]
): PageAnnotation {
  const width = 0.38;
  const height = Math.max(0.06, Math.min(0.28, width / Math.max(1, sig.aspectRatio)));
  return {
    id: createAnnotationId(existingIds),
    type: 'signature',
    x: 0.52,
    y: 0.78,
    width,
    height,
    rotation: 0,
    color: sig.color,
    opacity: 1,
    strokes: sig.strokes.length > 0 ? sig.strokes : undefined,
    imagePngBase64: sig.imagePngBase64 ?? undefined,
  };
}

export function createDateStampAnnotation(
  dateText: string,
  existingIds?: ReadonlySet<string> | readonly string[]
): PageAnnotation {
  return {
    id: createAnnotationId(existingIds),
    type: 'date_stamp',
    x: 0.62,
    y: 0.1,
    width: 0.28,
    height: 0.055,
    rotation: 0,
    color: '#D91E2A',
    opacity: 0.92,
    text: dateText,
  };
}

export function createTextAnnotation(
  text: string,
  color: string,
  existingIds?: ReadonlySet<string> | readonly string[]
): PageAnnotation {
  return {
    id: createAnnotationId(existingIds),
    type: 'text',
    x: 0.2,
    y: 0.45,
    width: 0.48,
    height: 0.06,
    rotation: 0,
    color,
    opacity: 1,
    text,
  };
}

export function createHighlighterAnnotation(
  existingIds?: ReadonlySet<string> | readonly string[]
): PageAnnotation {
  return {
    id: createAnnotationId(existingIds),
    type: 'highlighter',
    x: 0.15,
    y: 0.35,
    width: 0.5,
    height: 0.045,
    rotation: 0,
    color: '#FFDF00',
    opacity: 0.38,
    strokeWidth: 0.028,
    strokes: [[{ x: 0.02, y: 0.5 }, { x: 0.98, y: 0.5 }]],
  };
}

export function createRedactionAnnotation(
  existingIds?: ReadonlySet<string> | readonly string[]
): PageAnnotation {
  return {
    id: createAnnotationId(existingIds),
    type: 'redaction',
    x: 0.15,
    y: 0.35,
    width: 0.5,
    height: 0.05,
    rotation: 0,
    color: '#000000',
    opacity: 1,
  };
}

export function createPenAnnotation(
  color: string,
  existingIds?: ReadonlySet<string> | readonly string[]
): PageAnnotation {
  return {
    id: createAnnotationId(existingIds),
    type: 'pen',
    x: 0.2,
    y: 0.4,
    width: 0.35,
    height: 0.06,
    rotation: 0,
    color,
    opacity: 1,
    strokeWidth: 0.006,
    strokes: [[{ x: 0.05, y: 0.5 }, { x: 0.95, y: 0.5 }]],
  };
}

export function createAnnotationHistory(initial: PageAnnotation[]): AnnotationHistoryState {
  return {
    past: [],
    present: [...initial],
    future: [],
  };
}

export function pushAnnotationHistory(
  state: AnnotationHistoryState,
  next: PageAnnotation[],
  maxCapacity = 50
): AnnotationHistoryState {
  const past = [...state.past, state.present];
  if (past.length > maxCapacity) {
    past.shift();
  }
  return {
    past,
    present: [...next],
    future: [],
  };
}

export function undoAnnotationHistory(state: AnnotationHistoryState): AnnotationHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoAnnotationHistory(state: AnnotationHistoryState): AnnotationHistoryState {
  if (state.future.length === 0) return state;
  const [next, ...restFuture] = state.future;
  return {
    past: [...state.past, state.present],
    present: next,
    future: restFuture,
  };
}
