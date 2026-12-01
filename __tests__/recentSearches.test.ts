import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  addRecentSearch,
  clearRecentSearches,
  loadRecentSearches,
  MAX_RECENT_SEARCHES,
  MAX_RECENT_SEARCHES_BYTES,
  mergeRecentSearches,
  normalizeSearchQuery,
  parseRecentSearches,
  RECENT_SEARCHES_KEY,
  utf8ByteLength,
} from '../src/utils/recentSearches';

type Entry = { value: string; options?: { keychainAccessible?: string } };
const mockStore = new Map<string, Entry>();
const mockState = { failReads: false, failWrites: false };

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  getItemAsync: async (key: string) => {
    if (mockState.failReads) throw new Error('Keychain read failed');
    return mockStore.get(key)?.value ?? null;
  },
  setItemAsync: async (key: string, value: string, options?: Entry['options']) => {
    if (mockState.failWrites) throw new Error('Keychain write failed');
    mockStore.set(key, { value, options });
  },
  deleteItemAsync: async (key: string) => {
    mockStore.delete(key);
  },
}));

describe('recentSearches', () => {
  let logSpy: ReturnType<typeof jest.spyOn>;
  let warnSpy: ReturnType<typeof jest.spyOn>;
  let errorSpy: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    mockStore.clear();
    mockState.failReads = false;
    mockState.failWrites = false;
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('normalizes whitespace and ignores empty queries', () => {
    expect(normalizeSearchQuery('  Rechnung   2026 \t ')).toBe('Rechnung 2026');
    expect(normalizeSearchQuery('   ')).toBe('');
  });

  it('computes UTF-8 byte length accurately for ASCII and multi-byte characters', () => {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('Müller')).toBe(7); // ü = 2 bytes
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('📄')).toBe(4);
  });

  it('deduplicates case-insensitively and moves recent query to front', () => {
    const merged = mergeRecentSearches(['Vertrag', 'Rechnung', 'Steuer'], 'rechnung');
    expect(merged).toEqual(['rechnung', 'Vertrag', 'Steuer']);
  });

  it('caps history at MAX_RECENT_SEARCHES (8)', () => {
    let list: string[] = [];
    for (let i = 1; i <= 12; i++) {
      list = mergeRecentSearches(list, `Query ${i}`);
    }
    expect(list).toHaveLength(MAX_RECENT_SEARCHES);
    expect(list[0]).toBe('Query 12');
    expect(list[7]).toBe('Query 5');
  });

  it('enforces <= 1024 UTF-8 bytes by dropping oldest entries', () => {
    const longA = 'ä'.repeat(150); // 300 UTF-8 bytes
    const longB = 'ö'.repeat(150);
    const longC = 'ü'.repeat(150);
    const longD = 'ß'.repeat(150);
    let list = mergeRecentSearches([], longA);
    list = mergeRecentSearches(list, longB);
    list = mergeRecentSearches(list, longC);
    list = mergeRecentSearches(list, longD);

    expect(utf8ByteLength(JSON.stringify(list))).toBeLessThanOrEqual(MAX_RECENT_SEARCHES_BYTES);
    expect(list[0]).toBe(longD);
    expect(list.length).toBeLessThan(4);
  });

  it('drops corrupted or non-array stored payloads safely', () => {
    expect(parseRecentSearches(null)).toEqual([]);
    expect(parseRecentSearches('{not-json')).toEqual([]);
    expect(parseRecentSearches('{"a":1}')).toEqual([]);
    expect(parseRecentSearches('["  ok ", 123, "", "OK"]')).toEqual(['ok']);
  });

  it('stores in SecureStore with AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY and clears cleanly', async () => {
    expect(await loadRecentSearches()).toEqual([]);

    const afterAdd = await addRecentSearch('  Geheimakte 42  ');
    expect(afterAdd).toEqual(['Geheimakte 42']);

    const entry = mockStore.get(RECENT_SEARCHES_KEY);
    expect(entry?.options?.keychainAccessible).toBe('afterFirstUnlockThisDeviceOnly');
    expect(await loadRecentSearches()).toEqual(['Geheimakte 42']);

    await clearRecentSearches();
    expect(await loadRecentSearches()).toEqual([]);
  });

  it('never logs search queries even when SecureStore fails (G1)', async () => {
    mockState.failReads = true;
    mockState.failWrites = true;
    await addRecentSearch('TopSecretQuery');
    await loadRecentSearches();
    await clearRecentSearches();

    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
