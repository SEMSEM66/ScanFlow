import { describe, expect, it } from '@jest/globals';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';

function collectLeafEntries(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      entries.set(path, value);
    } else if (value && typeof value === 'object') {
      for (const [subPath, subVal] of collectLeafEntries(value as Record<string, unknown>, path)) {
        entries.set(subPath, subVal);
      }
    }
  }
  return entries;
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{[a-zA-Z0-9_]+\}\}/g) ?? [];
  return [...new Set(matches)].sort();
}

describe('i18n parity (M0 foundation)', () => {
  const deEntries = collectLeafEntries(de as unknown as Record<string, unknown>);
  const enEntries = collectLeafEntries(en as unknown as Record<string, unknown>);

  it('has identical translation key paths in German (de.ts) and English (en.ts)', () => {
    const deKeys = [...deEntries.keys()].sort();
    const enKeys = [...enEntries.keys()].sort();
    expect(enKeys).toEqual(deKeys);
    expect(deKeys.length).toBeGreaterThan(200);
  });

  it('has non-empty strings for every translation key in both locales', () => {
    for (const [path, val] of deEntries) {
      expect({ path, locale: 'de', length: val.trim().length }).toEqual({
        path,
        locale: 'de',
        length: expect.any(Number),
      });
      expect(val.trim().length).toBeGreaterThan(0);
    }
    for (const [path, val] of enEntries) {
      expect(val.trim().length).toBeGreaterThan(0);
    }
  });

  it('preserves identical {{placeholder}} tokens across German and English strings', () => {
    for (const [path, deVal] of deEntries) {
      const enVal = enEntries.get(path) ?? '';
      expect({ path, placeholders: extractPlaceholders(enVal) }).toEqual({
        path,
        placeholders: extractPlaceholders(deVal),
      });
    }
  });

  describe('DACH Copy Quality, Natural Grammar & Factual Accuracy (DES-3 / QA-5)', () => {
    it('uses natural feminine grammar for PIN ("die PIN", "eine PIN", "falsche PIN") in German', () => {
      const masculinePinPattern = /\b(der|einen|dieser|falschen|aktuellen|neuen|diesen)\s+PIN\b/i;
      const violations: string[] = [];
      for (const [path, val] of deEntries) {
        if (masculinePinPattern.test(val)) {
          violations.push(`${path}: "${val}"`);
        }
      }
      expect(violations).toEqual([]);
    });

    it('follows DIN 5008 spacing before percent sign ("100 %") in German copy', () => {
      const violations: string[] = [];
      for (const [path, val] of deEntries) {
        if (val.includes('100%')) {
          violations.push(`${path}: "${val}"`);
        }
      }
      expect(violations).toEqual([]);
    });

    it('uses typographic ellipsis (…) in common.loading', () => {
      expect(de.common.loading).toContain('…');
      expect(en.common.loading).toContain('…');
    });

    it('accurately describes 30-day Trash retention in delete confirmations rather than permanent deletion', () => {
      expect(de.library.deleteConfirm).toContain('Zuletzt gelöscht');
      expect(de.library.deleteConfirm).toContain('30 Tagen');
      expect(de.library.deleteConfirm).not.toContain('unwiderruflich');

      expect(de.library.batchDeleteConfirm).toContain('Zuletzt gelöscht');
      expect(de.library.batchDeleteConfirm).toContain('30 Tagen');
      expect(de.library.batchDeleteConfirm).not.toContain('unwiderruflich');

      expect(en.library.deleteConfirm).toContain('Recently Deleted');
      expect(en.library.deleteConfirm).toContain('30 days');
      expect(en.library.deleteConfirm).not.toContain('permanently delete this document');

      expect(en.library.batchDeleteConfirm).toContain('Recently Deleted');
      expect(en.library.batchDeleteConfirm).toContain('30 days');
    });

    it('provides additive singular *One keys for accurate pluralization', () => {
      expect(de.library.batchDeleteTitleOne).toBe('1 Dokument löschen?');
      expect(en.library.batchDeleteTitleOne).toBe('Delete 1 Document?');
      expect(de.library.batchMoveTitleOne).toBe('1 Dokument verschieben');
      expect(en.library.batchMoveTitleOne).toBe('Move 1 Document');
      expect(de.scan.pagesCountOne).toBe('1 Seite');
      expect(en.scan.pagesCountOne).toBe('1 Page');
      expect(de.filters.managePagesOne).toBe('1 Seite verwalten');
      expect(en.filters.managePagesOne).toBe('Manage 1 Page');
      expect(de.backup.createFailed).toBeTruthy();
      expect(en.backup.createFailed).toBeTruthy();
    });
  });
});
