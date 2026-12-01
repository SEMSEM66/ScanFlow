import * as SecureStore from 'expo-secure-store';

/**
 * Local recent search history stored in iOS Keychain via SecureStore
 * (WHEN_UNLOCKED_THIS_DEVICE_ONLY).
 *
 * Privacy (G1): Search queries may reflect sensitive document contents and are
 * never logged. Storage is bounded to at most 8 queries and 1024 UTF-8 bytes.
 */

export const RECENT_SEARCHES_KEY = 'scanflow_recent_searches';
export const MAX_RECENT_SEARCHES = 8;
export const MAX_RECENT_SEARCHES_BYTES = 1024;

const STORAGE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const LEGACY_STORAGE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** Collapses internal whitespace and trims ends. */
export function normalizeSearchQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ');
}

/** Exact UTF-8 byte length of a string (safe across Node and Hermes). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      // Surrogate pair -> 4 UTF-8 bytes
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function enforceBounds(queries: readonly string[]): string[] {
  const result = queries.slice(0, MAX_RECENT_SEARCHES);
  while (result.length > 0 && utf8ByteLength(JSON.stringify(result)) > MAX_RECENT_SEARCHES_BYTES) {
    result.pop();
  }
  return result;
}

/** Pure merge: prepends normalized query, deduplicates case-insensitively, enforces caps. */
export function mergeRecentSearches(existing: readonly string[], rawQuery: string): string[] {
  const normalized = normalizeSearchQuery(rawQuery);
  if (!normalized) return enforceBounds(existing);

  const lower = normalized.toLowerCase();
  const deduped = [normalized];
  for (const item of existing) {
    const clean = normalizeSearchQuery(item);
    if (clean && clean.toLowerCase() !== lower) {
      deduped.push(clean);
    }
  }
  return enforceBounds(deduped);
}

/** Parses stored JSON payload safely without throwing or logging. */
export function parseRecentSearches(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'string') continue;
      const clean = normalizeSearchQuery(entry);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return enforceBounds(out);
  } catch {
    return [];
  }
}

export async function loadRecentSearches(): Promise<string[]> {
  try {
    let raw = await SecureStore.getItemAsync(RECENT_SEARCHES_KEY, STORAGE_OPTS);
    if (raw === null) {
      raw = await SecureStore.getItemAsync(RECENT_SEARCHES_KEY, LEGACY_STORAGE_OPTS);
    }
    return parseRecentSearches(raw);
  } catch {
    return [];
  }
}

export async function addRecentSearch(query: string): Promise<string[]> {
  const normalized = normalizeSearchQuery(query);
  const current = await loadRecentSearches();
  if (!normalized) return current;

  const next = mergeRecentSearches(current, normalized);
  try {
    await SecureStore.setItemAsync(RECENT_SEARCHES_KEY, JSON.stringify(next), STORAGE_OPTS);
  } catch {
    // Ignore storage failures silently; never log query text.
  }
  return next;
}

export async function clearRecentSearches(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(RECENT_SEARCHES_KEY, STORAGE_OPTS);
  } catch {
    // Ignore storage failures silently.
  }
  try {
    await SecureStore.deleteItemAsync(RECENT_SEARCHES_KEY, LEGACY_STORAGE_OPTS);
  } catch {
    // Ignore storage failures silently.
  }
}
