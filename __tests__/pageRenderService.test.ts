import { describe, expect, it, jest } from '@jest/globals';
import type { DocumentPage } from '../src/types';

jest.mock('../src/services/DocumentRepository', () => ({
  documentRepository: {
    getPage: jest.fn(),
    replacePageSource: jest.fn(),
    setPreview: jest.fn(),
    waitForPageWrites: jest.fn(),
  },
}));

jest.mock('../src/services/ImagePipelineService', () => ({
  imagePipeline: {
    ensureProxy: jest.fn(),
    previewKey: jest.fn(),
    renderPreview: jest.fn(),
  },
}));

jest.mock('../src/services/StorageService', () => ({
  storageService: {
    exists: jest.fn(),
    deleteFile: jest.fn(),
  },
}));

import { documentRepository } from '../src/services/DocumentRepository';
import { imagePipeline } from '../src/services/ImagePipelineService';
import { storageService } from '../src/services/StorageService';
import { ensurePagePreview } from '../src/services/PageRenderService';

describe('PageRenderService', () => {
  it('deduplicates concurrent in-flight calls for the same pageId', async () => {
    const mockPage: DocumentPage = {
      id: 'p1',
      documentId: 'd1',
      pageNumber: 1,
      originalUri: 'file:///orig.jpg',
      proxyUri: 'file:///proxy.jpg',
      previewUri: 'file:///prev.jpg',
      renderKey: 'old-key',
      filter: 'auto',
      rotation: 0,
      corners: null,
      pageFormat: 'auto',
      adjustments: { brightness: 0, contrast: 0, sharpness: 0.5, denoise: false },
      legacyOriginalUri: null,
      createdAt: 1704067200000,
      updatedAt: 1704067200000,
    };

    let resolveRender: (val: { uri: string; key: string }) => void = () => {};
    const renderPromise = new Promise<{ uri: string; key: string }>((resolve) => {
      resolveRender = resolve;
    });

    const getPageMock = documentRepository.getPage as unknown as jest.Mock<() => Promise<DocumentPage | null>>;
    getPageMock.mockResolvedValue(mockPage);

    const existsMock = storageService.exists as unknown as jest.Mock<(uri: string) => Promise<boolean>>;
    existsMock.mockImplementation(async (uri: string) => uri === 'file:///proxy.jpg');

    const previewKeyMock = imagePipeline.previewKey as unknown as jest.Mock<() => string>;
    previewKeyMock.mockReturnValue('new-key');

    const renderPreviewMock = imagePipeline.renderPreview as unknown as jest.Mock<() => Promise<{ uri: string; key: string }>>;
    renderPreviewMock.mockReturnValue(renderPromise);

    const waitForWritesMock = (documentRepository as unknown as { waitForPageWrites: jest.Mock }).waitForPageWrites;
    waitForWritesMock.mockResolvedValue(undefined as never);

    // Call twice simultaneously
    const p1 = ensurePagePreview('p1');
    const p2 = ensurePagePreview('p1');

    // Resolve the render
    resolveRender({ uri: 'file:///new-prev.jpg', key: 'new-key' });

    const [res1, res2] = await Promise.all([p1, p2]);

    // Should only have initiated one renderPreview
    expect(renderPreviewMock).toHaveBeenCalledTimes(1);
    expect(waitForWritesMock).toHaveBeenCalledWith('p1');
    expect(res1).toEqual(res2);
    expect(res1?.previewUri).toBe('file:///new-prev.jpg');
    expect(res1?.renderKey).toBe('new-key');
  });

  it('returns null if page is not found', async () => {
    const getPageMock = documentRepository.getPage as unknown as jest.Mock<() => Promise<DocumentPage | null>>;
    getPageMock.mockResolvedValue(null);

    const res = await ensurePagePreview('non-existent');
    expect(res).toBeNull();
  });
});
