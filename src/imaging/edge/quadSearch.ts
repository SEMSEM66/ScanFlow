import type { Point } from '../types';
import type { Plane, Edges } from './planes';
import { angDiff, type Line } from './hough';
import {
  centroidOf,
  paperReference,
  evalVirtual,
  evalSide,
  endSupport,
  continuation,
  insideNormal,
  bilinear,
  percentile,
  ramp,
  convexArea,
  shapeTerm,
  coverage,
  type PaperRef,
  type ScoringScratch,
  createScoringScratch,
} from './scoring';

export const VIRTUAL_Q = 0.42;
export const MIN_AREA = 0.06;
export const STAGE2 = 60;
export const DETECTION_THRESHOLD = 0.4;
export const FALLBACK_INSET = 0.04;

export interface Candidate {
  pts: Point[];
  lines: [number, number, number, number];
  cov: number[];
  area: number;
  shape: number;
  areaTerm: number;
  score: number;
  sideQ?: number[];
  contrast?: number[];
  paperOut?: number[];
  paper?: PaperRef;
  inL?: number[];
  outL?: number[];
  cont?: number;
}

export function intersect(a: Line, b: Line): Point | null {
  const det = a.cos * b.sin - a.sin * b.cos;
  if (Math.abs(det) < 0.34) return null; // < 20° apart
  return {
    x: (a.rho * b.sin - b.rho * a.sin) / det,
    y: (b.rho * a.cos - a.rho * b.cos) / det,
  };
}

export function scoreStage2(
  c: Candidate,
  lines: Line[],
  plane: Plane,
  scratch?: ScoringScratch
): void {
  const cen = centroidOf(c.pts);
  const paper = paperReference(plane, c.pts, scratch);
  const q: number[] = [];
  const contrast: number[] = [];
  const paperOut: number[] = [];
  const inL: number[] = [];
  const outL: number[] = [];
  for (let s = 0; s < 4; s++) {
    const l = lines[c.lines[s]];
    const A = c.pts[s];
    const B = c.pts[(s + 1) % 4];
    if (!l.prefix) {
      const prev = lines[c.lines[(s + 3) % 4]];
      const next = lines[c.lines[(s + 1) % 4]];
      const es = Math.min(endSupport(prev, c.pts[(s + 3) % 4], A), endSupport(next, c.pts[(s + 2) % 4], B));
      q.push(evalVirtual(plane, A, B, cen, paper, es));
      contrast.push(-1);
      paperOut.push(-1);
      inL.push(-1);
      outL.push(-1);
      continue;
    }
    const ev = evalSide(plane, A, B, cen, paper, c.cov[s], scratch);
    q.push(ev.q);
    contrast.push(ev.sep);
    paperOut.push(ev.paperOut);
    inL.push(ev.inL);
    outL.push(ev.outL);
  }
  // corner continuation (T-junction) penalty; corner s joins side s-1 and side s
  let cont = 1;
  for (let s = 0; s < 4; s++) {
    const corner = c.pts[s];
    const prevSide = (s + 3) % 4; // runs pts[s-1] → pts[s]
    const lPrev = lines[c.lines[prevSide]];
    const lNext = lines[c.lines[s]]; // runs pts[s] → pts[s+1]
    const cp = continuation(lPrev, corner, c.pts[(s + 3) % 4]);
    const cn = continuation(lNext, corner, c.pts[(s + 1) % 4]);
    cont *= 1 - 0.5 * ramp(cp, 0.4, 0.8);
    cont *= 1 - 0.5 * ramp(cn, 0.4, 0.8);
  }
  c.sideQ = q;
  c.contrast = contrast;
  c.paperOut = paperOut;
  c.paper = paper;
  c.inL = inL;
  c.outL = outL;
  c.cont = cont;
  const g = Math.pow(Math.max(1e-6, q[0] * q[1] * q[2] * q[3]), 0.25);
  c.score = g * c.shape * c.areaTerm * cont;
}

/** Inward half-planes of a convex quad: [ax, ay, nx, ny] × 4. */
export function halfPlanes(pts: Point[]): Float64Array {
  const cen = centroidOf(pts);
  const hp = new Float64Array(16);
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const { nx, ny } = insideNormal(a, pts[(i + 1) % 4], cen);
    hp[i * 4] = a.x;
    hp[i * 4 + 1] = a.y;
    hp[i * 4 + 2] = nx;
    hp[i * 4 + 3] = ny;
  }
  return hp;
}

/** Distance of (x, y) from the boundary of the quad given by its half-planes (positive inside). */
export function insideDist(hp: Float64Array, x: number, y: number): number {
  let d = Infinity;
  for (let i = 0; i < 16; i += 4) {
    const v = (x - hp[i]) * hp[i + 2] + (y - hp[i + 1]) * hp[i + 3];
    if (v < d) d = v;
  }
  return d;
}

/** Signed distances (positive = inside) of a and b from the outer side most parallel to a→b. */
export function offsetFromParallelSide(outer: Point[], a: Point, b: Point): { dA: number; dB: number } {
  const cen = centroidOf(outer);
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  let bestJ = 0;
  let bestDiff = Infinity;
  for (let j = 0; j < 4; j++) {
    const p = outer[j];
    const q = outer[(j + 1) % 4];
    let d = Math.abs(Math.atan2(q.y - p.y, q.x - p.x) - ang) % Math.PI;
    if (d > Math.PI / 2) d = Math.PI - d;
    if (d < bestDiff) {
      bestDiff = d;
      bestJ = j;
    }
  }
  const p = outer[bestJ];
  const q = outer[(bestJ + 1) % 4];
  const { nx, ny } = insideNormal(p, q, cen);
  return { dA: (a.x - p.x) * nx + (a.y - p.y) * ny, dB: (b.x - p.x) * nx + (b.y - p.y) * ny };
}

/**
 * Strip between an inner side (a→b) and the outer outline: light and plain
 * (binder, sleeve, the next sheet of a stack) – not print (text rows,
 * paragraph boundaries) and not a dark header bar.
 */
export function plainLightStrip(
  p: Plane,
  e: Edges,
  a: Point,
  b: Point,
  cen: Point,
  outer: Float64Array,
  paper: PaperRef
): boolean {
  const { w, h } = p;
  const { nx, ny } = insideNormal(a, b, cen);
  const vals: number[] = [];
  let edgeHits = 0;
  for (let k = 0; k < 16; k++) {
    const t = 0.08 + (0.84 * k) / 15;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    for (let d = 3; d < 80; d += 1.5) {
      const sx = x - d * nx;
      const sy = y - d * ny;
      if (sx < 1 || sy < 1 || sx > w - 2 || sy > h - 2) break;
      if (insideDist(outer, sx, sy) < 3) break;
      vals.push(bilinear(p.L, w, h, sx, sy));
      const i = Math.round(sy) * w + Math.round(sx);
      if (e.mag[i] >= 0.03 || e.mag[i + 1] >= 0.03 || e.mag[i + w] >= 0.03) edgeHits++;
    }
  }
  if (vals.length < 10) return true; // very thin strip: nothing to judge
  const med = percentile(vals, 0.5);
  // light (not a dark header bar), but visibly a different surface than the paper
  if (med < 0.5 * paper.L || paper.L - med < 0.09) return false;
  return edgeHits / vals.length < 0.08;
}

/**
 * A sheet lying on a larger light object (sleeve, binder, paper stack): the
 * outer outline usually has the stronger edges, but the user wants the sheet –
 * like the reference scanners.
 */
export function preferNested(
  best: Candidate,
  cands: Candidate[],
  lines: Line[],
  plane: Plane,
  edges: Edges,
  scratch?: ScoringScratch
): Candidate | null {
  let pick: Candidate | null = null;
  let pickBase = 0;
  const outerHp = halfPlanes(best.pts);
  for (let k = 0; k < cands.length; k++) {
    const c = cands[k];
    if (c === best || !c.sideQ || !c.contrast || !c.inL || !c.outL || !c.paperOut) continue;
    const base = c.score / Math.max(1e-6, c.cont ?? 1);
    if (base < 0.6 * best.score || base < DETECTION_THRESHOLD) continue;
    if (c.area > 0.985 * best.area || c.area < 0.3 * best.area) continue;
    if (!c.pts.every((p) => insideDist(outerHp, p.x, p.y) > -2)) continue;
    const cen = centroidOf(c.pts);
    const paper = c.paper ?? paperReference(plane, c.pts, scratch);
    let own = 0;
    let ok = true;
    for (let s = 0; s < 4; s++) {
      const A = c.pts[s];
      const B = c.pts[(s + 1) % 4];
      // distance of both ends from the most parallel side of the outer outline
      const { dA, dB } = offsetFromParallelSide(best.pts, A, B);
      if (Math.max(Math.abs(dA), Math.abs(dB)) <= 3) continue; // (approximately) shared with the outer outline
      if (Math.min(dA, dB) < 3 || !lines[c.lines[s]].prefix) {
        ok = false;
        break;
      }
      own++;
      if (c.cov[s] < 0.6 || c.contrast[s] < 0.04 || c.inL[s] < c.outL[s] + 0.015) {
        ok = false;
        break;
      }
      if (!plainLightStrip(plane, edges, A, B, cen, outerHp, paper)) {
        ok = false;
        break;
      }
    }
    if (!ok || own === 0) continue;
    if (!pick || base > pickBase) {
      pick = c;
      pickBase = base;
    }
  }
  if (pick) pick.score = Math.max(pick.score, Math.min(pickBase, best.score));
  return pick;
}

export function bestQuad(
  lines: Line[],
  plane: Plane,
  edges: Edges,
  scratch?: ScoringScratch
): Candidate | null {
  const { w, h } = plane;
  const n = lines.length;
  const minDim = Math.min(w, h);
  const imgArea = w * h;
  const margin = 0.03 * Math.max(w, h);
  const minSep = 0.12 * minDim;
  const cx = w / 2;
  const cy = h / 2;

  // roughly parallel, separated pairs
  const pairs: { i: number; j: number; dir: number }[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = lines[i];
      const b = lines[j];
      const ta = (a.theta * 180) / Math.PI;
      const tb = (b.theta * 180) / Math.PI;
      if (angDiff(ta, tb) > 30) continue;
      const da = cx * a.cos + cy * a.sin - a.rho;
      let db = cx * b.cos + cy * b.sin - b.rho;
      const aligned = a.cos * b.cos + a.sin * b.sin >= 0;
      if (!aligned) db = -db;
      if (Math.abs(da - db) < minSep) continue;
      let mean = (ta + (Math.abs(ta - tb) > 90 ? (tb < ta ? tb + 180 : tb - 180) : tb)) / 2;
      if (mean < 0) mean += 180;
      if (mean >= 180) mean -= 180;
      pairs.push({ i, j, dir: mean });
    }
  }

  const cands: Candidate[] = [];
  for (let p = 0; p < pairs.length; p++) {
    for (let q = p + 1; q < pairs.length; q++) {
      const P = pairs[p];
      const Q = pairs[q];
      if (angDiff(P.dir, Q.dir) < 50) continue;
      if (P.i === Q.i || P.i === Q.j || P.j === Q.i || P.j === Q.j) continue;
      const a1 = lines[P.i];
      const a2 = lines[P.j];
      const b1 = lines[Q.i];
      const b2 = lines[Q.j];
      const virt = (a1.prefix ? 0 : 1) + (a2.prefix ? 0 : 1) + (b1.prefix ? 0 : 1) + (b2.prefix ? 0 : 1);
      if (virt > 2) continue;
      const c1 = intersect(a1, b1);
      const c2 = intersect(a1, b2);
      const c3 = intersect(a2, b2);
      const c4 = intersect(a2, b1);
      if (!c1 || !c2 || !c3 || !c4) continue;
      const pts = [c1, c2, c3, c4];
      let inside = true;
      for (let k = 0; k < 4; k++) {
        const c = pts[k];
        if (c.x < -margin || c.y < -margin || c.x > w - 1 + margin || c.y > h - 1 + margin) {
          inside = false;
          break;
        }
      }
      if (!inside) continue;
      const area = convexArea(pts);
      if (area < MIN_AREA * imgArea) continue;
      // sides in polygon order: a1 (c1→c2), b2 (c2→c3), a2 (c3→c4), b1 (c4→c1)
      const sideLines: [number, number, number, number] = [P.i, Q.j, P.j, Q.i];
      const cov: number[] = [];
      let ok = true;
      for (let s = 0; s < 4; s++) {
        const A = pts[s];
        const B = pts[(s + 1) % 4];
        if (Math.hypot(B.x - A.x, B.y - A.y) < 0.1 * minDim) {
          ok = false;
          break;
        }
        const c = coverage(lines[sideLines[s]], A, B);
        cov.push(c < 0 ? VIRTUAL_Q : c);
      }
      if (!ok) continue;
      const shape = shapeTerm(pts);
      if (shape < 0.25) continue;
      const areaTerm = Math.pow(Math.min(1, area / (0.25 * imgArea)), 0.35);
      const g = Math.pow(Math.max(1e-4, cov[0] * cov[1] * cov[2] * cov[3]), 0.25);
      cands.push({ pts, lines: sideLines, cov, area, shape, areaTerm, score: g * shape * areaTerm });
    }
  }
  if (cands.length === 0) return null;
  cands.sort((a, b) => b.score - a.score);
  const top = cands.slice(0, STAGE2);
  const sc = scratch ?? createScoringScratch();
  for (let k = 0; k < top.length; k++) scoreStage2(top[k], lines, plane, sc);
  top.sort((a, b) => b.score - a.score);
  let best = top[0];
  const nested = preferNested(best, top, lines, plane, edges, sc);
  if (nested) best = nested;
  return best;
}
