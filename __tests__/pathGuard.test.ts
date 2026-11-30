import { describe, expect, it } from '@jest/globals';
import {
  hasIllegalCharacters,
  hasTraversalOrIllegalEncoding,
  isSafeCachePath,
  isSafeIncomingFileUrl,
  isSafeStoredPath,
  isWithinDir,
  stripUriQueryAndFragment,
} from '../src/security/pathGuard';

describe('pathGuard (SEC-2 / SKEP-6 / SKEP-4)', () => {
  describe('stripUriQueryAndFragment', () => {
    it('strips queries and fragments while preserving percent-encoded characters', () => {
      expect(stripUriQueryAndFragment('file:///cache/doc.pdf?preview=true')).toBe('file:///cache/doc.pdf');
      expect(stripUriQueryAndFragment('file:///cache/doc.pdf#page=2')).toBe('file:///cache/doc.pdf');
      expect(stripUriQueryAndFragment('file:///cache/doc.pdf?foo=1#bar=2')).toBe('file:///cache/doc.pdf');
      // Percent-encoded # is %23, which should remain in the filename
      expect(stripUriQueryAndFragment('file:///cache/Rechnung%20%2312.pdf')).toBe('file:///cache/Rechnung%20%2312.pdf');
      expect(stripUriQueryAndFragment('')).toBe('');
    });
  });

  describe('hasIllegalCharacters & hasTraversalOrIllegalEncoding', () => {
    it('rejects null bytes and control characters', () => {
      expect(hasIllegalCharacters('file:///path/\0doc.pdf')).toBe(true);
      expect(hasIllegalCharacters('file:///path/\x1fdoc.pdf')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('file:///path/\0doc.pdf')).toBe(true);
    });

    it('rejects backslashes', () => {
      expect(hasIllegalCharacters('file:///path\\doc.pdf')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('file:///path\\..\\doc.pdf')).toBe(true);
    });

    it('rejects raw traversal (..)', () => {
      expect(hasTraversalOrIllegalEncoding('file:///path/../secret.db')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('../secret.db')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('/a/b/..')).toBe(true);
    });

    it('rejects percent-encoded traversal and control sequences (%2e, %2f, %5c, %00)', () => {
      expect(hasTraversalOrIllegalEncoding('file:///path/%2e%2e/secret.db')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('file:///path/%2E%2E/secret.db')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('file:///path/%2fsecret.db')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('file:///path/%5csecret.db')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('file:///path/%00secret.db')).toBe(true);
    });

    it('rejects double-encoded traversal (%252e)', () => {
      expect(hasTraversalOrIllegalEncoding('file:///path/%252e%252e/secret.db')).toBe(true);
      expect(hasTraversalOrIllegalEncoding('file:///path/%252fsecret.db')).toBe(true);
    });

    it('allows valid UTF-8 percent-encoded filenames (German umlauts, spaces, parentheses, hashes)', () => {
      // Rechnung #12 (März).pdf encoded
      const valid = 'file:///docs/scanflow/Rechnung%20%2312%20(M%C3%A4rz).pdf';
      expect(hasTraversalOrIllegalEncoding(valid)).toBe(false);
    });
  });

  describe('isWithinDir', () => {
    const parent = 'file:///var/mobile/Containers/Data/Application/123/Documents/scanflow/';

    it('fails closed when parent or child is empty', () => {
      expect(isWithinDir('', parent)).toBe(false);
      expect(isWithinDir('file:///docs/a.jpg', '')).toBe(false);
    });

    it('accepts legitimate child paths', () => {
      expect(isWithinDir(`${parent}doc_1/page_1.jpg`, parent)).toBe(true);
      expect(isWithinDir(`${parent}page_1.jpg`, parent)).toBe(true);
    });

    it('rejects sibling directories or attempts to escape parent', () => {
      const sqlitePath = 'file:///var/mobile/Containers/Data/Application/123/Documents/SQLite/scanflow.db';
      expect(isWithinDir(sqlitePath, parent)).toBe(false);

      const traversal = `${parent}../SQLite/scanflow.db`;
      expect(isWithinDir(traversal, parent)).toBe(false);

      const encodedTraversal = `${parent}%2e%2e/SQLite/scanflow.db`;
      expect(isWithinDir(encodedTraversal, parent)).toBe(false);
    });

    it('rejects exact directory match (child must be inside parent)', () => {
      expect(isWithinDir(parent, parent)).toBe(false);
    });
  });

  describe('isSafeStoredPath', () => {
    const baseDir = 'file:///var/mobile/Containers/Data/Application/123/Documents/scanflow/';

    it('accepts valid paths within app storage', () => {
      expect(isSafeStoredPath(`${baseDir}page_1.jpg`, baseDir)).toBe(true);
      expect(isSafeStoredPath(`${baseDir}renders/preview.jpg`, baseDir)).toBe(true);
    });

    it('blocks access to SQLite database directory', () => {
      const dbPath = 'file:///var/mobile/Containers/Data/Application/123/Documents/SQLite/scanflow.db';
      expect(isSafeStoredPath(dbPath, baseDir)).toBe(false);
      expect(isSafeStoredPath(dbPath)).toBe(false);
    });

    it('blocks traversal attempting to reach SQLite or other files', () => {
      expect(isSafeStoredPath(`${baseDir}../SQLite/scanflow.db`, baseDir)).toBe(false);
      expect(isSafeStoredPath(`${baseDir}%2e%2e/SQLite/scanflow.db`, baseDir)).toBe(false);
    });

    it('fails closed on relative paths or empty documentDirectory (scanflow/x.jpg)', () => {
      expect(isSafeStoredPath('scanflow/x.jpg', 'scanflow/')).toBe(false);
      expect(isSafeStoredPath('scanflow/x.jpg')).toBe(false);
      expect(isSafeStoredPath(`${baseDir}x.jpg`, '')).toBe(false);
    });
  });

  describe('isSafeCachePath', () => {
    const cacheDir = 'file:///var/mobile/Containers/Data/Application/123/Library/Caches/';

    it('accepts paths within cache directory', () => {
      expect(isSafeCachePath(`${cacheDir}scanflow-export/x.pdf`, cacheDir)).toBe(true);
      expect(isSafeCachePath(`${cacheDir}scanflow-ocr/temp.jpg`, cacheDir)).toBe(true);
    });

    it('rejects paths escaping cache directory or relative paths', () => {
      expect(isSafeCachePath(`${cacheDir}../Documents/scanflow.db`, cacheDir)).toBe(false);
      expect(isSafeCachePath(`${cacheDir}%2e%2e/Documents/scanflow.db`, cacheDir)).toBe(false);
      expect(isSafeCachePath('scanflow-export/x.pdf', 'scanflow-export/')).toBe(false);
      expect(isSafeCachePath(`${cacheDir}x.pdf`, '')).toBe(false);
    });
  });

  describe('isSafeIncomingFileUrl & proven exploit chain', () => {
    const docDir = 'file:///var/mobile/Containers/Data/Application/123/Documents/';
    const cacheDir = 'file:///var/mobile/Containers/Data/Application/123/Library/Caches/';

    it('accepts legitimate incoming URLs from Inbox and Caches', () => {
      const inboxUrl = `${docDir}Inbox/Steuererkl%C3%A4rung.pdf`;
      expect(isSafeIncomingFileUrl(inboxUrl, docDir, cacheDir)).toBe(true);

      const cacheUrl = `${cacheDir}incoming_photo.jpg`;
      expect(isSafeIncomingFileUrl(cacheUrl, docDir, cacheDir)).toBe(true);
    });

    it('rejects non-file URLs', () => {
      expect(isSafeIncomingFileUrl('https://evil.com/doc.pdf', docDir, cacheDir)).toBe(false);
      expect(isSafeIncomingFileUrl('content://media/external/1', docDir, cacheDir)).toBe(false);
    });

    it('blocks the proven exploit chain: Documents/Inbox/%2e%2e/SQLite/scanflow.db#x.pdf', () => {
      const exploitUrl = `${docDir}Inbox/%2e%2e/SQLite/scanflow.db#x.pdf`;
      expect(isSafeIncomingFileUrl(exploitUrl, docDir, cacheDir)).toBe(false);

      const dotDotExploit = `${docDir}Inbox/../../SQLite/scanflow.db#x.pdf`;
      expect(isSafeIncomingFileUrl(dotDotExploit, docDir, cacheDir)).toBe(false);

      const doubleEncodedExploit = `${docDir}Inbox/%252e%252e/SQLite/scanflow.db#x.pdf`;
      expect(isSafeIncomingFileUrl(doubleEncodedExploit, docDir, cacheDir)).toBe(false);
    });
  });
});
