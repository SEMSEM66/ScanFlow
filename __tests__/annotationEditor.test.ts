import { describe, expect, it, jest } from '@jest/globals';
import {
  DEFAULT_PAGE_ASPECT_RATIO,
  computePreviewBoxSize,
  createAnnotationHistory,
  createAnnotationId,
  createDateStampAnnotation,
  createHighlighterAnnotation,
  createPenAnnotation,
  createRedactionAnnotation,
  createSignatureAnnotation,
  createTextAnnotation,
  moveAnnotation,
  pushAnnotationHistory,
  redoAnnotationHistory,
  rotateAnnotation,
  scaleAnnotation,
  undoAnnotationHistory,
} from '../src/utils/annotationEditor';
import type { PageAnnotation, SavedSignature } from '../src/types';

const baseRedaction: PageAnnotation = {
  id: 'ann_1',
  type: 'redaction',
  x: 0.2,
  y: 0.3,
  width: 0.4,
  height: 0.1,
  rotation: 0,
  color: '#000000',
  opacity: 1,
};

describe('annotationEditor pure logic', () => {
  describe('createAnnotationId (SEC2-3)', () => {
    it('generates unique IDs that never collide with pre-seeded ann_1/ann_2 across sessions', () => {
      const existing = new Set(['ann_1', 'ann_2']);
      const generated = new Set<string>();
      for (let i = 0; i < 20; i++) {
        const id = createAnnotationId(existing);
        expect(existing.has(id)).toBe(false);
        expect(generated.has(id)).toBe(false);
        expect(id.startsWith('ann_')).toBe(true);
        existing.add(id);
        generated.add(id);
      }
    });

    it('skips colliding candidates even if Date.now() is constant', () => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
      try {
        const first = createAnnotationId();
        const second = createAnnotationId([first]);
        expect(second).not.toBe(first);
      } finally {
        nowSpy.mockRestore();
      }
    });
  });

  describe('computePreviewBoxSize (DES2-3)', () => {
    it('preserves portrait A4 aspect ratio', () => {
      const box = computePreviewBoxSize(2480, 3508, 280, 380);
      expect(box.height).toBe(380);
      expect(box.width).toBe(269);
      expect(box.aspectRatio).toBeCloseTo(2480 / 3508, 4);
    });

    it('preserves landscape ID-card aspect ratio without stretching to portrait', () => {
      const box = computePreviewBoxSize(1011, 638, 280, 380);
      expect(box.width).toBe(280);
      expect(box.height).toBe(177);
      expect(box.width).toBeGreaterThan(box.height);
    });

    it('falls back to 3:4 when natural dimensions are 0 or invalid', () => {
      const zeroBox = computePreviewBoxSize(0, 0, 280, 380);
      expect(zeroBox.aspectRatio).toBe(DEFAULT_PAGE_ASPECT_RATIO);
      expect(zeroBox.width).toBe(280);
      expect(zeroBox.height).toBe(373);

      const negBox = computePreviewBoxSize(-100, Number.NaN, 280, 380);
      expect(negBox.aspectRatio).toBe(DEFAULT_PAGE_ASPECT_RATIO);
    });
  });

  describe('moveAnnotation, scaleAnnotation, rotateAnnotation', () => {
    it('ignores drag when preview dimensions are zero or invalid', () => {
      expect(moveAnnotation(baseRedaction, 50, 50, 0, 0)).toEqual(baseRedaction);
      expect(moveAnnotation(baseRedaction, 50, 50, 280, 0)).toEqual(baseRedaction);
      expect(moveAnnotation(baseRedaction, 50, 50, Number.NaN, 380)).toEqual(baseRedaction);
    });

    it('normalizes pixel deltas and clamps within [0, 1 - size]', () => {
      const moved = moveAnnotation(baseRedaction, 28, -38, 280, 380);
      expect(moved.x).toBeCloseTo(0.3, 5);
      expect(moved.y).toBeCloseTo(0.2, 5);

      const clampedRightBottom = moveAnnotation(baseRedaction, 1000, 1000, 280, 380);
      expect(clampedRightBottom.x).toBeCloseTo(0.6, 5);
      expect(clampedRightBottom.y).toBeCloseTo(0.9, 5);

      const clampedLeftTop = moveAnnotation(baseRedaction, -1000, -1000, 280, 380);
      expect(clampedLeftTop.x).toBe(0);
      expect(clampedLeftTop.y).toBe(0);
    });

    it('scales within bounds and keeps annotation inside page', () => {
      const nearEdge: PageAnnotation = { ...baseRedaction, x: 0.7, y: 0.9, width: 0.3, height: 0.1 };
      const scaledUp = scaleAnnotation(nearEdge, 1.5);
      expect(scaledUp.width).toBeCloseTo(0.45, 5);
      expect(scaledUp.height).toBeCloseTo(0.15, 5);
      expect(scaledUp.x + scaledUp.width).toBeLessThanOrEqual(1 + 1e-9);
      expect(scaledUp.y + scaledUp.height).toBeLessThanOrEqual(1 + 1e-9);

      const tiny = scaleAnnotation(baseRedaction, 0.01);
      expect(tiny.width).toBe(0.08);
      expect(tiny.height).toBe(0.03);
    });

    it('rotates within [-180, 180]', () => {
      expect(rotateAnnotation(baseRedaction, 45).rotation).toBe(45);
      expect(rotateAnnotation({ ...baseRedaction, rotation: 170 }, 30).rotation).toBe(180);
      expect(rotateAnnotation({ ...baseRedaction, rotation: -170 }, -30).rotation).toBe(-180);
    });
  });

  describe('Undo/Redo history transitions', () => {
    it('pushes, undoes, redoes, and clears future on new push', () => {
      const s0 = createAnnotationHistory([]);
      expect(s0.past).toHaveLength(0);
      expect(s0.future).toHaveLength(0);

      const s1 = pushAnnotationHistory(s0, [baseRedaction]);
      expect(s1.present).toHaveLength(1);
      expect(s1.past).toHaveLength(1);

      const secondAnn = createRedactionAnnotation([baseRedaction.id]);
      const s2 = pushAnnotationHistory(s1, [baseRedaction, secondAnn]);
      expect(s2.present).toHaveLength(2);

      const u1 = undoAnnotationHistory(s2);
      expect(u1.present).toHaveLength(1);
      expect(u1.future).toHaveLength(1);

      const r1 = redoAnnotationHistory(u1);
      expect(r1.present).toHaveLength(2);
      expect(r1.future).toHaveLength(0);

      const u2 = undoAnnotationHistory(u1);
      expect(u2.present).toHaveLength(0);
      expect(undoAnnotationHistory(u2)).toBe(u2);

      const s3 = pushAnnotationHistory(u1, [secondAnn]);
      expect(s3.future).toHaveLength(0);
      expect(redoAnnotationHistory(s3)).toBe(s3);
    });
  });

  describe('annotation builders', () => {
    it('creates all annotation types with non-colliding IDs', () => {
      const sig: SavedSignature = {
        id: 'sig_1',
        name: 'Test',
        strokes: [[{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]],
        color: '#0B2E6B',
        aspectRatio: 2.5,
        createdAt: 1700000000000,
      };
      const existing = ['ann_1', 'ann_2'];
      const built = [
        createSignatureAnnotation(sig, existing),
        createDateStampAnnotation('01.12.2026', existing),
        createTextAnnotation('Approved', '#111111', existing),
        createHighlighterAnnotation(existing),
        createRedactionAnnotation(existing),
        createPenAnnotation('#0B2E6B', existing),
      ];
      const ids = new Set(built.map((a) => a.id));
      expect(ids.size).toBe(built.length);
      for (const id of existing) {
        expect(ids.has(id)).toBe(false);
      }
    });
  });
});
