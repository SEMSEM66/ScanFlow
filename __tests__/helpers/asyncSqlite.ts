/// <reference types="node" />
/**
 * Test doubles shared by the repository / backup tests:
 * - a real SQLite (Node >= 22 `node:sqlite`) behind the async expo-sqlite API,
 *   including real BEGIN / COMMIT / ROLLBACK (nested transactions fail like on device),
 * - an in-memory file system behind the StorageService and expo-file-system/legacy mocks.
 */
import {
  CREATE_DOCUMENTS_TABLE,
  CREATE_FOLDERS_TABLE,
  CREATE_INDEXES,
  CREATE_PAGES_TABLE,
  CREATE_PAGE_TEXT_TABLE,
  CREATE_SIGNATURES_TABLE,
} from '../../src/db/schema';

/* eslint-disable @typescript-eslint/no-require-imports */
type Row = Record<string, unknown>;
type Param = string | number | null;

export interface AsyncTestDb {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: Param[]): Promise<{ changes: number }>;
  getFirstAsync<T = Row>(sql: string, params?: Param[]): Promise<T | null>;
  getAllAsync<T = Row>(sql: string, params?: Param[]): Promise<T[]>;
  withTransactionAsync(fn: () => Promise<void>): Promise<void>;
  /** Number of statements executed since the last reset (for assertions). */
  readonly raw: { exec(sql: string): void; all(sql: string, params?: Param[]): Row[] };
}

let current: AsyncTestDb | null = null;

export function createAsyncDb(): AsyncTestDb {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const s of [
    CREATE_FOLDERS_TABLE,
    CREATE_DOCUMENTS_TABLE,
    CREATE_PAGES_TABLE,
    CREATE_INDEXES,
    CREATE_PAGE_TEXT_TABLE,
    CREATE_SIGNATURES_TABLE,
  ]) {
    db.exec(s);
  }
  const wrapper: AsyncTestDb = {
    async execAsync(sql) {
      db.exec(sql);
    },
    async runAsync(sql, params = []) {
      const r = db.prepare(sql).run(...params);
      return { changes: Number(r.changes) };
    },
    async getFirstAsync<T>(sql: string, params: Param[] = []) {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async getAllAsync<T>(sql: string, params: Param[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async withTransactionAsync(fn) {
      db.exec('BEGIN');
      try {
        await fn();
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    raw: {
      exec: (sql) => db.exec(sql),
      all: (sql, params = []) => db.prepare(sql).all(...params) as Row[],
    },
  };
  current = wrapper;
  return wrapper;
}

export function getTestDb(): AsyncTestDb {
  if (!current) throw new Error('createAsyncDb() was not called');
  return current;
}

// ── in-memory file system ────────────────────────────────────────────

export const BASE_DIR = 'file:///doc/scanflow/';
export const CACHE_DIR = 'file:///cache/';

/** uri -> base64 content */
export const files = new Map<string, string>();
export const secureStore = new Map<string, { value: string; options?: unknown }>();

export const env = {
  /** Throws on the n-th (1-based) saveImage / writeBase64 call counted from the last reset. */
  failCopyOnCall: 0 as number,
  /** Throws on every writeAsStringAsync when set. */
  failWrite: false,
  freeDisk: 10 * 1024 * 1024 * 1024,
  shareThrows: false,
  copyCalls: 0,
  counter: 0,
  /** Invoked on every deleteFile / deleteTempFile (to observe ordering against the database). */
  onDelete: null as ((uri: string) => void) | null,
  pickedUri: null as string | null,
  /** Overrides the size reported by getInfoAsync (null = real size). */
  infoSizeOverride: null as number | null,
  shared: [] as string[],
};

export function resetEnv(): void {
  files.clear();
  secureStore.clear();
  env.failCopyOnCall = 0;
  env.failWrite = false;
  env.freeDisk = 10 * 1024 * 1024 * 1024;
  env.shareThrows = false;
  env.copyCalls = 0;
  env.counter = 0;
  env.onDelete = null;
  env.pickedUri = null;
  env.infoSizeOverride = null;
  env.shared = [];
}

function bumpCopy(): void {
  env.copyCalls += 1;
  if (env.failCopyOnCall > 0 && env.copyCalls === env.failCopyOnCall) {
    throw new Error('disk full (injected)');
  }
}

function extOf(uri: string): string {
  return uri.split('.').pop()?.split('?')[0] || 'jpg';
}

export function fakeStorageModule() {
  const nextPath = (prefix: string, ext: string, area?: string) =>
    `${BASE_DIR}${area ? `${area}/` : ''}${prefix.replace(/[^a-zA-Z0-9_-]/g, '_')}_${++env.counter}.${ext}`;
  const storageService = {
    exportDir: `${CACHE_DIR}scanflow-export/`,
    isStored: (uri: string) => uri.startsWith(BASE_DIR) && !uri.includes('..'),
    saveImage: async (src: string, prefix = 'page', area?: string) => {
      bumpCopy();
      const content = files.get(src);
      if (content === undefined) throw new Error(`source missing: ${src}`);
      const target = nextPath(prefix, extOf(src), area);
      files.set(target, content);
      return target;
    },
    writeBase64: async (b64: string, prefix: string, ext: string, area?: string) => {
      bumpCopy();
      const target = nextPath(prefix, ext, area);
      files.set(target, b64);
      return target;
    },
    readBase64: async (uri: string) => {
      const content = files.get(uri);
      if (content === undefined) throw new Error(`file missing: ${uri}`);
      return content;
    },
    deleteFile: async (uri: string) => {
      env.onDelete?.(uri);
      files.delete(uri);
    },
    deleteTempFile: async (uri: string) => {
      env.onDelete?.(uri);
      files.delete(uri);
    },
    fileSize: async (uri: string) => Math.floor(((files.get(uri) ?? '').length * 3) / 4),
    exists: async (uri: string) => files.has(uri),
    ensureDir: async (dir: string) => dir,
  };
  return { storageService };
}

export function fakeFileSystemModule() {
  return {
    documentDirectory: 'file:///doc/',
    cacheDirectory: CACHE_DIR,
    EncodingType: { Base64: 'base64', UTF8: 'utf8' },
    getInfoAsync: async (uri: string) => {
      const c = files.get(uri);
      return c === undefined
        ? { exists: false, isDirectory: false }
        : { exists: true, isDirectory: false, size: env.infoSizeOverride ?? Math.floor((c.length * 3) / 4), uri };
    },
    readAsStringAsync: async (uri: string) => {
      const c = files.get(uri);
      if (c === undefined) throw new Error(`file missing: ${uri}`);
      return c;
    },
    writeAsStringAsync: async (uri: string, content: string) => {
      if (env.failWrite) throw new Error('write failed (injected)');
      files.set(uri, content);
    },
    deleteAsync: async (uri: string) => {
      files.delete(uri);
    },
    readDirectoryAsync: async (dir: string) =>
      Array.from(files.keys())
        .filter((u) => u.startsWith(dir) && !u.slice(dir.length).includes('/'))
        .map((u) => u.slice(dir.length)),
    getFreeDiskStorageAsync: async () => env.freeDisk,
  };
}
