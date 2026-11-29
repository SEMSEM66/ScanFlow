import type { Point } from '../types';
import type { Plane } from './planes';
import type { Line } from './hough';

export interface PaperRef {
  L: number;
  C: number;
}

export interface SideEval {
  q: number;
  /** Colour separation between the bands inside and outside the side. */
  sep: number;
  /** Fraction of outside samples that look like the candidate's paper. */
  paperOut: number;
  inL: number;
  outL: number;
}

export const BAND = [2.5, 5, 8];
export const VBAND = [1.5, 4, 7];

export interface ScoringScratch {
  inL: Float32Array;
  inC: Float32Array;
  outL: Float32Array;
  outC: Float32Array;
  sortBuf: Float32Array;
  paperLs: Float32Array;
  paperCs: Float32Array;
  paperBright: Float32Array;
}

export function createScoringScratch(): ScoringScratch {
  return {
    inL: new Float32Array(128),
    inC: new Float32Array(128),
    outL: new Float32Array(128),
    outC: new Float32Array(128),
    sortBuf: new Float32Array(256),
    paperLs: new Float32Array(128),
    paperCs: new Float32Array(128),
    paperBright: new Float32Array(128),
  };
}

export function insideNormal(a: Point, b: Point, cen: Point): { nx: number; ny: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  if ((cen.x - (a.x + b.x) / 2) * nx + (cen.y - (a.y + b.y) / 2) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  return { nx, ny };
}

export function bilinear(P: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0) x = 0;
  else if (x > w - 1.001) x = w - 1.001;
  if (y < 0) y = 0;
  else if (y > h - 1.001) y = h - 1.001;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const ax = x - x0;
  const ay = y - y0;
  const i = y0 * w + x0;
  return (P[i] * (1 - ax) + P[i + 1] * ax) * (1 - ay) + (P[i + w] * (1 - ax) + P[i + w + 1] * ax) * ay;
}

/**
 * Fast quantile estimation supporting both scratch Float32Array buffers (zero allocation)
 * and number[] arrays for backwards compatibility.
 */
export function percentile(
  values: Float32Array | number[],
  lenOrQ: number,
  q?: number,
  sortBuf?: Float32Array
): number {
  if (Array.isArray(values)) {
    if (values.length === 0) return NaN;
    const s = Float64Array.from(values).sort();
    return s[Math.min(s.length - 1, Math.max(0, Math.round((lenOrQ as number) * (s.length - 1))))];
  }
  const len = lenOrQ;
  const quantile = q ?? 0.5;
  if (len <= 0) return NaN;
  const target = sortBuf && sortBuf.length >= len ? sortBuf.subarray(0, len) : new Float32Array(len);
  target.set(values.subarray(0, len));
  target.sort();
  return target[Math.min(len - 1, Math.max(0, Math.round(quantile * (len - 1))))];
}

/** 0 below lo, 1 above hi, linear in between. */
export function ramp(v: number, lo: number, hi: number): number {
  return v <= lo ? 0 : v >= hi ? 1 : (v - lo) / (hi - lo);
}

/** Paper colour of a candidate: the bright mode of its interior (text is darker than paper). */
export function paperReference(p: Plane, pts: Point[], scratch?: ScoringScratch): PaperRef {
  const sc = scratch ?? createScoringScratch();
  let count = 0;
  for (let i = 1; i <= 9; i++) {
    const u = i / 10;
    for (let j = 1; j <= 9; j++) {
      const v = j / 10;
      const x = (1 - u) * (1 - v) * pts[0].x + u * (1 - v) * pts[1].x + u * v * pts[2].x + (1 - u) * v * pts[3].x;
      const y = (1 - u) * (1 - v) * pts[0].y + u * (1 - v) * pts[1].y + u * v * pts[2].y + (1 - u) * v * pts[3].y;
      if (x < 0 || y < 0 || x > p.w - 1 || y > p.h - 1) continue;
      sc.paperLs[count] = bilinear(p.L, p.w, p.h, x, y);
      sc.paperCs[count] = bilinear(p.C, p.w, p.h, x, y);
      count++;
    }
  }
  if (count === 0) return { L: 1, C: 0 };
  const L = percentile(sc.paperLs, count, 0.8, sc.sortBuf);
  let brightCount = 0;
  for (let k = 0; k < count; k++) {
    if (sc.paperLs[k] >= L - 0.06) {
      sc.paperBright[brightCount++] = sc.paperCs[k];
    }
  }
  return { L, C: percentile(sc.paperBright, brightCount, 0.5, sc.sortBuf) };
}

/**
 * A document side separates paper (inside) from something else (outside).
 * Text rows, table rules, printed frames and paragraph boundaries have paper
 * on both sides – they get a low separation and a high paperOut.
 */
export function evalSide(
  p: Plane,
  a: Point,
  b: Point,
  cen: Point,
  paper: PaperRef,
  cov: number,
  scratch?: ScoringScratch
): SideEval {
  const { w, h } = p;
  const { nx, ny } = insideNormal(a, b, cen);
  const sc = scratch ?? createScoringScratch();
  let inLen = 0;
  let outLen = 0;
  let paperLike = 0;
  const N = 16;
  for (let k = 0; k < N; k++) {
    const t = 0.08 + (0.84 * k) / (N - 1);
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    for (let bi = 0; bi < BAND.length; bi++) {
      const d = BAND[bi];
      const xi = x + d * nx;
      const yi = y + d * ny;
      if (xi >= 0 && yi >= 0 && xi <= w - 1 && yi <= h - 1) {
        sc.inL[inLen] = bilinear(p.L, w, h, xi, yi);
        sc.inC[inLen] = bilinear(p.C, w, h, xi, yi);
        inLen++;
      }
      const xo = x - d * nx;
      const yo = y - d * ny;
      if (xo >= 0 && yo >= 0 && xo <= w - 1 && yo <= h - 1) {
        const l = bilinear(p.L, w, h, xo, yo);
        const c = bilinear(p.C, w, h, xo, yo);
        sc.outL[outLen] = l;
        sc.outC[outLen] = c;
        outLen++;
        if (Math.abs(l - paper.L) <= 0.06 && Math.abs(c - paper.C) <= 0.05) paperLike++;
      }
    }
  }
  const expected = N * BAND.length;
  if (inLen < expected * 0.3) return { q: 0, sep: 0, paperOut: 1, inL: 0, outL: 0 };
  const iL = percentile(sc.inL, inLen, 0.75, sc.sortBuf);
  if (outLen < expected * 0.3) {
    // side hugs the image border – outside is not visible, judge by coverage only
    return { q: Math.pow(Math.max(0, cov), 0.85) * 0.75, sep: 0.05, paperOut: 0, inL: iL, outL: iL };
  }
  const oL = percentile(sc.outL, outLen, 0.75, sc.sortBuf);
  const inCMed = percentile(sc.inC, inLen, 0.5, sc.sortBuf);
  const outCMed = percentile(sc.outC, outLen, 0.5, sc.sortBuf);
  const sep = Math.max(Math.abs(iL - oL), 0.8 * Math.abs(inCMed - outCMed));
  const paperOut = paperLike / outLen;
  const sepF = 0.25 + 0.75 * ramp(sep, 0.015, 0.07);
  const paperF = 1 - 0.4 * ramp(paperOut, 0.35, 0.85);
  return { q: Math.pow(Math.max(0, cov), 0.85) * sepF * paperF, sep, paperOut, inL: iL, outL: oL };
}

/**
 * Side on the image border (page cut off by the frame). Plausible only when
 * the page visibly continues there (paper / print along the border) and both
 * adjacent sides really run into the border (`endSupport`).
 */
export function evalVirtual(
  p: Plane,
  a: Point,
  b: Point,
  cen: Point,
  paper: PaperRef,
  endSupportVal: number
): number {
  const { w, h } = p;
  const { nx, ny } = insideNormal(a, b, cen);
  let n = 0;
  let paperN = 0;
  let printN = 0;
  const N = 16;
  for (let k = 0; k < N; k++) {
    const t = 0.06 + (0.88 * k) / (N - 1);
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    for (let bi = 0; bi < VBAND.length; bi++) {
      const d = VBAND[bi];
      const xi = x + d * nx;
      const yi = y + d * ny;
      if (xi < 0 || yi < 0 || xi > w - 1 || yi > h - 1) continue;
      n++;
      const l = bilinear(p.L, w, h, xi, yi);
      const c = bilinear(p.C, w, h, xi, yi);
      if (Math.abs(c - paper.C) > 0.07) continue;
      if (Math.abs(l - paper.L) <= 0.08) paperN++;
      else if (l < paper.L && l >= paper.L - 0.4) printN++;
    }
  }
  if (n === 0) return 0.2;
  const like = (paperN + 0.5 * printN) / n;
  return 0.2 + 0.55 * ramp(like, 0.3, 0.8) * ramp(endSupportVal, 0.25, 0.6);
}

export function endSupport(l: Line, start: Point, end: Point): number {
  if (!l.prefix) return 1;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy) || 1;
  const D = Math.max(8, Math.min(30, 0.2 * len));
  return Math.max(0, coverage(l, { x: end.x - (dx / len) * D, y: end.y - (dy / len) * D }, end));
}

export function paramOf(l: Line, p: Point): number {
  return -p.x * l.sin + p.y * l.cos - l.tMin;
}

export function coverage(l: Line, p: Point, q: Point): number {
  if (!l.prefix) return -1;
  let a = paramOf(l, p);
  let b = paramOf(l, q);
  if (a > b) [a, b] = [b, a];
  const lo = Math.max(0, Math.round(a));
  const hi = Math.min(l.len + 1, Math.round(b));
  if (hi - lo < 3) return 0;
  return (l.prefix[hi] - l.prefix[lo]) / (b - a);
}

export function continuation(l: Line, corner: Point, other: Point): number {
  if (!l.prefix) return 0;
  const dx = corner.x - other.x;
  const dy = corner.y - other.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const D = Math.max(10, Math.min(24, 0.15 * len));
  let a = paramOf(l, { x: corner.x + 6 * ux, y: corner.y + 6 * uy });
  let b = paramOf(l, { x: corner.x + (6 + D) * ux, y: corner.y + (6 + D) * uy });
  if (a > b) [a, b] = [b, a];
  if (a < 0) a = 0;
  if (b > l.len) b = l.len;
  if (b - a < 5) return 0;
  const lo = Math.round(a);
  const hi = Math.round(b);
  return (l.prefix[hi] - l.prefix[lo]) / (hi - lo);
}

export function cornerAngleDeg(prev: Point, p: Point, next: Point): number {
  const v1x = prev.x - p.x;
  const v1y = prev.y - p.y;
  const v2x = next.x - p.x;
  const v2y = next.y - p.y;
  const c = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) + 1e-9);
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

export function shapeTerm(pts: Point[]): number {
  let f = 1;
  for (let i = 0; i < 4; i++) {
    const a = cornerAngleDeg(pts[(i + 3) % 4], pts[i], pts[(i + 1) % 4]);
    const dev = Math.abs(a - 90);
    if (dev > 30) f = Math.min(f, Math.max(0.2, 1 - (dev - 30) / 30));
  }
  const s = [0, 1, 2, 3].map((i) => Math.hypot(pts[(i + 1) % 4].x - pts[i].x, pts[(i + 1) % 4].y - pts[i].y));
  for (let k = 0; k < 2; k++) {
    const a = s[k];
    const b = s[k + 2];
    const r = Math.max(a, b) / Math.max(1e-6, Math.min(a, b));
    if (r > 1.6) f = Math.min(f, Math.max(0.2, 1 - (r - 1.6) / 1.4));
  }
  const aspect = (s[0] + s[2]) / Math.max(1e-6, s[1] + s[3]);
  const ar = aspect >= 1 ? aspect : 1 / aspect;
  if (ar > 3.2) f = Math.min(f, Math.max(0.2, 1 - (ar - 3.2) / 2));
  return f;
}

export function convexArea(pts: Point[]): number {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-6) return 0;
    const s = z > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return 0;
  }
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

export function centroidOf(pts: Point[]): Point {
  return { x: (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4, y: (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4 };
}
