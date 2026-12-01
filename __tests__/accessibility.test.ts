import { describe, expect, it, jest, beforeEach } from '@jest/globals';

jest.mock('react-native', () => ({
  AccessibilityInfo: {
    announceForAccessibility: jest.fn(),
  },
  AppState: {
    currentState: 'active',
  },
}));

jest.mock('../src/components/AppLockOverlay', () => ({
  useAppLock: () => ({ isLocked: false, config: null, reload: async () => {} }),
}));

import { AccessibilityInfo } from 'react-native';
import { shouldAnnounce, announceForAccessibilitySafe } from '../src/utils/accessibility';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';

describe('Lock-guarded VoiceOver announcements (src/utils/accessibility.ts)', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  describe('shouldAnnounce (pure G1/G5 guard)', () => {
    it('returns false when app is locked even if active and message is valid', () => {
      expect(shouldAnnounce('Scan gespeichert', { isLocked: true, appState: 'active' })).toBe(false);
    });

    it('returns false when appState is not active (background, inactive, unknown)', () => {
      expect(shouldAnnounce('Scan gespeichert', { isLocked: false, appState: 'background' })).toBe(false);
      expect(shouldAnnounce('Scan gespeichert', { isLocked: false, appState: 'inactive' })).toBe(false);
      expect(shouldAnnounce('Scan gespeichert', { isLocked: false, appState: 'unknown' })).toBe(false);
    });

    it('returns false for empty or whitespace-only messages', () => {
      expect(shouldAnnounce('', { isLocked: false, appState: 'active' })).toBe(false);
      expect(shouldAnnounce('   \t\n ', { isLocked: false, appState: 'active' })).toBe(false);
    });

    it('returns true only when unlocked, active, and message is non-empty', () => {
      expect(shouldAnnounce('Scan gespeichert', { isLocked: false, appState: 'active' })).toBe(true);
      expect(shouldAnnounce('Export ready', { isLocked: false, appState: 'active' })).toBe(true);
    });
  });

  describe('announceForAccessibilitySafe', () => {
    it('does not call AccessibilityInfo.announceForAccessibility when locked', () => {
      const spy = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});

      const result = announceForAccessibilitySafe(de.accessibility.scanSaved, {
        isLocked: true,
        appState: 'active',
      });

      expect(result).toBe(false);
      expect(spy).not.toHaveBeenCalled();
    });

    it('does not call AccessibilityInfo.announceForAccessibility when app is not active', () => {
      const spy = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});

      expect(
        announceForAccessibilitySafe(de.accessibility.exportReady, {
          isLocked: false,
          appState: 'background',
        })
      ).toBe(false);
      expect(
        announceForAccessibilitySafe(de.accessibility.exportReady, {
          isLocked: false,
          appState: 'inactive',
        })
      ).toBe(false);
      expect(spy).not.toHaveBeenCalled();
    });

    it('calls AccessibilityInfo.announceForAccessibility with trimmed message when unlocked and active', () => {
      const spy = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});

      const result = announceForAccessibilitySafe(`  ${en.accessibility.documentsMerged}  `, {
        isLocked: false,
        appState: 'active',
      });

      expect(result).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(en.accessibility.documentsMerged);
    });

    it('swallows runtime errors from AccessibilityInfo without throwing', () => {
      jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {
        throw new Error('VoiceOver unavailable');
      });

      expect(() =>
        announceForAccessibilitySafe(de.accessibility.documentRestored, {
          isLocked: false,
          appState: 'active',
        })
      ).not.toThrow();
    });
  });

  it('uses generic localized status phrases without placeholders', () => {
    for (const val of Object.values(de.accessibility)) {
      expect(val.trim().length).toBeGreaterThan(0);
      expect(val).not.toMatch(/\{\{.*\}\}/);
    }
    for (const val of Object.values(en.accessibility)) {
      expect(val.trim().length).toBeGreaterThan(0);
      expect(val).not.toMatch(/\{\{.*\}\}/);
    }
  });
});
