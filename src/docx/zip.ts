/**
 * Minimal, pure-TypeScript ZIP archive writer (Store / method 0, UTF-8 file
 * names) for building OpenXML (.docx) packages without native dependencies.
 * Runs identically in React Native (Hermes / Expo Go / IPA) and in Node tests.
 */

export interface ZipEntryInput {
  /** Path inside the archive using forward slashes (e.g. "word/document.xml"). */
  name: string;
  /** UTF-8 string or raw bytes. */
  data: string | Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** Standard IEEE 802.3 CRC-32 checksum. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Encodes a JavaScript string as UTF-8 bytes without relying on Node Buffer. */
export function utf8Encode(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CHUNK_SIZE = 16383; // Divisible by 3 -> 21,844 base64 chars per chunk (safe for Function.apply)

const B64_ENCODE_LUT = (() => {
  const lut = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    lut[i] = B64_CHARS.charCodeAt(i);
  }
  return lut;
})();

// -1 = invalid, -2 = ASCII whitespace (\r, \n, ' ', \t), -3 = padding ('='), 0..63 = sextet
const B64_DECODE_LUT = (() => {
  const lut = new Int16Array(256);
  lut.fill(-1);
  for (let i = 0; i < 64; i++) {
    lut[B64_CHARS.charCodeAt(i)] = i;
  }
  lut[9] = -2; // \t
  lut[10] = -2; // \n
  lut[13] = -2; // \r
  lut[32] = -2; // ' '
  lut[61] = -3; // '='
  return lut;
})();

/** Encodes bytes as standard base64 string (for expo-file-system writeAsStringAsync). */
export function uint8ToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return '';

  const chunks: string[] = [];
  const fullEnd = len - (len % 3);
  const maxOutChunk = (CHUNK_SIZE / 3) * 4;
  const buf = new Uint8Array(Math.min(maxOutChunk, ((fullEnd / 3) | 0) * 4 + 4));

  let i = 0;
  while (i < fullEnd) {
    const chunkEnd = Math.min(fullEnd, i + CHUNK_SIZE);
    let outIdx = 0;
    while (i < chunkEnd) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      buf[outIdx++] = B64_ENCODE_LUT[(n >> 18) & 63];
      buf[outIdx++] = B64_ENCODE_LUT[(n >> 12) & 63];
      buf[outIdx++] = B64_ENCODE_LUT[(n >> 6) & 63];
      buf[outIdx++] = B64_ENCODE_LUT[n & 63];
      i += 3;
    }
    const slice = outIdx === buf.length ? buf : buf.subarray(0, outIdx);
    chunks.push(String.fromCharCode.apply(null, slice as unknown as number[]));
  }

  const rem = len - fullEnd;
  if (rem === 1) {
    const n = bytes[fullEnd] << 16;
    chunks.push(B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] + '==');
  } else if (rem === 2) {
    const n = (bytes[fullEnd] << 16) | (bytes[fullEnd + 1] << 8);
    chunks.push(
      B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] + B64_CHARS[(n >> 6) & 63] + '='
    );
  }

  return chunks.length === 1 ? chunks[0] : chunks.join('');
}

/** Decodes a standard base64 string into bytes, rejecting outputs larger than `maxBytes` before allocation. */
export function base64ToUint8(b64: string, maxBytes: number = MAX_ZIP_BYTES): Uint8Array {
  const strLen = b64.length;
  let cleanLen = 0;
  let padCount = 0;

  for (let i = 0; i < strLen; i++) {
    const code = b64.charCodeAt(i);
    if (code > 255) {
      throw new Error('Invalid base64 input');
    }
    const val = B64_DECODE_LUT[code];
    if (val === -2) continue;
    if (val === -1) {
      throw new Error('Invalid base64 input');
    }
    if (val === -3) {
      padCount++;
      if (padCount > 2) {
        throw new Error('Invalid base64 input');
      }
    } else if (padCount > 0) {
      throw new Error('Invalid base64 input');
    }
    cleanLen++;
  }

  if (cleanLen % 4 !== 0) {
    throw new Error('Invalid base64 input');
  }
  if (cleanLen === 0) {
    if (maxBytes < 0) {
      throw new Error(`base64ToUint8: decoded size (0 bytes) exceeds limit (${maxBytes} bytes)`);
    }
    return new Uint8Array(0);
  }

  const outLen = ((cleanLen * 3) >> 2) - padCount;
  if (!Number.isFinite(maxBytes) || outLen > maxBytes) {
    throw new Error(`base64ToUint8: decoded size (${outLen} bytes) exceeds limit (${maxBytes} bytes)`);
  }
  const out = new Uint8Array(outLen);

  let p = 0;
  let i = 0;
  while (p < outLen) {
    let v = -2;
    while (v === -2) v = B64_DECODE_LUT[b64.charCodeAt(i++)];
    const c0 = v;

    v = -2;
    while (v === -2) v = B64_DECODE_LUT[b64.charCodeAt(i++)];
    const c1 = v;

    v = -2;
    while (v === -2) v = B64_DECODE_LUT[b64.charCodeAt(i++)];
    const c2 = v === -3 ? 0 : v;

    v = -2;
    while (v === -2) v = B64_DECODE_LUT[b64.charCodeAt(i++)];
    const c3 = v === -3 ? 0 : v;

    const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[p++] = (n >> 16) & 0xff;
    if (p < outLen) out[p++] = (n >> 8) & 0xff;
    if (p < outLen) out[p++] = n & 0xff;
  }

  return out;
}

function writeU16(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
}

function writeU32(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

/** Builds a valid ZIP archive containing `entries` in order. */
export function buildZip(entries: ZipEntryInput[], date = new Date()): Uint8Array {
  const dosYear = Math.max(1980, date.getUTCFullYear());
  const dosDate = ((dosYear - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const dosTime = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);

  const prepared = entries.map((e) => {
    const nameBytes = utf8Encode(e.name.replace(/\\/g, '/'));
    const dataBytes = typeof e.data === 'string' ? utf8Encode(e.data) : e.data;
    const crc = crc32(dataBytes);
    return { nameBytes, dataBytes, crc, offset: 0 };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const item of prepared) {
    item.offset = localSize;
    localSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralSize += 46 + item.nameBytes.length;
  }

  const totalSize = localSize + centralSize + 22;
  const out = new Uint8Array(totalSize);
  let pos = 0;

  // Local file headers + data
  for (const item of prepared) {
    writeU32(out, pos, 0x04034b50); // Local file header signature
    writeU16(out, pos + 4, 20); // Version needed to extract (2.0)
    writeU16(out, pos + 6, 0x0800); // General purpose bit flag (bit 11 = UTF-8)
    writeU16(out, pos + 8, 0); // Compression method: 0 (Store)
    writeU16(out, pos + 10, dosTime);
    writeU16(out, pos + 12, dosDate);
    writeU32(out, pos + 14, item.crc);
    writeU32(out, pos + 18, item.dataBytes.length);
    writeU32(out, pos + 22, item.dataBytes.length);
    writeU16(out, pos + 26, item.nameBytes.length);
    writeU16(out, pos + 28, 0); // Extra field length
    pos += 30;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
    out.set(item.dataBytes, pos);
    pos += item.dataBytes.length;
  }

  const centralOffset = pos;

  // Central directory headers
  for (const item of prepared) {
    writeU32(out, pos, 0x02014b50); // Central directory file header signature
    writeU16(out, pos + 4, 20); // Version made by
    writeU16(out, pos + 6, 20); // Version needed to extract
    writeU16(out, pos + 8, 0x0800); // UTF-8 flag
    writeU16(out, pos + 10, 0); // Compression method: Store
    writeU16(out, pos + 12, dosTime);
    writeU16(out, pos + 14, dosDate);
    writeU32(out, pos + 16, item.crc);
    writeU32(out, pos + 20, item.dataBytes.length);
    writeU32(out, pos + 24, item.dataBytes.length);
    writeU16(out, pos + 28, item.nameBytes.length);
    writeU16(out, pos + 30, 0); // Extra field length
    writeU16(out, pos + 32, 0); // File comment length
    writeU16(out, pos + 34, 0); // Disk number start
    writeU16(out, pos + 36, 0); // Internal file attributes
    writeU32(out, pos + 38, 0); // External file attributes
    writeU32(out, pos + 42, item.offset); // Relative offset of local header
    pos += 46;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
  }

  // End of central directory record
  writeU32(out, pos, 0x06054b50);
  writeU16(out, pos + 4, 0); // Number of this disk
  writeU16(out, pos + 6, 0); // Disk where central directory starts
  writeU16(out, pos + 8, prepared.length);
  writeU16(out, pos + 10, prepared.length);
  writeU32(out, pos + 12, centralSize);
  writeU32(out, pos + 16, centralOffset);
  writeU16(out, pos + 20, 0); // Comment length

  return out;
}

function readU16(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8);
}

function readU32(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

/** Decodes UTF-8 bytes into a JavaScript string without relying on Node Buffer. */
export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(bytes);
  }
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 < 0xe0) {
      const b1 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | b1);
    } else if (b0 < 0xf0) {
      const b1 = bytes[i++] & 0x3f;
      const b2 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | (b1 << 6) | b2);
    } else {
      const b1 = bytes[i++] & 0x3f;
      const b2 = bytes[i++] & 0x3f;
      const b3 = bytes[i++] & 0x3f;
      const cp = ((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3;
      out += String.fromCodePoint(cp);
    }
  }
  return out;
}

/** Upper bound for the number of entries a ZIP archive may contain. */
export const MAX_ZIP_ENTRIES = 10_000;
/** Upper bound for the size of an archive (and the sum of its payloads). */
export const MAX_ZIP_BYTES = 512 * 1024 * 1024;

const GP_ENCRYPTED = 0x0001;
const GP_DATA_DESCRIPTOR = 0x0008;
const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_SYMLINK = 0o120000;

/** Validates and normalizes an entry name; throws `Unsafe ZIP entry path`. */
function sanitizeEntryName(rawName: string): string {
  if (!rawName || rawName.startsWith('/')) {
    throw new Error(`Unsafe ZIP entry path: ${rawName}`);
  }
  for (let i = 0; i < rawName.length; i++) {
    const code = rawName.charCodeAt(i);
    // NUL / C0 / DEL / C1 control characters, backslashes and drive colons.
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || rawName[i] === '\\' || rawName[i] === ':') {
      throw new Error(`Unsafe ZIP entry path: ${JSON.stringify(rawName)}`);
    }
  }
  if (rawName.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) {
    throw new Error(`Unsafe ZIP entry path: ${rawName}`);
  }
  return rawName;
}

/**
 * Reads a Store-mode (method 0) ZIP archive created by `buildZip()` and returns
 * a map of normalized relative path -> `Uint8Array` payload. Verifies CRC-32
 * checksums and rejects hostile archives: path traversal, `.` / `..` segments,
 * backslashes, drive colons, control characters, duplicate names, encrypted or
 * data-descriptor entries, symlink entries, more than `MAX_ZIP_ENTRIES`
 * entries and archives beyond `MAX_ZIP_BYTES`.
 *
 * Every payload is an independent copy (`slice`), so a caller that keeps only
 * one small entry (e.g. `manifest.json`) never pins the whole archive buffer.
 */
export function readZip(archive: Uint8Array): Map<string, Uint8Array> {
  if (archive.length < 22) {
    throw new Error('Invalid ZIP archive: too short');
  }
  if (archive.length > MAX_ZIP_BYTES) {
    throw new Error('ZIP archive too large');
  }
  const entries = new Map<string, Uint8Array>();
  let pos = 0;
  let totalBytes = 0;

  while (pos + 4 <= archive.length) {
    const sig = readU32(archive, pos);
    if (sig === 0x02014b50 || sig === 0x06054b50) {
      // Reached Central Directory or End of Central Directory
      break;
    }
    if (sig !== 0x04034b50) {
      throw new Error('Invalid ZIP archive: unexpected local file header signature');
    }
    if (pos + 30 > archive.length) {
      throw new Error('Invalid ZIP archive: truncated local file header');
    }
    const flags = readU16(archive, pos + 6);
    if ((flags & GP_ENCRYPTED) !== 0) {
      throw new Error('Unsupported ZIP entry: encrypted');
    }
    if ((flags & GP_DATA_DESCRIPTOR) !== 0) {
      throw new Error('Unsupported ZIP entry: data descriptor');
    }
    const method = readU16(archive, pos + 8);
    if (method !== 0) {
      throw new Error(`Unsupported ZIP compression method: ${method}`);
    }
    const expectedCrc = readU32(archive, pos + 14);
    const compSize = readU32(archive, pos + 18);
    const uncompSize = readU32(archive, pos + 22);
    const nameLen = readU16(archive, pos + 26);
    const extraLen = readU16(archive, pos + 28);

    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    if (compSize !== uncompSize || dataEnd > archive.length) {
      throw new Error('Invalid ZIP archive: truncated entry payload');
    }

    const rawName = sanitizeEntryName(utf8Decode(archive.subarray(nameStart, nameStart + nameLen)));
    if (entries.has(rawName)) {
      throw new Error(`Duplicate ZIP entry: ${rawName}`);
    }
    if (entries.size >= MAX_ZIP_ENTRIES) {
      throw new Error('ZIP archive has too many entries');
    }
    totalBytes += compSize;
    if (totalBytes > MAX_ZIP_BYTES) {
      throw new Error('ZIP archive too large');
    }

    const payload = archive.slice(dataStart, dataEnd);
    const actualCrc = crc32(payload);
    if (actualCrc !== expectedCrc) {
      throw new Error(`ZIP CRC-32 mismatch for entry: ${rawName}`);
    }

    entries.set(rawName, payload);
    pos = dataEnd;
  }

  // Central directory: reject symlinks / encrypted / data-descriptor records and verify completeness.
  const seenNames = new Set<string>();
  while (pos + 46 <= archive.length && readU32(archive, pos) === 0x02014b50) {
    const flags = readU16(archive, pos + 8);
    if ((flags & GP_ENCRYPTED) !== 0) {
      throw new Error('Unsupported ZIP entry: encrypted');
    }
    if ((flags & GP_DATA_DESCRIPTOR) !== 0) {
      throw new Error('Unsupported ZIP entry: data descriptor');
    }
    const nameLen = readU16(archive, pos + 28);
    const extraLen = readU16(archive, pos + 30);
    const commentLen = readU16(archive, pos + 32);
    if (pos + 46 + nameLen + extraLen + commentLen > archive.length) {
      throw new Error('Invalid ZIP archive: truncated central directory');
    }
    const externalAttrs = readU32(archive, pos + 38);
    if (((externalAttrs >>> 16) & UNIX_FILE_TYPE_MASK) === UNIX_SYMLINK) {
      throw new Error('Unsupported ZIP entry: symbolic link');
    }
    const name = sanitizeEntryName(utf8Decode(archive.subarray(pos + 46, pos + 46 + nameLen)));
    if (!entries.has(name)) {
      throw new Error(`Invalid ZIP archive: central directory entry without payload: ${name}`);
    }
    if (seenNames.has(name)) {
      throw new Error('Invalid ZIP archive: duplicate central directory entries');
    }
    seenNames.add(name);
    pos += 46 + nameLen + extraLen + commentLen;
  }
  if (seenNames.size !== entries.size) {
    throw new Error('Invalid ZIP archive: central directory entry count mismatch');
  }
  if (pos + 22 > archive.length || readU32(archive, pos) !== 0x06054b50) {
    throw new Error('Invalid ZIP archive: missing or invalid end of central directory');
  }

  return entries;
}
