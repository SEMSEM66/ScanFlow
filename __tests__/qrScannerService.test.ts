import { beforeEach, describe, expect, it, jest } from '@jest/globals';

interface KeychainEntry {
  value: string;
  options?: unknown;
}

const mockStore = new Map<string, KeychainEntry>();

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'whenUnlockedThisDeviceOnly',
  getItemAsync: async (key: string, options?: unknown) => {
    const entry = mockStore.get(key);
    if (!entry) return null;
    const requestedAccessible = (options as { keychainAccessible?: unknown })?.keychainAccessible;
    const storedAccessible = (entry.options as { keychainAccessible?: unknown })?.keychainAccessible;
    if (requestedAccessible && storedAccessible && requestedAccessible !== storedAccessible) {
      return null;
    }
    return entry.value;
  },
  setItemAsync: async (key: string, value: string, options?: unknown) => {
    mockStore.set(key, { value, options });
  },
  deleteItemAsync: async (key: string) => {
    mockStore.delete(key);
  },
}));

import * as SecureStore from 'expo-secure-store';
import {
  HISTORY_OPTS,
  MAX_HISTORY_ITEMS,
  MAX_HISTORY_RAW_CHARS,
  MAX_HISTORY_TOTAL_BYTES,
  QR_HISTORY_ENABLED_KEY,
  QR_HISTORY_ITEMS_KEY,
  qrScannerService,
  utf8ByteLength,
} from '../src/services/QrScannerService';

describe('QrScannerService Keychain & History Caps', () => {
  beforeEach(() => {
    mockStore.clear();
    jest.clearAllMocks();
  });

  it('defaults isHistoryEnabled to false when nothing is in SecureStore', async () => {
    const enabled = await qrScannerService.isHistoryEnabled();
    expect(enabled).toBe(false);
  });

  it('enables and disables history, clearing history immediately on disable', async () => {
    await qrScannerService.setHistoryEnabled(true);
    expect(mockStore.get(QR_HISTORY_ENABLED_KEY)?.value).toBe('true');

    // Populate some history
    await qrScannerService.recordScan('https://example.com', 'qr');
    expect(mockStore.has(QR_HISTORY_ITEMS_KEY)).toBe(true);

    // Disable history -> should wipe items key
    await qrScannerService.setHistoryEnabled(false);
    expect(mockStore.get(QR_HISTORY_ENABLED_KEY)?.value).toBe('false');
    expect(mockStore.has(QR_HISTORY_ITEMS_KEY)).toBe(false);
  });

  it('does not record scans when history is disabled', async () => {
    mockStore.set(QR_HISTORY_ENABLED_KEY, { value: 'false' });
    await qrScannerService.recordScan('https://example.com', 'qr');
    expect(mockStore.has(QR_HISTORY_ITEMS_KEY)).toBe(false);
  });

  it('records scan under WHEN_UNLOCKED_THIS_DEVICE_ONLY when enabled', async () => {
    mockStore.set(QR_HISTORY_ENABLED_KEY, { value: 'true' });
    await qrScannerService.recordScan('https://example.com/test', 'qr');

    const entry = mockStore.get(QR_HISTORY_ITEMS_KEY);
    expect(entry).toBeDefined();
    expect(entry?.options).toEqual(HISTORY_OPTS);
    expect(entry?.value).toContain('https://example.com/test');
  });

  it('deduplicates existing scans and moves re-scanned item to front', async () => {
    mockStore.set(QR_HISTORY_ENABLED_KEY, { value: 'true' });
    const existing = [
      { id: '1', raw: 'https://old.com', type: 'qr', scannedAt: 1000 },
      { id: '2', raw: 'https://dup.com', type: 'qr', scannedAt: 2000 },
    ];
    mockStore.set(QR_HISTORY_ITEMS_KEY, { value: JSON.stringify(existing), options: HISTORY_OPTS });

    await qrScannerService.recordScan('https://dup.com', 'qr');

    const entry = mockStore.get(QR_HISTORY_ITEMS_KEY);
    expect(entry).toBeDefined();
    const parsed = JSON.parse(entry!.value);
    expect(parsed.length).toBe(2);
    expect(parsed[0].raw).toBe('https://dup.com');
    expect(parsed[1].raw).toBe('https://old.com');
  });

  it('enforces defensive item count (max 12) and character cap (600 chars)', async () => {
    mockStore.set(QR_HISTORY_ENABLED_KEY, { value: 'true' });
    const manyItems = Array.from({ length: 15 }, (_, i) => ({
      id: `id_${i}`,
      raw: `https://test${i}.com`,
      type: 'qr',
      scannedAt: 1000 + i,
    }));
    mockStore.set(QR_HISTORY_ITEMS_KEY, { value: JSON.stringify(manyItems), options: HISTORY_OPTS });

    const longPayload = 'x'.repeat(1000);
    await qrScannerService.recordScan(longPayload, 'qr');

    const entry = mockStore.get(QR_HISTORY_ITEMS_KEY);
    expect(entry).toBeDefined();
    const parsed = JSON.parse(entry!.value);
    expect(parsed.length).toBeLessThanOrEqual(MAX_HISTORY_ITEMS);
    expect(Array.from(parsed[0].raw).length).toBe(MAX_HISTORY_RAW_CHARS);
  });

  it('slices surrogate pairs safely without producing lone surrogates', async () => {
    mockStore.set(QR_HISTORY_ENABLED_KEY, { value: 'true' });
    const emojiPayload = 'a'.repeat(599) + '🔒' + 'b'.repeat(10);
    await qrScannerService.recordScan(emojiPayload, 'qr');

    const entry = mockStore.get(QR_HISTORY_ITEMS_KEY);
    expect(entry).toBeDefined();
    const parsed = JSON.parse(entry!.value);
    expect(Array.from(parsed[0].raw).length).toBe(MAX_HISTORY_RAW_CHARS);
    expect(parsed[0].raw.endsWith('🔒')).toBe(true);
  });

  it('enforces strict UTF-8 byte budget (<= 6144 bytes)', async () => {
    mockStore.set(QR_HISTORY_ENABLED_KEY, { value: 'true' });
    const bigRaw = 'ä'.repeat(250); // 500 bytes in UTF-8
    const bigItems = Array.from({ length: 12 }, (_, i) => ({
      id: `id_${i}`,
      raw: bigRaw,
      type: 'qr',
      scannedAt: 1000 + i,
    }));
    mockStore.set(QR_HISTORY_ITEMS_KEY, { value: JSON.stringify(bigItems), options: HISTORY_OPTS });

    await qrScannerService.recordScan('new_scan', 'qr');

    const entry = mockStore.get(QR_HISTORY_ITEMS_KEY);
    expect(entry).toBeDefined();
    const bytes = utf8ByteLength(entry!.value);
    expect(bytes).toBeLessThanOrEqual(MAX_HISTORY_TOTAL_BYTES);
  });

  it('seamlessly reads and migrates legacy history from AFTER_FIRST_UNLOCK to WHEN_UNLOCKED', async () => {
    mockStore.set(QR_HISTORY_ENABLED_KEY, { value: 'true' });
    const legacyItems = [
      { id: 'leg_1', raw: 'https://migrated.com', type: 'qr', scannedAt: 5000 },
    ];
    // Legacy storage without options or with AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
    mockStore.set(QR_HISTORY_ITEMS_KEY, {
      value: JSON.stringify(legacyItems),
      options: { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY },
    });

    const history = await qrScannerService.getHistory();
    expect(history.length).toBe(1);
    expect(history[0].raw).toBe('https://migrated.com');

    // Verified that it migrated the item to WHEN_UNLOCKED_THIS_DEVICE_ONLY
    const entry = mockStore.get(QR_HISTORY_ITEMS_KEY);
    expect(entry?.options).toEqual(HISTORY_OPTS);
  });
});
