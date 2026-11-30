import * as SecureStore from 'expo-secure-store';
import { toScannedCode, type ScannedCode } from '../tools/barcode';

export const CONFIG_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const HISTORY_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const LEGACY_HISTORY_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const QR_HISTORY_ENABLED_KEY = 'scanflow_qr_history_enabled';
export const QR_HISTORY_ITEMS_KEY = 'scanflow_qr_history_items';

/** Defensive caps to ensure Keychain payload stays well below 6144 bytes (6 KB). */
export const MAX_HISTORY_ITEMS = 12;
export const MAX_HISTORY_RAW_CHARS = 600;
export const MAX_HISTORY_TOTAL_BYTES = 6144;

export interface QrHistoryEntry {
  id: string;
  raw: string;
  type: string;
  scannedAt: number;
  code: ScannedCode;
}

interface StoredQrItem {
  id: string;
  raw: string;
  type: string;
  scannedAt: number;
}

/** Pure UTF-8 byte length calculation without external dependencies. */
export function utf8ByteLength(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/**
 * Manages the optional local QR/barcode scan history.
 * Privacy rule: OFF by default; turning it off or tapping "Clear" deletes all
 * stored entries immediately. Stored under WHEN_UNLOCKED_THIS_DEVICE_ONLY.
 */
class QrScannerService {
  async isHistoryEnabled(): Promise<boolean> {
    try {
      const val = await SecureStore.getItemAsync(QR_HISTORY_ENABLED_KEY, CONFIG_OPTS);
      if (val !== null) return val === 'true';
      const legacyVal = await SecureStore.getItemAsync(QR_HISTORY_ENABLED_KEY);
      return legacyVal === 'true';
    } catch {
      return false;
    }
  }

  async setHistoryEnabled(enabled: boolean): Promise<void> {
    try {
      await SecureStore.setItemAsync(QR_HISTORY_ENABLED_KEY, enabled ? 'true' : 'false', CONFIG_OPTS);
    } catch (err) {
      console.warn('[QrScannerService] Failed to set history enabled state:', err instanceof Error ? err.name : 'Error');
    }
    if (!enabled) {
      await this.clearHistory();
    }
  }

  async getHistory(): Promise<QrHistoryEntry[]> {
    try {
      const enabled = await this.isHistoryEnabled();
      if (!enabled) return [];

      let json = await SecureStore.getItemAsync(QR_HISTORY_ITEMS_KEY, HISTORY_OPTS);
      if (json === null) {
        // Fallback check: legacy storage with AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY or default opts
        const legacyJson =
          (await SecureStore.getItemAsync(QR_HISTORY_ITEMS_KEY, LEGACY_HISTORY_OPTS)) ??
          (await SecureStore.getItemAsync(QR_HISTORY_ITEMS_KEY));

        if (legacyJson) {
          json = legacyJson;
          // Migrate to WHEN_UNLOCKED_THIS_DEVICE_ONLY
          try {
            await SecureStore.deleteItemAsync(QR_HISTORY_ITEMS_KEY, LEGACY_HISTORY_OPTS);
            await SecureStore.deleteItemAsync(QR_HISTORY_ITEMS_KEY);
          } catch {
            // ignore cleanup errors
          }
          try {
            await SecureStore.setItemAsync(QR_HISTORY_ITEMS_KEY, json, HISTORY_OPTS);
          } catch (migrateErr) {
            console.warn('[QrScannerService] Failed to migrate QR history to WHEN_UNLOCKED:', migrateErr instanceof Error ? migrateErr.name : 'Error');
          }
        }
      }

      if (!json) return [];
      const parsed = JSON.parse(json) as StoredQrItem[];
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item) => ({
        id: item.id,
        raw: item.raw,
        type: item.type,
        scannedAt: item.scannedAt,
        code: toScannedCode(item.raw, item.type),
      }));
    } catch (err) {
      console.warn('[QrScannerService] Failed to read QR history:', err instanceof Error ? err.name : 'Error');
      return [];
    }
  }

  async recordScan(raw: string, type: string): Promise<void> {
    try {
      const enabled = await this.isHistoryEnabled();
      if (!enabled) return;

      const clippedRaw = Array.from(raw).slice(0, MAX_HISTORY_RAW_CHARS).join('');
      const existing = await this.getHistory();
      const filtered = existing.filter((e) => e.raw !== clippedRaw);

      const next: StoredQrItem[] = [
        {
          id: `qr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          raw: clippedRaw,
          type,
          scannedAt: Date.now(),
        },
        ...filtered.map((e) => ({
          id: e.id,
          raw: e.raw,
          type: e.type,
          scannedAt: e.scannedAt,
        })),
      ].slice(0, MAX_HISTORY_ITEMS);

      // Enforce strict byte budget (<= 6144 bytes)
      while (next.length > 1 && utf8ByteLength(JSON.stringify(next)) > MAX_HISTORY_TOTAL_BYTES) {
        next.pop();
      }
      if (next.length === 1 && utf8ByteLength(JSON.stringify(next)) > MAX_HISTORY_TOTAL_BYTES) {
        const single = next[0];
        let chars = Array.from(single.raw);
        while (chars.length > 0 && utf8ByteLength(JSON.stringify([{ ...single, raw: chars.join('') }])) > MAX_HISTORY_TOTAL_BYTES) {
          chars = chars.slice(0, Math.max(0, chars.length - 20));
        }
        next[0] = { ...single, raw: chars.join('') };
      }

      await SecureStore.setItemAsync(QR_HISTORY_ITEMS_KEY, JSON.stringify(next), HISTORY_OPTS);
    } catch (err) {
      console.warn('[QrScannerService] Failed to record scan history:', err instanceof Error ? err.name : 'Error');
    }
  }

  async clearHistory(): Promise<void> {
    try {
      await SecureStore.deleteItemAsync(QR_HISTORY_ITEMS_KEY, HISTORY_OPTS);
    } catch {
      // ignore
    }
    try {
      await SecureStore.deleteItemAsync(QR_HISTORY_ITEMS_KEY, LEGACY_HISTORY_OPTS);
    } catch {
      // ignore
    }
    try {
      await SecureStore.deleteItemAsync(QR_HISTORY_ITEMS_KEY);
    } catch {
      // ignore
    }
  }
}

export const qrScannerService = new QrScannerService();
