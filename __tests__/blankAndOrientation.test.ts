import { describe, expect, it } from '@jest/globals';
import { analyzePageContent } from '../src/imaging/blankAndOrientation';

function makeBlankPage(width: number, height: number, value = 245): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = value;
    buf[i + 1] = value;
    buf[i + 2] = value;
    buf[i + 3] = 255;
  }
  return buf;
}

function fillRect(
  buf: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number
): void {
  const cx0 = Math.max(0, x0);
  const cy0 = Math.max(0, y0);
  const cx1 = Math.min(width, x1);
  const cy1 = Math.min(height, y1);
  for (let y = cy0; y < cy1; y++) {
    for (let x = cx0; x < cx1; x++) {
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
}

describe('analyzePageContent (IMG-5 blank & sideways detection)', () => {
  it('detects a uniform blank page', () => {
    const buf = makeBlankPage(120, 160, 248);
    const res = analyzePageContent(buf, 120, 160);
    expect(res.isLikelyBlank).toBe(true);
    expect(res.isLikelySideways).toBe(false);
    expect(res.inkFraction).toBeLessThan(0.0015);
  });

  it('ignores smooth illumination gradients on a blank page', () => {
    const w = 120;
    const h = 160;
    const buf = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = Math.round(180 + (65 * (x + y)) / (w + h));
        const idx = (y * w + x) * 4;
        buf[idx] = v;
        buf[idx + 1] = v;
        buf[idx + 2] = v;
        buf[idx + 3] = 255;
      }
    }
    const res = analyzePageContent(buf, w, h);
    expect(res.isLikelyBlank).toBe(true);
    expect(res.isLikelySideways).toBe(false);
  });

  it('ignores dark borders outside the inner 0.05..0.95 region', () => {
    const w = 120;
    const h = 160;
    const buf = makeBlankPage(w, h, 248);
    // Dark 3px border on all sides (< 5% margin)
    fillRect(buf, w, h, 0, 0, w, 3, 20, 20, 20);
    fillRect(buf, w, h, 0, h - 3, w, h, 20, 20, 20);
    fillRect(buf, w, h, 0, 0, 3, h, 20, 20, 20);
    fillRect(buf, w, h, w - 3, 0, w, h, 20, 20, 20);

    const res = analyzePageContent(buf, w, h);
    expect(res.isLikelyBlank).toBe(true);
  });

  it('treats a page with a colored stamp/logo as non-blank via chroma fraction', () => {
    const w = 120;
    const h = 160;
    const buf = makeBlankPage(w, h, 245);
    // Bright blue stamp (high luminance, high chroma)
    fillRect(buf, w, h, 40, 60, 70, 80, 90, 170, 245);

    const res = analyzePageContent(buf, w, h);
    expect(res.isLikelyBlank).toBe(false);
  });

  it('classifies horizontal text lines as upright (not sideways)', () => {
    const w = 120;
    const h = 160;
    const buf = makeBlankPage(w, h, 248);
    // Draw 10 horizontal text-like lines with clear inter-line spacing
    for (let line = 0; line < 10; line++) {
      const y = 20 + line * 12;
      fillRect(buf, w, h, 14, y, 104, y + 3, 25, 25, 25);
    }

    const res = analyzePageContent(buf, w, h);
    expect(res.isLikelyBlank).toBe(false);
    expect(res.isLikelySideways).toBe(false);
    expect(res.orientationRatio).toBeGreaterThan(1);
  });

  it('classifies vertical text lines (90-degree rotated page) as sideways', () => {
    const w = 160;
    const h = 120;
    const buf = makeBlankPage(w, h, 248);
    // Draw 10 vertical text-like columns with clear inter-line spacing
    for (let col = 0; col < 10; col++) {
      const x = 20 + col * 12;
      fillRect(buf, w, h, x, 14, x + 3, 104, 25, 25, 25);
    }

    const res = analyzePageContent(buf, w, h);
    expect(res.isLikelyBlank).toBe(false);
    expect(res.isLikelySideways).toBe(true);
    expect(res.orientationRatio).toBeLessThan(0.65);
  });

  it('handles tiny or invalid buffers safely', () => {
    const res = analyzePageContent(new Uint8Array(0), 2, 2);
    expect(res).toEqual({
      isLikelyBlank: true,
      isLikelySideways: false,
      inkFraction: 0,
      orientationRatio: 1,
    });
  });
});
