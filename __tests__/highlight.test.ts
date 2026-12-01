import { describe, expect, it } from '@jest/globals';
import { findMatchingWordBoxes } from '../src/ocr/highlight';
import type { OcrBox, OcrLine, OcrWord } from '../src/ocr/types';

const box = (x: number, y = 0.1, w = 0.12, h = 0.03): OcrBox => ({ x, y, w, h });

const word = (text: string, x: number, y = 0.1): OcrWord => ({
  text,
  box: box(x, y),
});

const line = (words: OcrWord[], y = 0.1): OcrLine => ({
  text: words.map((w) => w.text).join(' '),
  confidence: 0.98,
  box: box(words[0]?.box.x ?? 0, y, 0.5, 0.04),
  words,
});

describe('findMatchingWordBoxes', () => {
  const sampleLines: OcrLine[] = [
    line([word('Rechnung:', 0.1, 0.1), word('Müller', 0.25, 0.1), word('GmbH', 0.4, 0.1)], 0.1),
    line([word('Hauptstraße', 0.1, 0.2), word('42,', 0.3, 0.2), word('München', 0.4, 0.2)], 0.2),
    line([word('ﬁnanzamt', 0.1, 0.3), word('Café', 0.3, 0.3)], 0.3),
  ];

  it('returns empty array for empty or whitespace-only queries', () => {
    expect(findMatchingWordBoxes(sampleLines, '')).toEqual([]);
    expect(findMatchingWordBoxes(sampleLines, '   \t\n  ')).toEqual([]);
    expect(findMatchingWordBoxes([], 'Rechnung')).toEqual([]);
  });

  it('matches case-insensitively and ignores trailing punctuation on OCR words', () => {
    const boxes = findMatchingWordBoxes(sampleLines, 'rechnung');
    expect(boxes).toEqual([box(0.1, 0.1)]);
  });

  it('folds diacritics (ü -> u, é -> e) and ligatures (ﬁ -> fi)', () => {
    expect(findMatchingWordBoxes(sampleLines, 'muller')).toEqual([box(0.25, 0.1)]);
    expect(findMatchingWordBoxes(sampleLines, 'MÜLLER')).toEqual([box(0.25, 0.1)]);
    expect(findMatchingWordBoxes(sampleLines, 'cafe')).toEqual([box(0.3, 0.3)]);
    expect(findMatchingWordBoxes(sampleLines, 'finanzamt')).toEqual([box(0.1, 0.3)]);
  });

  it('folds ß and ss identically', () => {
    expect(findMatchingWordBoxes(sampleLines, 'hauptstrasse')).toEqual([box(0.1, 0.2)]);
    expect(findMatchingWordBoxes(sampleLines, 'Hauptstraße')).toEqual([box(0.1, 0.2)]);
    expect(findMatchingWordBoxes(sampleLines, 'STRASSE')).toEqual([box(0.1, 0.2)]);
  });

  it('matches multi-word queries across all matching words', () => {
    const boxes = findMatchingWordBoxes(sampleLines, '  Müller   München ');
    expect(boxes).toEqual([box(0.25, 0.1), box(0.4, 0.2)]);
  });

  it('falls back to line.box when line.words is empty', () => {
    const lineOnly: OcrLine = {
      text: 'Kassenbon 2026',
      confidence: 0.9,
      box: box(0.1, 0.5, 0.6, 0.05),
      words: [],
    };
    expect(findMatchingWordBoxes([lineOnly], 'kassenbon')).toEqual([box(0.1, 0.5, 0.6, 0.05)]);
    expect(findMatchingWordBoxes([lineOnly], 'unrelated')).toEqual([]);
  });

  it('skips invalid/zero-sized boxes', () => {
    const badLine = line([
      { text: 'Valid', box: box(0.1, 0.1, 0.1, 0.03) },
      { text: 'Valid', box: { x: 0.2, y: 0.1, w: 0, h: 0.03 } },
      { text: 'Valid', box: { x: Number.NaN, y: 0.1, w: 0.1, h: 0.03 } },
    ]);
    expect(findMatchingWordBoxes([badLine], 'valid')).toEqual([box(0.1, 0.1, 0.1, 0.03)]);
  });
});
