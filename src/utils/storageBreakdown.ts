/**
 * Pure storage breakdown & backup reminder helpers (no React / Expo imports).
 */

export const BACKUP_REMINDER_MIN_DOCS = 5;
export const BACKUP_REMINDER_MAX_AGE_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface StorageBreakdownInput {
  originalsBytes: number;
  previewsAndCacheBytes: number;
  trashBytes: number;
}

export interface StorageBreakdown {
  originalsBytes: number;
  previewsAndCacheBytes: number;
  trashBytes: number;
  totalBytes: number;
  percentages: {
    originals: number;
    previewsAndCache: number;
    trash: number;
  };
}

function sanitizeBytes(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Formats byte counts into a compact human-readable string (B, KB, MB, GB).
 * Uses comma decimal separator for German ('de') and dot for English ('en').
 */
export function formatStorageBytes(bytes: number, locale: 'de' | 'en' = 'de'): string {
  const safe = sanitizeBytes(bytes);
  const sep = locale === 'de' ? ',' : '.';
  const fmt = (val: number) => val.toFixed(1).replace('.', sep);

  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${fmt(safe / 1024)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${fmt(safe / (1024 * 1024))} MB`;
  return `${fmt(safe / (1024 * 1024 * 1024))} GB`;
}

/**
 * Computes sanitized storage breakdown and percentage shares.
 */
export function computeStorageBreakdown(input: StorageBreakdownInput): StorageBreakdown {
  const originalsBytes = sanitizeBytes(input.originalsBytes);
  const previewsAndCacheBytes = sanitizeBytes(input.previewsAndCacheBytes);
  const trashBytes = sanitizeBytes(input.trashBytes);
  const totalBytes = originalsBytes + previewsAndCacheBytes + trashBytes;

  if (totalBytes === 0) {
    return {
      originalsBytes: 0,
      previewsAndCacheBytes: 0,
      trashBytes: 0,
      totalBytes: 0,
      percentages: { originals: 0, previewsAndCache: 0, trash: 0 },
    };
  }

  return {
    originalsBytes,
    previewsAndCacheBytes,
    trashBytes,
    totalBytes,
    percentages: {
      originals: Math.round((originalsBytes / totalBytes) * 100),
      previewsAndCache: Math.round((previewsAndCacheBytes / totalBytes) * 100),
      trash: Math.round((trashBytes / totalBytes) * 100),
    },
  };
}

/**
 * Returns whole days elapsed since `lastBackupAt`, or `null` if never backed up / invalid.
 */
export function daysSinceBackup(lastBackupAt: number | null, now: number = Date.now()): number | null {
  if (lastBackupAt === null || !Number.isFinite(lastBackupAt) || lastBackupAt <= 0) {
    return null;
  }
  const diff = now - lastBackupAt;
  if (diff <= 0) return 0;
  return Math.floor(diff / MS_PER_DAY);
}

/**
 * Returns true when the user has >= 5 documents and either has never created a backup
 * or the last backup is strictly older than 30 days.
 */
export function needsBackupReminder(
  lastBackupAt: number | null,
  docCount: number,
  now: number = Date.now()
): boolean {
  if (!Number.isFinite(docCount) || docCount < BACKUP_REMINDER_MIN_DOCS) {
    return false;
  }
  if (lastBackupAt === null || !Number.isFinite(lastBackupAt) || lastBackupAt <= 0) {
    return true;
  }
  return now - lastBackupAt > BACKUP_REMINDER_MAX_AGE_DAYS * MS_PER_DAY;
}
