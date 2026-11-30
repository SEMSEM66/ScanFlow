import { describe, expect, it } from '@jest/globals';
import {
  A3_PT,
  A4_PT,
  A5_PT,
  LETTER_PT,
  LEGAL_PT,
  MAX_SKIA_SURFACE_DIM,
  dpiForMaxLongSide,
  pagePixelSize,
  resolvePageSize,
  rotatedAspect,
} from '../src/imaging/pageFormat';

describe('pageFormat', () => {
  it('resolves standard formats in portrait and landscape', () => {
    // A5
    const a5Portrait = resolvePageSize('a5', 0.7047);
    expect(a5Portrait).toEqual({ widthPt: A5_PT.width, heightPt: A5_PT.height, standard: 'a5' });
    const a5Landscape = resolvePageSize('a5', 1.4189);
    expect(a5Landscape).toEqual({ widthPt: A5_PT.height, heightPt: A5_PT.width, standard: 'a5' });

    // A3
    const a3Portrait = resolvePageSize('a3', 0.7071);
    expect(a3Portrait).toEqual({ widthPt: A3_PT.width, heightPt: A3_PT.height, standard: 'a3' });
    const a3Landscape = resolvePageSize('a3', 1.4142);
    expect(a3Landscape).toEqual({ widthPt: A3_PT.height, heightPt: A3_PT.width, standard: 'a3' });

    // Legal
    const legalPortrait = resolvePageSize('legal', 612 / 1008);
    expect(legalPortrait).toEqual({ widthPt: LEGAL_PT.width, heightPt: LEGAL_PT.height, standard: 'legal' });
    const legalLandscape = resolvePageSize('legal', 1008 / 612);
    expect(legalLandscape).toEqual({ widthPt: LEGAL_PT.height, heightPt: LEGAL_PT.width, standard: 'legal' });

    // A4 & Letter
    expect(resolvePageSize('a4', 0.7071)).toEqual({ widthPt: A4_PT.width, heightPt: A4_PT.height, standard: 'a4' });
    expect(resolvePageSize('letter', 0.7727)).toEqual({ widthPt: LETTER_PT.width, heightPt: LETTER_PT.height, standard: 'letter' });
  });

  it('keeps auto mode behavior snapping to A4 / Letter only', () => {
    expect(resolvePageSize('auto', 0.7071).standard).toBe('a4');
    expect(resolvePageSize('auto', 0.7727).standard).toBe('letter');
    const custom = resolvePageSize('auto', 0.5);
    expect(custom.standard).toBeNull();
  });

  it('calculates rotated aspect correctly', () => {
    expect(rotatedAspect(0.75, 0)).toBeCloseTo(0.75);
    expect(rotatedAspect(0.75, 90)).toBeCloseTo(1 / 0.75);
    expect(rotatedAspect(0.75, 180)).toBeCloseTo(0.75);
    expect(rotatedAspect(0.75, 270)).toBeCloseTo(1 / 0.75);
  });

  it('clamps pixel sizes to MAX_SKIA_SURFACE_DIM to prevent GPU OOM on large formats', () => {
    // A3 at 300 dpi would be: 1190.55 / 72 * 300 = 4961 px, which exceeds 4096 px.
    const a3 = resolvePageSize('a3', 0.7071);
    const a3Px = pagePixelSize(a3, 300);
    expect(Math.max(a3Px.width, a3Px.height)).toBeLessThanOrEqual(MAX_SKIA_SURFACE_DIM);
    expect(a3Px.height).toBe(MAX_SKIA_SURFACE_DIM);
    expect(a3Px.width).toBe(Math.round((A3_PT.width / A3_PT.height) * MAX_SKIA_SURFACE_DIM));

    // A4 at 300 dpi is 2480 x 3508, which is under 4096 px and should not be clamped.
    const a4 = resolvePageSize('a4', 0.7071);
    const a4Px = pagePixelSize(a4, 300);
    expect(a4Px).toEqual({ width: 2480, height: 3508 });
  });

  it('calculates dpi for max long side', () => {
    const a4 = resolvePageSize('a4', 0.7071);
    const maxDpi = dpiForMaxLongSide(a4, 1200, 300);
    expect(maxDpi).toBeLessThan(300);
    expect(Math.round((A4_PT.height / 72) * maxDpi)).toBeLessThanOrEqual(1200);
  });
});
