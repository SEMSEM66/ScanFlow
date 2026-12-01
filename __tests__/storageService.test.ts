import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const DOC_DIR = 'file:///var/mobile/Containers/Data/Application/123/Documents/';
const CACHE_DIR = 'file:///var/mobile/Containers/Data/Application/123/Library/Caches/';

const mockGetInfoAsync = jest.fn<(uri: string) => Promise<Record<string, unknown>>>();
const mockReadDirectoryAsync = jest.fn<(uri: string) => Promise<string[]>>();
const mockDeleteAsync = jest.fn<(uri: string, opts?: unknown) => Promise<void>>();
const mockMakeDirectoryAsync = jest.fn<(uri: string, opts?: unknown) => Promise<void>>();

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: DOC_DIR,
  cacheDirectory: CACHE_DIR,
  EncodingType: { Base64: 'base64' },
  getInfoAsync: (uri: string) => mockGetInfoAsync(uri),
  readDirectoryAsync: (uri: string) => mockReadDirectoryAsync(uri),
  deleteAsync: (uri: string, opts?: unknown) => mockDeleteAsync(uri, opts),
  makeDirectoryAsync: (uri: string, opts?: unknown) => mockMakeDirectoryAsync(uri, opts),
}));

import { StorageService } from '../src/services/StorageService';

describe('PERF3-4: StorageService batched dirSize & pruneOrphanRenders', () => {
  let service: StorageService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new StorageService();
    mockDeleteAsync.mockResolvedValue(undefined);
    mockMakeDirectoryAsync.mockResolvedValue(undefined);
  });

  it('batches dirSize getInfoAsync calls in chunks of 16 and sums sizes across directories', async () => {
    const baseDir = `${DOC_DIR}scanflow/`;
    const rendersDir = `${baseDir}renders/`;
    const files = Array.from({ length: 25 }, (_, i) => `file_${i}.jpg`);

    let inFlight = 0;
    let maxInFlight = 0;

    mockReadDirectoryAsync.mockImplementation(async (dir) => {
      if (dir === baseDir) return [...files, 'renders'];
      if (dir === rendersDir) return ['r1.jpg', 'r2.jpg'];
      return [];
    });

    mockGetInfoAsync.mockImplementation(async (uri) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;

      if (uri === baseDir) return { exists: true, isDirectory: true };
      if (uri === `${baseDir}renders`) return { exists: true, isDirectory: true };
      if (uri.startsWith(rendersDir)) return { exists: true, isDirectory: false, size: 500 };
      return { exists: true, isDirectory: false, size: 100 };
    });

    const total = await service.getStorageSize();
    expect(total).toBe(25 * 100 + 2 * 500);
    expect(maxInFlight).toBeLessThanOrEqual(16);
  });

  it('pruneOrphanRenders deletes only old unreferenced files strictly inside renders/', async () => {
    const rendersDir = `${DOC_DIR}scanflow/renders/`;
    const nowSec = Math.floor(Date.now() / 1000);

    const activeUri = `${rendersDir}active_prev.jpg`;
    const freshUri = `${rendersDir}fresh_prev.jpg`;
    const oldOrphanUri = `${rendersDir}old_orphan.jpg`;
    const traversalName = '../orig_secret.jpg';
    const sqliteTraversalName = '../../SQLite/scanflow.db';

    mockReadDirectoryAsync.mockResolvedValue([
      'active_prev.jpg',
      'fresh_prev.jpg',
      'old_orphan.jpg',
      traversalName,
      sqliteTraversalName,
    ]);

    mockGetInfoAsync.mockImplementation(async (uri) => {
      if (uri === rendersDir) return { exists: true, isDirectory: true };
      if (uri === activeUri) return { exists: true, isDirectory: false, modificationTime: nowSec - 1000 };
      if (uri === freshUri) return { exists: true, isDirectory: false, modificationTime: nowSec - 60 };
      if (uri === oldOrphanUri) return { exists: true, isDirectory: false, modificationTime: nowSec - 600 };
      return { exists: false, isDirectory: false };
    });

    const deletedCount = await service.pruneOrphanRenders(new Set([activeUri]), 5 * 60 * 1000);

    expect(deletedCount).toBe(1);
    expect(mockDeleteAsync).toHaveBeenCalledTimes(1);
    expect(mockDeleteAsync).toHaveBeenCalledWith(oldOrphanUri, { idempotent: true });
    expect(mockDeleteAsync).not.toHaveBeenCalledWith(activeUri, expect.anything());
    expect(mockDeleteAsync).not.toHaveBeenCalledWith(freshUri, expect.anything());
    expect(mockDeleteAsync).not.toHaveBeenCalledWith(`${rendersDir}${traversalName}`, expect.anything());
    expect(mockDeleteAsync).not.toHaveBeenCalledWith(`${rendersDir}${sqliteTraversalName}`, expect.anything());
  });
});
