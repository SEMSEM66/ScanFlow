import type { Edges } from './planes';

export const VOTE_SPREAD = 4; // degrees
export const ORIENT_TOL = 12; // degrees, support check
export const MAX_LINES = 44;
export const PER_BUCKET = 6;
export const BUCKET_DEG = 6;
export const HOUGH_SAT = 0.025;

export interface Line {
  theta: number; // radians
  cos: number;
  sin: number;
  rho: number;
  /** Range of t within the image frame (p(t) = (ρ cos − t sin, ρ sin + t cos)). */
  tMin: number;
  len: number;
  /** Cumulative edge support along the line: prefix[s] = sum_{k=0}^{s-1} hit[k]. */
  prefix: Int32Array | null;
  votes: number;
}

export const COS = new Float32Array(180);
export const SIN = new Float32Array(180);
for (let t = 0; t < 180; t++) {
  COS[t] = Math.cos((t * Math.PI) / 180);
  SIN[t] = Math.sin((t * Math.PI) / 180);
}

export function angDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % 180;
  if (d > 90) d = 180 - d;
  return d;
}

export function makeLine(theta: number, rho: number, w: number, h: number, votes: number): Line | null {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  // parametric: p(t) = (ρ cos − t sin, ρ sin + t cos); clip t to the image
  let t0 = -Infinity;
  let t1 = Infinity;
  const clip = (p0: number, dp: number, lo: number, hi: number) => {
    if (Math.abs(dp) < 1e-9) {
      if (p0 < lo || p0 > hi) {
        t0 = Infinity;
        t1 = -Infinity;
      }
      return;
    }
    let a = (lo - p0) / dp;
    let b = (hi - p0) / dp;
    if (a > b) [a, b] = [b, a];
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
  };
  clip(rho * cos, -sin, 0, w - 1);
  clip(rho * sin, cos, 0, h - 1);
  if (!(t1 - t0 >= 4)) return null;
  return { theta, cos, sin, rho, tMin: t0, len: Math.floor(t1 - t0), prefix: null, votes };
}

/** Total-least-squares refinement + support profile of a Hough line. */
export function refineLine(e: Edges, w: number, h: number, tDeg: number, rho: number, votes: number): Line | null {
  let line = makeLine((tDeg * Math.PI) / 180, rho, w, h, votes);
  if (!line) return null;
  // collect supporting edge pixels within ±2 px
  let sw = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  const { mag, ang } = e;
  const thetaDeg = tDeg;
  for (let s = 0; s <= line.len; s++) {
    const t = line.tMin + s;
    const px = line.rho * line.cos - t * line.sin;
    const py = line.rho * line.sin + t * line.cos;
    for (let o = -2; o <= 2; o++) {
      const x = Math.round(px + o * line.cos);
      const y = Math.round(py + o * line.sin);
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const i = y * w + x;
      const m = mag[i];
      if (m <= 0 || angDiff(ang[i], thetaDeg) > ORIENT_TOL) continue;
      const wt = m;
      sw += wt;
      sx += wt * x;
      sy += wt * y;
      sxx += wt * x * x;
      syy += wt * y * y;
      sxy += wt * x * y;
    }
  }
  if (sw > 0) {
    const mx = sx / sw;
    const my = sy / sw;
    const cxx = sxx / sw - mx * mx;
    const cyy = syy / sw - my * my;
    const cxy = sxy / sw - mx * my;
    // direction of largest variance → line direction; normal is perpendicular
    const dirAngle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    let nTheta = dirAngle + Math.PI / 2;
    while (nTheta < 0) nTheta += Math.PI;
    while (nTheta >= Math.PI) nTheta -= Math.PI;
    const nRho = mx * Math.cos(nTheta) + my * Math.sin(nTheta);
    const dTheta = angDiff((nTheta * 180) / Math.PI, thetaDeg);
    // same line in (θ, ρ) or its flipped representation
    const sameRho =
      Math.abs(nTheta - line.theta) < Math.PI / 2 ? Math.abs(nRho - rho) : Math.abs(-nRho - rho);
    if (dTheta < 2.5 && sameRho < 2) {
      const refined = makeLine(nTheta, nRho, w, h, votes);
      if (refined) line = refined;
    }
  }
  // support profile: 1 where an edge with matching orientation is within ±1 px
  const lineDeg = (line.theta * 180) / Math.PI;
  const prefix = new Int32Array(line.len + 2);
  for (let s = 0; s <= line.len; s++) {
    const t = line.tMin + s;
    const px = line.rho * line.cos - t * line.sin;
    const py = line.rho * line.sin + t * line.cos;
    let hit = 0;
    for (let o = -1; o <= 1 && !hit; o++) {
      const x = Math.round(px + o * line.cos);
      const y = Math.round(py + o * line.sin);
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const i = y * w + x;
      if (mag[i] > 0 && angDiff(ang[i], lineDeg) <= ORIENT_TOL) hit = 1;
    }
    prefix[s + 1] = prefix[s] + hit;
  }
  line.prefix = prefix;
  return line;
}

export function addBorderLines(lines: Line[], w: number, h: number): void {
  const add = (theta: number, rho: number) => {
    const l = makeLine(theta, rho, w, h, 0);
    if (l) lines.push(l);
  };
  add(Math.PI / 2, 0); // top
  add(Math.PI / 2, h - 1); // bottom
  add(0, 0); // left
  add(0, w - 1); // right
}

export function houghLines(e: Edges, w: number, h: number): Line[] {
  const R = Math.ceil(Math.hypot(w, h));
  const NR = 2 * R + 1;
  const acc = new Float32Array(180 * NR);
  const { mag, ang, idx, count } = e;
  for (let k = 0; k < count; k++) {
    const i = idx[k];
    const x = i % w;
    const y = (i - x) / w;
    const wgt = mag[i] >= HOUGH_SAT ? 1 : mag[i] / HOUGH_SAT;
    const c = ang[i];
    for (let d = -VOTE_SPREAD; d <= VOTE_SPREAD; d++) {
      let t = c + d;
      if (t < 0) t += 180;
      else if (t >= 180) t -= 180;
      const r = Math.round(x * COS[t] + y * SIN[t]) + R;
      acc[t * NR + r] += wgt * (1 - Math.abs(d) / (VOTE_SPREAD + 2));
    }
  }
  const minVotes = 0.07 * Math.min(w, h);
  const peaks: { t: number; r: number; v: number }[] = [];
  for (let t = 0; t < 180; t++) {
    const row = t * NR;
    for (let r = 0; r < NR; r++) {
      const v = acc[row + r];
      if (v < minVotes) continue;
      let isMax = true;
      for (let dt = -2; dt <= 2 && isMax; dt++) {
        let tt = t + dt;
        let flip = false;
        if (tt < 0) {
          tt += 180;
          flip = true;
        } else if (tt >= 180) {
          tt -= 180;
          flip = true;
        }
        for (let dr = -3; dr <= 3; dr++) {
          if (dt === 0 && dr === 0) continue;
          let rr = r + dr;
          if (flip) rr = NR - 1 - rr;
          if (rr < 0 || rr >= NR) continue;
          const o = acc[tt * NR + rr];
          if (o > v || (o === v && (dt < 0 || (dt === 0 && dr < 0)))) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) peaks.push({ t, r, v });
    }
  }
  peaks.sort((a, b) => b.v - a.v);

  // Diversity: at most PER_BUCKET strongest lines per orientation bucket, plus
  // the outermost lines of each bucket (page borders are usually outermost).
  const buckets = new Map<number, { t: number; r: number; v: number }[]>();
  for (const p of peaks) {
    const b = Math.floor(p.t / BUCKET_DEG);
    const list = buckets.get(b);
    if (list) list.push(p);
    else buckets.set(b, [p]);
  }
  const chosen: { t: number; r: number; v: number }[] = [];
  const near = (a: { t: number; r: number }, b: { t: number; r: number }) => {
    const dt = angDiff(a.t, b.t);
    if (dt > 3) return false;
    const ra = a.r - R;
    let rb = b.r - R;
    if (Math.abs(a.t - b.t) > 90) rb = -rb;
    return Math.abs(ra - rb) <= 5;
  };
  const tryAdd = (p: { t: number; r: number; v: number }) => {
    if (chosen.length >= MAX_LINES) return;
    for (const c of chosen) if (near(c, p)) return;
    chosen.push(p);
  };
  buckets.forEach((list) => {
    let added = 0;
    for (const p of list) {
      if (added >= PER_BUCKET) break;
      const before = chosen.length;
      tryAdd(p);
      if (chosen.length > before) added++;
    }
    // outermost (signed distance from image centre) strong-enough lines
    const cx = w / 2;
    const cy = h / 2;
    let minP: { t: number; r: number; v: number } | null = null;
    let maxP: { t: number; r: number; v: number } | null = null;
    let minD = Infinity;
    let maxD = -Infinity;
    const ref = list[0].t;
    for (const p of list) {
      if (p.v < 1.6 * minVotes) continue;
      let d = p.r - R - (cx * COS[p.t] + cy * SIN[p.t]);
      if (Math.abs(p.t - ref) > 90) d = -d;
      if (d < minD) {
        minD = d;
        minP = p;
      }
      if (d > maxD) {
        maxD = d;
        maxP = p;
      }
    }
    if (minP) tryAdd(minP);
    if (maxP) tryAdd(maxP);
  });

  const lines: Line[] = [];
  for (const p of chosen) {
    const line = refineLine(e, w, h, p.t, p.r - R, p.v);
    if (line) lines.push(line);
  }
  return lines;
}
