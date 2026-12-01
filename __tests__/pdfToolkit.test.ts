import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { isImageUri, isPdfUri, pdfToolkitService, titleFromFileUri } from '../src/services/PdfToolkitService';

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  documentDirectory: 'file:///docs/',
  copyAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
}));
jest.mock('../modules/scanflow-ocr', () => ({ ScanFlowOcr: null }));
jest.mock('../src/services/OcrService', () => ({
  ocrService: {
    hold: () => () => undefined,
    kick: jest.fn(),
  },
}));
jest.mock('../src/services/ScanImportService', () => ({
  saveScan: jest.fn(),
}));
jest.mock('../src/services/StorageService', () => ({
  storageService: {
    ocrTempDir: 'file:///cache/ocr/',
    ensureDir: jest.fn(async (d: string) => d),
    deleteTempFile: jest.fn(async () => undefined),
  },
}));

describe('PdfToolkitService pure URI & filename helpers (M1)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('extracts decoded human-readable titles from file URIs', () => {
    expect(titleFromFileUri('file:///var/mobile/Containers/Data/Application/Inbox/Steuerbescheid%202025.pdf')).toBe(
      'Steuerbescheid 2025'
    );
    expect(titleFromFileUri('Rechnung_Telekom.PDF')).toBe('Rechnung_Telekom');
    expect(titleFromFileUri('file:///tmp/.pdf', 'Scan')).toBe('Scan');
    expect(titleFromFileUri('', 'Fallback')).toBe('Fallback');
  });

  it('identifies PDF URIs and MIME types accurately, ignoring query and fragment', () => {
    expect(isPdfUri('file:///tmp/test.pdf')).toBe(true);
    expect(isPdfUri('file:///tmp/TEST.PDF?foo=1')).toBe(true);
    expect(isPdfUri('file:///tmp/test.pdf#page=2')).toBe(true);
    expect(isPdfUri('file:///tmp/test.pdf?foo=1#frag')).toBe(true);
    expect(isPdfUri('file:///tmp/blob', 'application/pdf')).toBe(true);
    expect(isPdfUri('file:///tmp/photo.jpg')).toBe(false);
  });

  it('identifies image URIs and MIME types accurately, ignoring query and fragment', () => {
    expect(isImageUri('file:///tmp/scan.jpg')).toBe(true);
    expect(isImageUri('file:///tmp/scan.HEIC')).toBe(true);
    expect(isImageUri('file:///tmp/scan.png?thumb=true')).toBe(true);
    expect(isImageUri('file:///tmp/scan.png#frag')).toBe(true);
    expect(isImageUri('file:///tmp/file', 'image/jpeg')).toBe(true);
    expect(isImageUri('file:///tmp/doc.pdf')).toBe(false);
  });

  it('rejects malicious incoming file URLs with traversal or fragment exploits', async () => {
    const exploitUrl = 'file:///docs/Inbox/%2e%2e/SQLite/scanflow.db#x.pdf';
    const outcome = await pdfToolkitService.handleIncomingUrl(exploitUrl, {
      defaultTitle: 'Exploit',
    });
    expect(outcome).toBeNull();
  });

  it('gracefully reports unavailable when importing a PDF in Expo Go (ScanFlowOcr === null)', async () => {
    expect(pdfToolkitService.canImportPdf).toBe(false);
    const res = await pdfToolkitService.importPdfFile('file:///cache/test.pdf');
    expect(res).toEqual({ status: 'unavailable' });
  });
});

describe('PdfToolkitService cancellable import & folderId routing (PROD2-2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('aborts in Phase 1 (rasterization) with zero DB rows and cleans up rendered temp files', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ocrModule = require('../modules/scanflow-ocr');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { saveScan } = require('../src/services/ScanImportService');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { storageService } = require('../src/services/StorageService');

    const controller = new AbortController();
    let renderCount = 0;
    ocrModule.ScanFlowOcr = {
      getPdfInfoAsync: jest.fn(async () => ({ pageCount: 4, isLocked: false, title: 'Big PDF' })),
      renderPdfPageAsync: jest.fn(async () => {
        renderCount++;
        if (renderCount === 2) controller.abort();
      }),
    };

    try {
      const progress: Array<[number, number]> = [];
      const res = await pdfToolkitService.importPdfFile('file:///cache/big.pdf', {
        folderId: 'folder_work',
        signal: controller.signal,
        onProgress: (c, t) => progress.push([c, t]),
      });

      expect(res).toEqual({ status: 'cancelled' });
      expect(saveScan).not.toHaveBeenCalled();
      expect(progress).toEqual([
        [1, 8],
        [2, 8],
      ]);
      // Both rendered temp pages + source cache file cleaned up
      expect(storageService.deleteTempFile).toHaveBeenCalledTimes(3);
    } finally {
      ocrModule.ScanFlowOcr = null;
    }
  });

  it('aborts in Phase 2 (saveScan) and forwards folderId + unified monotonic progress', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ocrModule = require('../modules/scanflow-ocr');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { saveScan } = require('../src/services/ScanImportService');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { storageService } = require('../src/services/StorageService');

    const controller = new AbortController();
    ocrModule.ScanFlowOcr = {
      getPdfInfoAsync: jest.fn(async () => ({ pageCount: 2, isLocked: false, title: 'Contract' })),
      renderPdfPageAsync: jest.fn(async () => undefined),
    };
    (saveScan as jest.Mock).mockImplementationOnce(async (opts: any) => {
      opts.onProgress?.(1, 2);
      controller.abort();
      const abortErr = new Error('Import aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    });

    try {
      const progress: Array<[number, number]> = [];
      const res = await pdfToolkitService.importPdfFile('file:///cache/contract.pdf', {
        folderId: 'folder_legal',
        signal: controller.signal,
        onProgress: (c, t) => progress.push([c, t]),
      });

      expect(res).toEqual({ status: 'cancelled' });
      expect(saveScan).toHaveBeenCalledWith(
        expect.objectContaining({
          folderId: 'folder_legal',
          signal: controller.signal,
        })
      );
      // Unified monotonic progress: Phase 1 (1..2 of 4) then Phase 2 (3 of 4)
      expect(progress).toEqual([
        [1, 4],
        [2, 4],
        [3, 4],
      ]);
      expect(storageService.deleteTempFile).toHaveBeenCalledTimes(3);
    } finally {
      ocrModule.ScanFlowOcr = null;
    }
  });
});
