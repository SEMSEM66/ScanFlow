import { BG_LONG_SIDE, BG_PARAMS } from './background';
import { luminance, rankFilter } from './raster';

/**
 * Pure blank-page and sideways-orientation analysis on a de-warped RGBA page.
 * Non-destructive hint only (G3): never deletes or rotates pages automatically.
 * Zero React / Expo imports so it runs identically in Node tests.
 */

export interface PageContentAnalysis {
  isLikelyBlank: boolean;
  isLikelySideways: boolean;
  inkFraction: number;
  orientationRatio: number;
}

const BLANK_INK_THRESHOLD = 0.0015;
const BLANK_CHROMA_THRESHOLD = 0.002;
const SIDEWAYS_RATIO_THRESHOLD = 0.65;
const INNER_MIN = 0.05;
const INNER_MAX = 0.95;

function downsampleRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  maxLongSide: number
): { data: Uint8Array | Uint8ClampedArray; width: number; height: number } {
  const longSide = Math.max(width, height);
  if (longSide <= maxLongSide) {
    return { data: rgba, width, height };
  }
  const scale = maxLongSide / longSide;
  const dstW = Math.max(8, Math.round(width * scale));
  const dstH = Math.max(8, Math.round(height * scale));
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(height - 1, Math.floor((y * height) / dstH));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(width - 1, Math.floor((x * width) / dstW));
      const srcIdx = (sy * width + sx) * 4;
      const dstIdx = (y * dstW + x) * 4;
      out[dstIdx] = rgba[srcIdx];
      out[dstIdx + 1] = rgba[srcIdx + 1];
      out[dstIdx + 2] = rgba[srcIdx + 2];
      out[dstIdx + 3] = rgba[srcIdx + 3];
    }
  }
  return { data: out, width: dstW, height: dstH };
}

function variance(values: Float64Array): number {
  const n = values.length;
  if (n <= 1) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    sq += d * d;
  }
  return sq / n;
}

/**
 * Analyzes the inner `0.05..0.95` region of an RGBA page buffer for blankness
 * (low dark-ink and low chroma fraction relative to local paper illumination)
 * and sideways orientation (vertical vs horizontal ink projection variance).
 */
export function analyzePageContent(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): PageContentAnalysis {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return { isLikelyBlank: true, isLikelySideways: false, inkFraction: 0, orientationRatio: 1 };
  }

  const small = downsampleRgba(rgba, width, height, BG_LONG_SIDE);
  const w = small.width;
  const h = small.height;
  const data = small.data;

  const lum = luminance(data, w, h);
  const radius = Math.max(2, Math.min(BG_PARAMS.paperWindow, Math.round(Math.min(w, h) * 0.06)));
  const localPaper = rankFilter(lum, w, h, radius, 'max');

  const x0 = Math.max(0, Math.floor(w * INNER_MIN));
  const x1 = Math.min(w, Math.ceil(w * INNER_MAX));
  const y0 = Math.max(0, Math.floor(h * INNER_MIN));
  const y1 = Math.min(h, Math.ceil(h * INNER_MAX));
  const innerW = Math.max(1, x1 - x0);
  const innerH = Math.max(1, y1 - y0);
  const innerPixels = innerW * innerH;

  const rowInk = new Float64Array(innerH);
  const colInk = new Float64Array(innerW);

  let inkCount = 0;
  let chromaCount = 0;

  for (let y = y0; y < y1; y++) {
    const ry = y - y0;
    for (let x = x0; x < x1; x++) {
      const idx = y * w + x;
      const p = idx * 4;
      const r = data[p] / 255;
      const g = data[p + 1] / 255;
      const b = data[p + 2] / 255;

      const paper = localPaper[idx];
      const l = lum[idx];
      const isDarkInk = l < 0.78 * paper && paper - l > 0.08;

      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const chroma = (mx - mn) / Math.max(mx, 1e-3);
      const isChroma = chroma > 0.18 && mx - mn > 0.05;

      if (isDarkInk) {
        inkCount++;
        rowInk[ry] += 1;
        colInk[x - x0] += 1;
      }
      if (isChroma) {
        chromaCount++;
      }
    }
  }

  const inkFraction = inkCount / innerPixels;
  const chromaFraction = chromaCount / innerPixels;
  const isLikelyBlank = inkFraction < BLANK_INK_THRESHOLD && chromaFraction < BLANK_CHROMA_THRESHOLD;

  if (isLikelyBlank || inkFraction < BLANK_INK_THRESHOLD) {
    return {
      isLikelyBlank,
      isLikelySideways: false,
      inkFraction,
      orientationRatio: 1,
    };
  }

  for (let r = 0; r < innerH; r++) rowInk[r] /= innerW;
  for (let c = 0; c < innerW; c++) colInk[c] /= innerH;

  const varRow = variance(rowInk);
  const varCol = variance(colInk);
  const orientationRatio = varCol > 1e-12 ? varRow / varCol : varRow > 1e-12 ? 10 : 1;
  const isLikelySideways = orientationRatio < SIDEWAYS_RATIO_THRESHOLD;

  return {
    isLikelyBlank: false,
    isLikelySideways,
    inkFraction,
    orientationRatio,
  };
}
