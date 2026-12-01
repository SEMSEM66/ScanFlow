import { describe, expect, it } from '@jest/globals';
import { looksProportionallySpaced, redactOcrLines } from '../src/ocr/redaction';
import type { OcrLine } from '../src/ocr/types';
import type { PageAnnotation } from '../src/imaging/annotations';

describe('OCR Redaction (pure logic, SAT)', () => {
  const line1: OcrLine = {
    text: 'IBAN DE89 3704 0044 0532 0130 00',
    confidence: 0.98,
    box: { x: 0.1, y: 0.2, w: 0.8, h: 0.03 },
    words: [
      { text: 'IBAN', box: { x: 0.1, y: 0.2, w: 0.08, h: 0.03 } },
      { text: 'DE89', box: { x: 0.2, y: 0.2, w: 0.08, h: 0.03 } },
      { text: '3704', box: { x: 0.3, y: 0.2, w: 0.08, h: 0.03 } },
      { text: '0044', box: { x: 0.4, y: 0.2, w: 0.08, h: 0.03 } },
      { text: '0532', box: { x: 0.5, y: 0.2, w: 0.08, h: 0.03 } },
      { text: '0130', box: { x: 0.6, y: 0.2, w: 0.08, h: 0.03 } },
      { text: '00', box: { x: 0.7, y: 0.2, w: 0.04, h: 0.03 } },
    ],
  };

  const line2: OcrLine = {
    text: 'Rechnungsbetrag 150,00 EUR',
    confidence: 0.95,
    box: { x: 0.1, y: 0.3, w: 0.6, h: 0.03 },
    words: [
      { text: 'Rechnungsbetrag', box: { x: 0.1, y: 0.3, w: 0.3, h: 0.03 } },
      { text: '150,00', box: { x: 0.45, y: 0.3, w: 0.12, h: 0.03 } },
      { text: 'EUR', box: { x: 0.6, y: 0.3, w: 0.08, h: 0.03 } },
    ],
  };

  it('preserves lines when no annotations are provided', () => {
    const res = redactOcrLines([line1, line2], undefined);
    expect(res).toHaveLength(2);
    expect(res[0].text).toBe(line1.text);
    expect(res[1].text).toBe(line2.text);
  });

  it('ignores non-redaction annotations (signatures, highlighters)', () => {
    const ann: PageAnnotation = {
      id: 'a1',
      type: 'highlighter',
      x: 0.15,
      y: 0.18,
      width: 0.5,
      height: 0.08,
      rotation: 0,
      color: '#FFDF00',
      opacity: 0.38,
    };
    const res = redactOcrLines([line1, line2], [ann]);
    expect(res).toHaveLength(2);
    expect(res[0].text).toBe(line1.text);
  });

  it('removes redacted words and recomputes line text & bounding box', () => {
    // Redact from x=0.29 to 0.75 (covering 3704 to 00, leaving DE89 safe at 0.20-0.28 with 0.004 pad)
    const redaction: PageAnnotation = {
      id: 'red1',
      type: 'redaction',
      x: 0.29,
      y: 0.19,
      width: 0.5,
      height: 0.05,
      rotation: 0,
      color: '#000000',
      opacity: 1,
    };

    const res = redactOcrLines([line1, line2], [redaction]);
    expect(res).toHaveLength(2);

    // Only 'IBAN DE89' should survive
    expect(res[0].text).toBe('IBAN DE89');
    expect(res[0].words.map((w) => w.text)).toEqual(['IBAN', 'DE89']);
    expect(res[0].box.x).toBe(0.1);
    expect(res[0].box.w).toBe(0.18); // 0.1 to 0.28

    // Line 2 is completely unredacted
    expect(res[1].text).toBe(line2.text);
  });

  it('drops line completely if all words are redacted', () => {
    const redaction: PageAnnotation = {
      id: 'red_full',
      type: 'redaction',
      x: 0.05,
      y: 0.18,
      width: 0.8,
      height: 0.06,
      rotation: 0,
      color: '#000000',
      opacity: 1,
    };

    const res = redactOcrLines([line1, line2], [redaction]);
    expect(res).toHaveLength(1);
    expect(res[0].text).toBe(line2.text);
  });

  it('handles rotated redaction annotations via Separating Axis Theorem (SAT)', () => {
    // Redaction placed right on line2 words '150,00' and 'EUR' rotated by 25 degrees
    const rotatedRedaction: PageAnnotation = {
      id: 'red_rot',
      type: 'redaction',
      x: 0.44,
      y: 0.28,
      width: 0.26,
      height: 0.06,
      rotation: 25,
      color: '#000000',
      opacity: 1,
    };

    const res = redactOcrLines([line2], [rotatedRedaction]);
    expect(res).toHaveLength(1);
    expect(res[0].text).toBe('Rechnungsbetrag');
    expect(res[0].words).toHaveLength(1);
    expect(res[0].words[0].text).toBe('Rechnungsbetrag');
  });

  it('detects proportionally spaced lines and applies wider horizontal pad', () => {
    // Construct a line that uses proportional character count fallback
    const tokens = ['Hello', 'World', 'Test'];
    const lengths = tokens.map((t) => t.length);
    const total = lengths.reduce((a, b) => a + b, 0) + 2;
    const lineBox = { x: 0.1, y: 0.5, w: 0.6, h: 0.04 };
    let pos = 0;
    const words = tokens.map((t, i) => {
      const b = {
        x: Math.round((lineBox.x + (pos / total) * lineBox.w) * 10000) / 10000,
        y: lineBox.y,
        w: Math.round(((lengths[i] / total) * lineBox.w) * 10000) / 10000,
        h: lineBox.h,
      };
      pos += lengths[i] + 1;
      return { text: t, box: b };
    });

    const propLine: OcrLine = {
      text: 'Hello World Test',
      confidence: 0.9,
      box: lineBox,
      words,
    };

    expect(looksProportionallySpaced(propLine)).toBe(true);

    // Place a redaction that just barely borders 'World' with gap < 0.012
    const worldBox = words[1].box;
    const redactionNear: PageAnnotation = {
      id: 'near',
      type: 'redaction',
      x: worldBox.x + worldBox.w + 0.006, // within 0.012 pad!
      y: worldBox.y,
      width: 0.2,
      height: 0.04,
      rotation: 0,
      color: '#000000',
      opacity: 1,
    };

    const res = redactOcrLines([propLine], [redactionNear]);
    // 'Test' is directly covered by the redaction box;
    // 'World' is within the 0.012 proportional pad, so it is scrubbed for safety!
    expect(res).toHaveLength(1);
    expect(res[0].text).toBe('Hello');
  });
});
