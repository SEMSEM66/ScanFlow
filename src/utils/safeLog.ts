/**
 * Safe logging utility for ScanFlow (SEC-1 / G1).
 *
 * Strips file:// URIs, POSIX/Windows filesystem paths, filenames, and base64
 * data URIs from logs to prevent leaking document titles, OCR contents, or
 * sandbox directory structures into iOS unified logs (syslog / Console.app).
 *
 * Outside __DEV__, raw error messages and stacks are suppressed entirely,
 * retaining only the error constructor name and error code (if present).
 */

declare const __DEV__: boolean | undefined;

export function isDevEnv(): boolean {
  if (typeof __DEV__ !== 'undefined') {
    return Boolean(__DEV__);
  }
  return process.env.NODE_ENV !== 'production' && (process.env.NODE_ENV as string) !== 'test-prod';
}

const DATA_URI_REGEX = /data:[^;]+;base64,[A-Za-z0-9+/=]+/gi;
const FILE_URI_REGEX = /file:\/\/\/[^\s'"`,;)]+|file:\/\/[^\s'"`,;)]+/gi;
const POSIX_PATH_REGEX = /(?:\/(?:var|Users|tmp|private|data|app|storage|Containers|Documents|Library|Caches|System|Applications)[^\s'"`,;)]*)/gi;
const WINDOWS_PATH_REGEX = /[A-Za-z]:\\[^\s'"`,;)]+/g;
const FILENAME_REGEX = /\b[a-zA-Z0-9_\u00C0-\u017F% -]+\.(?:pdf|jpe?g|png|heic|heif|webp|docx?|tiff?|txt|sqlite|db)\b/gi;

/**
 * Strips sensitive identifiers (file URIs, paths, filenames, base64 payloads)
 * from a string.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return input;
  let result = input;
  result = result.replace(DATA_URI_REGEX, '[data-uri]');
  result = result.replace(FILE_URI_REGEX, '[file-uri]');
  result = result.replace(POSIX_PATH_REGEX, '[path]');
  result = result.replace(WINDOWS_PATH_REGEX, '[path]');
  result = result.replace(FILENAME_REGEX, '[file]');
  return result;
}

/**
 * Formats an error safely:
 * - In dev mode, redacts sensitive paths/filenames from error.message.
 * - Outside dev mode, strips raw message/stack entirely, exposing only error name and code.
 */
export function formatSafeError(err: unknown): string {
  if (err === null || err === undefined) {
    return '';
  }

  const isDev = isDevEnv();

  if (err instanceof Error) {
    const errorName = err.name || 'Error';
    const code = (err as { code?: string | number }).code;
    const codeStr = code !== undefined ? ` [${code}]` : '';

    if (!isDev) {
      return `[${errorName}${codeStr}]`;
    }

    const safeMessage = redactSensitiveText(err.message || '');
    return `${errorName}${codeStr}: ${safeMessage}`;
  }

  if (typeof err === 'string') {
    return isDev ? redactSensitiveText(err) : '[redacted]';
  }

  if (typeof err === 'object') {
    const name = (err as { name?: string }).name;
    const code = (err as { code?: string | number }).code;
    if (name || code !== undefined) {
      const codeStr = code !== undefined ? ` [${code}]` : '';
      return `[${name || 'Error'}${codeStr}]`;
    }
  }

  return isDev ? redactSensitiveText(String(err)) : '[redacted]';
}

/**
 * Safe replacement for console.warn.
 */
export function safeWarn(message: string, error?: unknown): void {
  const cleanMsg = redactSensitiveText(message);
  if (error !== undefined) {
    const cleanErr = formatSafeError(error);
    console.warn(cleanMsg, cleanErr);
  } else {
    console.warn(cleanMsg);
  }
}

/**
 * Safe replacement for console.error.
 */
export function safeError(message: string, error?: unknown): void {
  const cleanMsg = redactSensitiveText(message);
  if (error !== undefined) {
    const cleanErr = formatSafeError(error);
    console.error(cleanMsg, cleanErr);
  } else {
    console.error(cleanMsg);
  }
}
