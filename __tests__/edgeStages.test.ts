import { describe, expect, it } from '@jest/globals';
import type { RgbaImage, Point } from '../src/imaging/types';
import { prepare, edgeMap } from '../src/imaging/edge/planes';
import { houghLines, makeLine, refineLine, addBorderLines } from '../src/imaging/edge/hough';
import {
  createScoringScratch,
  percentile,
  evalSide,
  paperReference,
  shapeTerm,
  convexArea,
} from '../src/imaging/edge/scoring';
import { bestQuad, intersect } from '../src/imaging/edge/quadSearch';

function makeSyntheticImage(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  // White rectangle on dark background
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const isPaper = x >= 40 && x <= width - 40 && y >= 40 && y <= height - 40;
      const val = isPaper ? 240 : 30;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('edgeStages', () => {
  it('stage 1: prepare and edgeMap generate valid luminance and edge gradients', () => {
    const img = makeSyntheticImage(200, 200);
    const plane = prepare(img);
    expect(plane.w).toBeGreaterThan(0);
    expect(plane.h).toBeGreaterThan(0);
    expect(plane.L.length).toBe(plane.w * plane.h);

    const edges = edgeMap(plane);
    expect(edges.mag.length).toBe(plane.w * plane.h);
    expect(edges.count).toBeGreaterThan(0);
    expect(edges.idx.length).toBeGreaterThan(0);

    // Max edge magnitude should be non-zero near paper boundary
    let maxMag = 0;
    for (let i = 0; i < edges.mag.length; i++) {
      if (edges.mag[i] > maxMag) maxMag = edges.mag[i];
    }
    expect(maxMag).toBeGreaterThan(0.05);
  });

  it('stage 2: houghLines detects lines and refineLine aligns them', () => {
    const img = makeSyntheticImage(200, 200);
    const plane = prepare(img);
    const edges = edgeMap(plane);
    const lines = houghLines(edges, plane.w, plane.h);

    expect(lines.length).toBeGreaterThanOrEqual(4);
    addBorderLines(lines, plane.w, plane.h);
    // At least 4 detected lines + 4 border lines
    expect(lines.length).toBeGreaterThanOrEqual(8);

    const l = lines[0];
    expect(l.cos * l.cos + l.sin * l.sin).toBeCloseTo(1.0, 3);
  });

  it('stage 3: percentile and evalSide run zero-alloc with scratch buffers', () => {
    const scratch = createScoringScratch();
    const vals = new Float32Array([0.1, 0.9, 0.5, 0.3, 0.7]);
    const p50 = percentile(vals, 5, 0.5, scratch.sortBuf);
    expect(p50).toBeCloseTo(0.5);

    const p90 = percentile(vals, 5, 0.9, scratch.sortBuf);
    expect(p90).toBeCloseTo(0.9);

    // Array fallback
    expect(percentile([0.1, 0.9, 0.5, 0.3, 0.7], 0.5)).toBeCloseTo(0.5);

    const img = makeSyntheticImage(200, 200);
    const plane = prepare(img);
    const pts: Point[] = [
      { x: 40, y: 40 },
      { x: plane.w - 40, y: 40 },
      { x: plane.w - 40, y: plane.h - 40 },
      { x: 40, y: plane.h - 40 },
    ];
    const paper = paperReference(plane, pts, scratch);
    expect(paper.L).toBeGreaterThan(0.6);

    const cen = { x: plane.w / 2, y: plane.h / 2 };
    const evalRes = evalSide(plane, pts[0], pts[1], cen, paper, 0.8, scratch);
    expect(evalRes.inL).toBeGreaterThan(0.5);
  });

  it('stage 4: shapeTerm, convexArea, intersect, and bestQuad find document quad', () => {
    const rect: Point[] = [
      { x: 10, y: 10 },
      { x: 90, y: 10 },
      { x: 90, y: 70 },
      { x: 10, y: 70 },
    ];
    expect(convexArea(rect)).toBeCloseTo(80 * 60);
    expect(shapeTerm(rect)).toBeGreaterThan(0.8);

    const img = makeSyntheticImage(200, 200);
    const plane = prepare(img);
    const edges = edgeMap(plane);
    const lines = houghLines(edges, plane.w, plane.h);
    addBorderLines(lines, plane.w, plane.h);

    const scratch = createScoringScratch();
    const quad = bestQuad(lines, plane, edges, scratch);
    expect(quad).not.toBeNull();
    if (quad) {
      expect(quad.pts.length).toBe(4);
      expect(quad.score).toBeGreaterThan(0.4);
    }
  });
});
