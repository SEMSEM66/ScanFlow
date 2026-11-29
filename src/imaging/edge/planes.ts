import type { RgbaImage } from '../types';

export const WORK_LONG_SIDE = 320;
export const MIN_EDGE = 0.012;
export const CHROMA_WEIGHT = 0.8;

export interface Plane {
  w: number;
  h: number;
  L: Float32Array;
  C: Float32Array;
  A: Float32Array;
  B: Float32Array;
}

export interface Edges {
  /** NMS magnitude (0 = no edge). */
  mag: Float32Array;
  /** Gradient orientation in degrees 0…179 (valid where mag > 0). */
  ang: Uint8Array;
  /** Indices of edge pixels. */
  idx: Int32Array;
  count: number;
}

/** Prepares luminance and chroma planes with 5-tap Gaussian blur. */
export function prepare(image: RgbaImage): Plane {
  const { width: W, height: H, data } = image;
  const f = Math.max(1, Math.round(Math.max(W, H) / WORK_LONG_SIDE));
  const w = Math.floor(W / f);
  const h = Math.floor(H / f);
  const L0 = new Float32Array(w * h);
  const C0 = new Float32Array(w * h);
  const A0 = new Float32Array(w * h);
  const B0 = new Float32Array(w * h);
  const inv = 1 / (255 * f * f);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let l = 0;
      let c = 0;
      let ra = 0;
      let rb = 0;
      for (let dy = 0; dy < f; dy++) {
        let j = ((y * f + dy) * W + x * f) * 4;
        for (let dx = 0; dx < f; dx++, j += 4) {
          const r = data[j];
          const g = data[j + 1];
          const b = data[j + 2];
          l += 0.299 * r + 0.587 * g + 0.114 * b;
          const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
          const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
          c += mx - mn;
          ra += r - g;
          rb += b - 0.5 * (r + g);
        }
      }
      const k = y * w + x;
      L0[k] = l * inv;
      C0[k] = c * inv;
      A0[k] = ra * inv;
      B0[k] = rb * inv;
    }
  }
  return { w, h, L: blur5(L0, w, h), C: blur5(C0, w, h), A: blur5(A0, w, h), B: blur5(B0, w, h) };
}

/** Separable [1 4 6 4 1]/16 blur with clamped borders. */
export function blur5(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x > 1 ? x - 2 : 0;
      const x1 = x > 0 ? x - 1 : 0;
      const x3 = x < w - 1 ? x + 1 : w - 1;
      const x4 = x < w - 2 ? x + 2 : w - 1;
      tmp[r + x] = (src[r + x0] + 4 * src[r + x1] + 6 * src[r + x] + 4 * src[r + x3] + src[r + x4]) * 0.0625;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = (y > 1 ? y - 2 : 0) * w;
    const y1 = (y > 0 ? y - 1 : 0) * w;
    const y3 = (y < h - 1 ? y + 1 : h - 1) * w;
    const y4 = (y < h - 2 ? y + 2 : h - 1) * w;
    const r = y * w;
    for (let x = 0; x < w; x++) {
      out[r + x] = (tmp[y0 + x] + 4 * tmp[y1 + x] + 6 * tmp[r + x] + 4 * tmp[y3 + x] + tmp[y4 + x]) * 0.0625;
    }
  }
  return out;
}

/** Computes Sobel gradients across L and chroma planes with non-maximum suppression. */
export function edgeMap(p: Plane): Edges {
  const { w, h, L, A, B } = p;
  const n = w * h;
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const m = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lx = (L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1]) * 0.125;
      const ly = (L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1]) * 0.125;
      const ax = (A[i - w + 1] + 2 * A[i + 1] + A[i + w + 1] - A[i - w - 1] - 2 * A[i - 1] - A[i + w - 1]) * 0.125 * CHROMA_WEIGHT;
      const ay = (A[i + w - 1] + 2 * A[i + w] + A[i + w + 1] - A[i - w - 1] - 2 * A[i - w] - A[i - w + 1]) * 0.125 * CHROMA_WEIGHT;
      const bx = (B[i - w + 1] + 2 * B[i + 1] + B[i + w + 1] - B[i - w - 1] - 2 * B[i - 1] - B[i + w - 1]) * 0.125 * CHROMA_WEIGHT;
      const by = (B[i + w - 1] + 2 * B[i + w] + B[i + w + 1] - B[i - w - 1] - 2 * B[i - w] - B[i - w + 1]) * 0.125 * CHROMA_WEIGHT;
      const ml = lx * lx + ly * ly;
      const ma = ax * ax + ay * ay;
      const mb = bx * bx + by * by;
      if (ml >= ma && ml >= mb) {
        gx[i] = lx;
        gy[i] = ly;
        m[i] = Math.sqrt(ml);
      } else if (ma >= mb) {
        gx[i] = ax;
        gy[i] = ay;
        m[i] = Math.sqrt(ma);
      } else {
        gx[i] = bx;
        gy[i] = by;
        m[i] = Math.sqrt(mb);
      }
    }
  }
  const mag = new Float32Array(n);
  const ang = new Uint8Array(n);
  const idx = new Int32Array(n);
  let count = 0;
  const T = 0.41421356;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = m[i];
      if (v < MIN_EDGE) continue;
      const ax = Math.abs(gx[i]);
      const ay = Math.abs(gy[i]);
      let a: number;
      let b: number;
      if (ay <= T * ax) {
        a = m[i - 1];
        b = m[i + 1];
      } else if (ax <= T * ay) {
        a = m[i - w];
        b = m[i + w];
      } else if (gx[i] * gy[i] > 0) {
        a = m[i - w - 1];
        b = m[i + w + 1];
      } else {
        a = m[i - w + 1];
        b = m[i + w - 1];
      }
      if (v < a || v <= b) continue;
      mag[i] = v;
      let deg = (Math.atan2(gy[i], gx[i]) * 180) / Math.PI;
      if (deg < 0) deg += 180;
      let d = Math.round(deg);
      if (d >= 180) d -= 180;
      ang[i] = d;
      idx[count++] = i;
    }
  }
  return { mag, ang, idx, count };
}
