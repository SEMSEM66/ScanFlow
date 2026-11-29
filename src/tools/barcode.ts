/**
 * Classification of scanned QR / barcode payloads (Werkzeuge → QR-Scanner).
 *
 * Pure TypeScript, unit-tested in `__tests__/barcode.test.ts`.
 * Safety rule: nothing is ever opened automatically. The UI shows the full
 * value and asks before opening a link (only http/https, mailto and tel are
 * offered as "openable" at all).
 */
import { looksLikeEpc, parseEpc, type EpcParseError, type EpcPayment } from './epc';

export interface WifiConfig {
  ssid: string;
  password: string | null;
  security: 'WPA' | 'WEP' | 'nopass' | string;
  hidden: boolean;
}

export type UrlSecurityWarning =
  | 'user_info'
  | 'backslash_authority'
  | 'insecure_http'
  | 'ip_host'
  | 'homograph_phishing'
  | 'bidi_override'
  | 'control_characters';

export type PayloadSecurityWarning = 'bidi_override' | 'control_characters';

export interface UrlBarcodeContent {
  kind: 'url';
  url: string;
  host: string;
  displayHost: string;
  warnings: UrlSecurityWarning[];
  isPureLatinIdn: boolean;
}

export type BarcodeContent =
  | UrlBarcodeContent
  | { kind: 'email'; address: string; url: string; warnings?: PayloadSecurityWarning[] }
  | { kind: 'phone'; number: string; url: string; warnings?: PayloadSecurityWarning[] }
  | { kind: 'wifi'; wifi: WifiConfig; warnings?: PayloadSecurityWarning[] }
  | { kind: 'epc'; payment: EpcPayment }
  | { kind: 'epc_invalid'; error: EpcParseError }
  | { kind: 'text'; text: string; warnings?: PayloadSecurityWarning[] };

export interface ScannedCode {
  /** Raw value exactly as scanned. */
  raw: string;
  /** Symbology as reported by the camera (qr, ean13, code128 …). */
  type: string;
  content: BarcodeContent;
  payloadWarnings?: PayloadSecurityWarning[];
}

/** Hard cap for what we keep in memory / history (very long codes are truncated for display only). */
export const MAX_RAW_LENGTH = 4096;

export const BIDI_REGEX = /[\u202A-\u202E\u2066-\u2069]/;
export const C0_C1_CONTROL_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
export const ALL_CONTROL_REGEX = /[\u0000-\u001F\u007F-\u009F]/;

const CYRILLIC_OR_GREEK_REGEX = /[\u0400-\u04FF\u0500-\u052F\u2DE0-\u2DFF\uA640-\uA69F\u0370-\u03FF\u1F00-\u1FFF]/;
const LATIN_LETTER_REGEX = /^[a-zA-Z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF]$/;
const NON_ASCII_LATIN_REGEX = /[\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF]/;

export function stripBidiAndControls(s: string, allowWhitespace = true): string {
  const re = allowWhitespace ? C0_C1_CONTROL_REGEX : ALL_CONTROL_REGEX;
  return s.replace(/[\u202A-\u202E\u2066-\u2069]/g, '').replace(new RegExp(re.source, 'g'), '');
}

function adaptBias(delta: number, numpoints: number, firsttime: boolean): number {
  let d = firsttime ? Math.floor(delta / 700) : Math.floor(delta / 2);
  d += Math.floor(d / numpoints);
  let k = 0;
  while (d > ((36 - 1) * 26) / 2) {
    d = Math.floor(d / (36 - 1));
    k += 36;
  }
  return k + Math.floor(((36 - 1 + 1) * d) / (d + 38));
}

export function decodePunycodeLabel(input: string): string {
  if (!input.toLowerCase().startsWith('xn--')) return input;
  const str = input.slice(4).toLowerCase();
  let n = 128;
  let i = 0;
  let bias = 72;
  const output: number[] = [];
  const delim = str.lastIndexOf('-');
  let pos = 0;
  if (delim > 0) {
    for (let k = 0; k < delim; k++) {
      const code = str.charCodeAt(k);
      if (code >= 0x80) return input;
      output.push(code);
    }
    pos = delim + 1;
  }
  while (pos < str.length) {
    const oldi = i;
    let w = 1;
    let k = 36;
    while (true) {
      if (pos >= str.length) return input;
      const c = str.charCodeAt(pos++);
      const digit = c >= 97 && c <= 122 ? c - 97 : c >= 48 && c <= 57 ? c - 22 : 36;
      if (digit >= 36) return input;
      i += digit * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < t) break;
      w *= 36 - t;
      k += 36;
    }
    const outLen = output.length + 1;
    bias = adaptBias(i - oldi, outLen, oldi === 0);
    n += Math.floor(i / outLen);
    i %= outLen;
    output.splice(i, 0, n);
    i++;
  }
  return String.fromCodePoint(...output);
}

export function decodeDomain(host: string): string {
  return host
    .split('.')
    .map((label) => decodePunycodeLabel(label))
    .join('.');
}

export function isPureLatinDomain(decodedHost: string): boolean {
  if (!NON_ASCII_LATIN_REGEX.test(decodedHost)) return false;
  for (const ch of decodedHost) {
    if (ch === '.' || ch === '-' || (ch >= '0' && ch <= '9')) continue;
    if (!LATIN_LETTER_REGEX.test(ch)) return false;
  }
  return true;
}

export function isHomographPhishing(decodedHost: string): boolean {
  if (CYRILLIC_OR_GREEK_REGEX.test(decodedHost)) return true;
  for (const ch of decodedHost) {
    if (ch === '.' || ch === '-' || (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) continue;
    if (!LATIN_LETTER_REGEX.test(ch)) return true;
  }
  return false;
}

export function isIpAddressHost(host: string): boolean {
  if (host.startsWith('[') && host.endsWith(']')) return true;
  if ((host.match(/:/g) || []).length >= 2) return true;
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const octets = [Number(ipv4Match[1]), Number(ipv4Match[2]), Number(ipv4Match[3]), Number(ipv4Match[4])];
    if (octets.every((o) => o >= 0 && o <= 255)) return true;
  }
  if (/^\d{1,10}$/.test(host)) {
    const num = Number(host);
    if (!isNaN(num) && num >= 0 && num <= 4294967295) return true;
  }
  if (/^0x[0-9a-f]{1,8}$/i.test(host)) return true;
  return false;
}

/** Unescapes `\;`, `\,`, `\:`, `\\` and `\"` in WIFI: fields. */
function unescapeWifi(v: string): string {
  return v.replace(/\\([\\;,:"])/g, '$1');
}

/** Parses `WIFI:T:WPA;S:MyNet;P:secret;H:false;;` (field order is free). */
export function parseWifi(raw: string): WifiConfig | null {
  if (!/^WIFI:/i.test(raw)) return null;
  const body = raw.slice(5);
  const fields: Record<string, string> = {};
  let key = '';
  let value = '';
  let readingKey = true;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && i + 1 < body.length) {
      if (readingKey) key += ch + body[i + 1];
      else value += ch + body[i + 1];
      i++;
      continue;
    }
    if (readingKey && ch === ':') {
      readingKey = false;
      continue;
    }
    if (!readingKey && ch === ';') {
      if (key) fields[key.toUpperCase()] = unescapeWifi(value);
      key = '';
      value = '';
      readingKey = true;
      continue;
    }
    if (readingKey) key += ch;
    else value += ch;
  }
  if (!readingKey && key) fields[key.toUpperCase()] = unescapeWifi(value);
  const rawSsid = fields.S;
  if (!rawSsid) return null;
  const ssid = stripBidiAndControls(rawSsid);
  return {
    ssid,
    password: fields.P && fields.P.length > 0 ? stripBidiAndControls(fields.P) : null,
    security: fields.T && fields.T.length > 0 ? stripBidiAndControls(fields.T) : 'nopass',
    hidden: (fields.H ?? '').toLowerCase() === 'true',
  };
}

/**
 * Host of an http(s) URL without relying on the URL global (Hermes compatible).
 * Stops authority parsing at backslash `\` so `https://evil.example\@sparkasse.de`
 * extracts `evil.example`.
 */
export function urlHost(url: string): string | null {
  const m = /^https?:\/\/([^/?#\\\s]+)/i.exec(url);
  if (!m) return null;
  const authority = m[1];
  const at = authority.lastIndexOf('@');
  const hostPort = at >= 0 ? authority.slice(at + 1) : authority;
  const host = hostPort.replace(/:\d+$/, '').toLowerCase();
  return host.length > 0 ? host : null;
}

/** True when the URL authority context contains a backslash. */
export function urlHasBackslashAuthority(url: string): boolean {
  return /^https?:\/\/[^/?#\s]*\\/i.test(url);
}

/** True when the URL embeds credentials ("https://bank.de@evil.example") – shown as a warning. */
export function urlHasUserInfo(url: string): boolean {
  const m = /^https?:\/\/([^/?#\\\s]+)/i.exec(url);
  return !!m && m[1].includes('@');
}

/** Evaluates all security risks on an http(s) URL. */
export function urlSecurityWarnings(url: string): UrlSecurityWarning[] {
  const warnings: UrlSecurityWarning[] = [];
  if (url.toLowerCase().startsWith('http://')) {
    warnings.push('insecure_http');
  }
  if (urlHasBackslashAuthority(url)) {
    warnings.push('backslash_authority');
  }
  if (urlHasUserInfo(url)) {
    warnings.push('user_info');
  }
  const host = urlHost(url);
  if (host) {
    if (isIpAddressHost(host)) {
      warnings.push('ip_host');
    }
    const decoded = decodeDomain(host);
    if (isHomographPhishing(decoded)) {
      warnings.push('homograph_phishing');
    }
  }
  if (BIDI_REGEX.test(url)) {
    warnings.push('bidi_override');
  }
  if (ALL_CONTROL_REGEX.test(url)) {
    warnings.push('control_characters');
  }
  return warnings;
}

export function inspectUrlSecurity(url: string): {
  host: string | null;
  displayHost: string | null;
  warnings: UrlSecurityWarning[];
  isPureLatinIdn: boolean;
} {
  const host = urlHost(url);
  const decoded = host ? decodeDomain(host) : null;
  const isPureLatin = decoded ? isPureLatinDomain(decoded) : false;
  const warnings = urlSecurityWarnings(url);
  return {
    host,
    displayHost: decoded,
    warnings,
    isPureLatinIdn: isPureLatin,
  };
}

export function classifyBarcode(raw: string): BarcodeContent {
  const value = raw.trim();
  if (looksLikeEpc(raw)) {
    const res = parseEpc(raw);
    return res.ok ? { kind: 'epc', payment: res.payment } : { kind: 'epc_invalid', error: res.error };
  }
  if (/^https?:\/\/\S+$/i.test(value)) {
    const inspected = inspectUrlSecurity(value);
    if (inspected.host) {
      return {
        kind: 'url',
        url: value,
        host: inspected.host,
        displayHost: inspected.displayHost ?? inspected.host,
        warnings: inspected.warnings,
        isPureLatinIdn: inspected.isPureLatinIdn,
      };
    }
  }
  const mail = /^mailto:([^?\s]+@[^?\s]+)/i.exec(value);
  if (mail) {
    const rawAddr = decodeSafe(mail[1]);
    const address = stripBidiAndControls(rawAddr);
    const warnings: PayloadSecurityWarning[] = [];
    if (BIDI_REGEX.test(value)) warnings.push('bidi_override');
    if (ALL_CONTROL_REGEX.test(value)) warnings.push('control_characters');
    return { kind: 'email', address, url: value, warnings: warnings.length > 0 ? warnings : undefined };
  }
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(value)) {
    const address = stripBidiAndControls(value);
    const warnings: PayloadSecurityWarning[] = [];
    if (BIDI_REGEX.test(value)) warnings.push('bidi_override');
    if (ALL_CONTROL_REGEX.test(value)) warnings.push('control_characters');
    return { kind: 'email', address, url: `mailto:${address}`, warnings: warnings.length > 0 ? warnings : undefined };
  }
  const tel = /^tel:([+\d][\d\s()./-]{2,})$/i.exec(value);
  if (tel) {
    const number = stripBidiAndControls(tel[1]).replace(/[^\d+]/g, '');
    const warnings: PayloadSecurityWarning[] = [];
    if (BIDI_REGEX.test(value)) warnings.push('bidi_override');
    if (ALL_CONTROL_REGEX.test(value)) warnings.push('control_characters');
    return { kind: 'phone', number, url: `tel:${number}`, warnings: warnings.length > 0 ? warnings : undefined };
  }
  const wifi = parseWifi(value);
  if (wifi) {
    const warnings: PayloadSecurityWarning[] = [];
    if (BIDI_REGEX.test(value)) warnings.push('bidi_override');
    if (ALL_CONTROL_REGEX.test(value)) warnings.push('control_characters');
    return { kind: 'wifi', wifi, warnings: warnings.length > 0 ? warnings : undefined };
  }
  const textWarnings: PayloadSecurityWarning[] = [];
  if (BIDI_REGEX.test(value)) textWarnings.push('bidi_override');
  if (C0_C1_CONTROL_REGEX.test(value)) textWarnings.push('control_characters');
  return {
    kind: 'text',
    text: stripBidiAndControls(value),
    warnings: textWarnings.length > 0 ? textWarnings : undefined,
  };
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Normalizes a symbology name reported by expo-camera ("org.iso.QRCode", "qr", 256 …). */
export function normalizeBarcodeType(type: unknown): string {
  const t = String(type ?? '').toLowerCase();
  if (t.includes('qr')) return 'qr';
  if (t.includes('ean13') || t.includes('ean-13')) return 'ean13';
  if (t.includes('ean8') || t.includes('ean-8')) return 'ean8';
  if (t.includes('upc_e') || t.includes('upce')) return 'upc_e';
  if (t.includes('upc')) return 'upc_a';
  if (t.includes('code128')) return 'code128';
  if (t.includes('code39')) return 'code39';
  if (t.includes('code93')) return 'code93';
  if (t.includes('datamatrix')) return 'datamatrix';
  if (t.includes('pdf417')) return 'pdf417';
  if (t.includes('aztec')) return 'aztec';
  if (t.includes('itf')) return 'itf14';
  if (t.includes('codabar')) return 'codabar';
  return t.length > 0 ? t : 'unknown';
}

export function toScannedCode(raw: string, type: unknown): ScannedCode {
  const clipped = raw.length > MAX_RAW_LENGTH ? raw.slice(0, MAX_RAW_LENGTH) : raw;
  const payloadWarnings: PayloadSecurityWarning[] = [];
  if (BIDI_REGEX.test(clipped)) payloadWarnings.push('bidi_override');
  if (C0_C1_CONTROL_REGEX.test(clipped)) payloadWarnings.push('control_characters');

  return {
    raw: clipped,
    type: normalizeBarcodeType(type),
    content: classifyBarcode(clipped),
    payloadWarnings: payloadWarnings.length > 0 ? payloadWarnings : undefined,
  };
}
