import { normalizeForSearch } from './text';
import type { OcrBox, OcrLine } from './types';

/**
 * Pure OCR word-box matching for in-document search highlighting.
 * Zero React or Expo imports so it can be unit-tested directly in Node.
 */

function isValidBox(box: OcrBox): boolean {
  return (
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.w) &&
    Number.isFinite(box.h) &&
    box.w > 0 &&
    box.h > 0
  );
}

/**
 * Returns normalized (0..1) bounding boxes of all OCR words matching `query`.
 * Uses `normalizeForSearch` so diacritics, case, ligatures, and ß/ss fold
 * identically to library and page-text search.
 */
export function findMatchingWordBoxes(lines: readonly OcrLine[], query: string): OcrBox[] {
  const normalizedQuery = normalizeForSearch(query);
  if (!normalizedQuery) return [];

  const queryWords = normalizedQuery.split(' ').filter((w) => w.length > 0);
  if (queryWords.length === 0) return [];

  const boxes: OcrBox[] = [];
  for (const line of lines) {
    if (line.words.length > 0) {
      for (const word of line.words) {
        if (!isValidBox(word.box)) continue;
        const normalizedWord = normalizeForSearch(word.text);
        if (!normalizedWord) continue;
        if (queryWords.some((qw) => normalizedWord.includes(qw))) {
          boxes.push(word.box);
        }
      }
    } else if (isValidBox(line.box)) {
      const normalizedLine = normalizeForSearch(line.text);
      if (normalizedLine && queryWords.some((qw) => normalizedLine.includes(qw))) {
        boxes.push(line.box);
      }
    }
  }
  return boxes;
}
