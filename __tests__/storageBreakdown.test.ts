import { describe, expect, it } from '@jest/globals';
import {
  BACKUP_REMINDER_MAX_AGE_DAYS,
  BACKUP_REMINDER_MIN_DOCS,
  computeStorageBreakdown,
  daysSinceBackup,
  formatStorageBytes,
  needsBackupReminder,
} from '../src/utils/storageBreakdown';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('storageBreakdown', () => {
  describe('formatStorageBytes', () => {
    it('formats bytes, KB, MB, and GB with locale-appropriate decimal separator', () => {
      expect(formatStorageBytes(0, 'de')).toBe('0 B');
      expect(formatStorageBytes(512, 'de')).toBe('512 B');
      expect(formatStorageBytes(1536, 'de')).toBe('1,5 KB');
      expect(formatStorageBytes(1536, 'en')).toBe('1.5 KB');
      expect(formatStorageBytes(2.5 * 1024 * 1024, 'de')).toBe('2,5 MB');
      expect(formatStorageBytes(2.5 * 1024 * 1024, 'en')).toBe('2.5 MB');
      expect(formatStorageBytes(1.5 * 1024 * 1024 * 1024, 'de')).toBe('1,5 GB');
    });

    it('clamps negative, NaN, and Infinity values to 0 B', () => {
      expect(formatStorageBytes(-100)).toBe('0 B');
      expect(formatStorageBytes(Number.NaN)).toBe('0 B');
      expect(formatStorageBytes(Number.POSITIVE_INFINITY)).toBe('0 B');
    });
  });

  describe('computeStorageBreakdown', () => {
    it('returns zeros when all categories are 0 or invalid', () => {
      expect(
        computeStorageBreakdown({
          originalsBytes: 0,
          previewsAndCacheBytes: -50,
          trashBytes: Number.NaN,
        })
      ).toEqual({
        originalsBytes: 0,
        previewsAndCacheBytes: 0,
        trashBytes: 0,
        totalBytes: 0,
        percentages: { originals: 0, previewsAndCache: 0, trash: 0 },
      });
    });

    it('computes totalBytes and rounded percentage shares', () => {
      const result = computeStorageBreakdown({
        originalsBytes: 700,
        previewsAndCacheBytes: 200,
        trashBytes: 100,
      });
      expect(result.totalBytes).toBe(1000);
      expect(result.percentages).toEqual({
        originals: 70,
        previewsAndCache: 20,
        trash: 10,
      });
    });
  });

  describe('daysSinceBackup', () => {
    it('returns null when never backed up or invalid', () => {
      expect(daysSinceBackup(null, 1_000_000)).toBeNull();
      expect(daysSinceBackup(0, 1_000_000)).toBeNull();
      expect(daysSinceBackup(-10, 1_000_000)).toBeNull();
      expect(daysSinceBackup(Number.NaN, 1_000_000)).toBeNull();
    });

    it('returns 0 when timestamp is in the future or same day', () => {
      const now = 100 * DAY_MS;
      expect(daysSinceBackup(now + 5000, now)).toBe(0);
      expect(daysSinceBackup(now - 1000, now)).toBe(0);
    });

    it('returns whole elapsed days', () => {
      const now = 100 * DAY_MS;
      expect(daysSinceBackup(now - 15 * DAY_MS, now)).toBe(15);
    });
  });

  describe('needsBackupReminder', () => {
    const now = 1_800_000_000_000;

    it('returns false when docCount is below threshold (< 5)', () => {
      expect(needsBackupReminder(null, 0, now)).toBe(false);
      expect(needsBackupReminder(null, BACKUP_REMINDER_MIN_DOCS - 1, now)).toBe(false);
      expect(needsBackupReminder(null, Number.NaN, now)).toBe(false);
    });

    it('returns true when docCount >= 5 and never backed up', () => {
      expect(needsBackupReminder(null, BACKUP_REMINDER_MIN_DOCS, now)).toBe(true);
      expect(needsBackupReminder(0, 10, now)).toBe(true);
    });

    it('returns false when backup is within 30 days (inclusive)', () => {
      expect(needsBackupReminder(now - 5 * DAY_MS, 5, now)).toBe(false);
      expect(needsBackupReminder(now - BACKUP_REMINDER_MAX_AGE_DAYS * DAY_MS, 5, now)).toBe(false);
    });

    it('returns true when backup is strictly older than 30 days and docCount >= 5', () => {
      expect(needsBackupReminder(now - (BACKUP_REMINDER_MAX_AGE_DAYS * DAY_MS + 1), 5, now)).toBe(true);
      expect(needsBackupReminder(now - 45 * DAY_MS, 20, now)).toBe(true);
    });
  });
});
