/**
 * Pure Sandbox Path-Guard & Traversal Defense (SEC-2 / SKEP-6 / SKEP-4).
 * Pure TypeScript, zero React/Expo imports.
 */

const CONTROL_CHARS_REGEX = /[\x00-\x1F\x7F]/;
const FORBIDDEN_ENCODED_REGEX = /%(?:2e|2f|5c|00)/i;
const DOUBLE_ENCODED_REGEX = /%25(?:2e|2f|5c|00|[0-9a-f]{2})/i;

/**
 * Strips ?query and #fragment from a URI or path.
 * Retains percent-encoded characters (like %23 for '#') in the path.
 */
export function stripUriQueryAndFragment(uri: string): string {
  if (!uri) return '';
  return uri.split('?')[0].split('#')[0];
}

/**
 * Checks if a string contains illegal characters:
 * - null bytes (\0)
 * - control characters (0x00-0x1F, 0x7F)
 * - backslashes (\)
 */
export function hasIllegalCharacters(str: string): boolean {
  if (!str) return false;
  if (CONTROL_CHARS_REGEX.test(str)) return true;
  if (str.includes('\\')) return true;
  return false;
}

/**
 * Validates path segments for path traversal or malicious encoding.
 * Returns false if traversal (.., %2e%2e), double encoding (%252e),
 * null bytes, or malformed percent sequences are present.
 * Allows valid UTF-8 percent-encoded filenames (e.g. Rechnung%20%2312%20(M%C3%A4rz).pdf).
 */
export function hasTraversalOrIllegalEncoding(rawPath: string): boolean {
  if (!rawPath) return true;
  if (hasIllegalCharacters(rawPath)) return true;

  // Check double encoding of traversal/control tokens
  if (DOUBLE_ENCODED_REGEX.test(rawPath)) return true;

  // Check percent-encoded dots, slashes, backslashes, nulls
  if (FORBIDDEN_ENCODED_REGEX.test(rawPath)) return true;

  // Check raw traversal
  if (
    rawPath.includes('/../') ||
    rawPath.endsWith('/..') ||
    rawPath.startsWith('../') ||
    rawPath === '..'
  ) {
    return true;
  }

  // Parse path segments
  const pathWithoutScheme = rawPath.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
  const segments = pathWithoutScheme.split('/');

  for (const seg of segments) {
    if (!seg) continue;
    if (seg === '.' || seg === '..') return true;

    // Decode segment safely
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      // Malformed URI encoding
      return true;
    }

    if (hasIllegalCharacters(decoded)) return true;
    if (
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\')
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Normalizes a URI or directory path for prefix comparison.
 * Ensures forward slashes and removes query/fragment.
 */
function normalizeForComparison(pathOrUri: string): string {
  const clean = stripUriQueryAndFragment(pathOrUri).replace(/\\/g, '/');
  return clean;
}

/**
 * Pure check whether childPath is strictly within parentDir.
 * Fails closed if parentDir is empty/missing, or if traversal is detected.
 */
export function isWithinDir(childPath: string, parentDir: string): boolean {
  if (!childPath || !parentDir) return false;
  if (hasTraversalOrIllegalEncoding(childPath)) return false;
  if (hasTraversalOrIllegalEncoding(parentDir)) return false;

  const child = normalizeForComparison(childPath);
  let parent = normalizeForComparison(parentDir);
  if (!parent.endsWith('/')) {
    parent += '/';
  }

  // Handle file:// vs non-file:// prefix alignment
  const childHasScheme = child.startsWith('file://');
  const parentHasScheme = parent.startsWith('file://');

  let c = child;
  let p = parent;
  if (childHasScheme && !parentHasScheme) {
    c = child.slice('file://'.length);
  } else if (!childHasScheme && parentHasScheme) {
    p = parent.slice('file://'.length);
  }

  // Must strictly start with parent and have additional path segment
  if (!c.startsWith(p) || c.length <= p.length) {
    return false;
  }

  // Remainder segment check
  const remainder = c.slice(p.length);
  if (hasTraversalOrIllegalEncoding(remainder)) {
    return false;
  }

  return true;
}

function isAbsoluteOrFileUri(p: string): boolean {
  return p.startsWith('file://') || p.startsWith('/');
}

/**
 * Checks whether a path lives safely within app storage (Documents/scanflow/).
 * Prevents traversal into Documents/SQLite/scanflow.db or other app sandbox files.
 * Fails closed on relative paths lacking a root `/` or `file://` scheme.
 */
export function isSafeStoredPath(uriOrPath: string, baseDir?: string): boolean {
  if (!uriOrPath) return false;
  const clean = stripUriQueryAndFragment(uriOrPath);
  if (!isAbsoluteOrFileUri(clean)) return false;
  if (hasTraversalOrIllegalEncoding(clean)) return false;

  if (baseDir !== undefined) {
    if (!baseDir || !isAbsoluteOrFileUri(baseDir)) return false;
    if (!isWithinDir(clean, baseDir)) return false;
  }

  // Require canonical prefix containing "/scanflow/"
  const norm = clean.replace(/\\/g, '/');
  // Disallow access to SQLite database directory even if baseDir was misconfigured
  if (
    norm.includes('/SQLite/') ||
    norm.endsWith('/SQLite') ||
    norm.includes('scanflow.db')
  ) {
    return false;
  }

  return norm.includes('/scanflow/');
}

/**
 * Checks whether a path lives safely within Caches/ directory.
 * Fails closed on relative paths lacking a root `/` or `file://` scheme.
 */
export function isSafeCachePath(uriOrPath: string, cacheDir?: string): boolean {
  if (!uriOrPath) return false;
  const clean = stripUriQueryAndFragment(uriOrPath);
  if (!isAbsoluteOrFileUri(clean)) return false;
  if (hasTraversalOrIllegalEncoding(clean)) return false;

  if (cacheDir !== undefined) {
    if (!cacheDir || !isAbsoluteOrFileUri(cacheDir)) return false;
    return isWithinDir(clean, cacheDir);
  }

  const norm = clean.replace(/\\/g, '/');
  return (
    norm.includes('/Caches/') ||
    norm.includes('/Library/Caches/') ||
    norm.includes('/cache/')
  );
}

/**
 * Checks whether an incoming file:// URL (e.g. from Files picker or "Open in ScanFlow")
 * is safe to import.
 * Must start with file://, contain no traversal / %2e%2e / #fragment / control chars,
 * and be located within Documents/Inbox/ or Caches/.
 */
export function isSafeIncomingFileUrl(
  uri: string,
  docDir?: string,
  cacheDir?: string
): boolean {
  if (!uri || !uri.startsWith('file://')) return false;

  const clean = stripUriQueryAndFragment(uri);
  if (hasTraversalOrIllegalEncoding(uri)) return false; // Check raw uri too for # or ? injection
  if (hasTraversalOrIllegalEncoding(clean)) return false;

  const norm = clean.replace(/\\/g, '/');

  // If docDir/cacheDir are provided, test against them
  if (docDir) {
    let inboxDir = docDir.replace(/\\/g, '/');
    if (!inboxDir.endsWith('/')) inboxDir += '/';
    inboxDir += 'Inbox/';
    if (isWithinDir(norm, inboxDir)) return true;
  }
  if (cacheDir) {
    if (isWithinDir(norm, cacheDir)) return true;
  }

  // Fallback canonical directory patterns
  const inInbox = norm.includes('/Documents/Inbox/');
  const inCache =
    norm.includes('/Caches/') ||
    norm.includes('/Library/Caches/') ||
    norm.includes('/cache/');

  return inInbox || inCache;
}
