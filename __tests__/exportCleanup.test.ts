/**
 * Exported PDFs / JPGs must not stay readable in the app cache: the share
 * sheet's file is deleted as soon as the sheet closes (also on errors), and
 * only files inside the export directory are ever deleted.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PDFDocument } from 'pdf-lib';
import { base64ToUint8 } from '../src/docx';
import { readZip } from '../src/docx/zip';
import { exportFolderOf, exportService } from '../src/services/ExportService';

type AsyncFn = (...args: unknown[]) => Promise<unknown>;
const mockIsAvailable = jest.fn<AsyncFn>();
const mockShare = jest.fn<AsyncFn>();
const mockDelete = jest.fn<AsyncFn>();
const mockMakeDir = jest.fn<AsyncFn>();
const mockWriteFile = jest.fn<AsyncFn>();
const mockRenderForExport = jest.fn<AsyncFn>();
const mockTextForDocument = jest.fn<AsyncFn>();
const EXPORT_DIR = 'file:///var/mobile/Containers/Data/Application/ABC/Library/Caches/scanflow-export/';

// 8x8 white JPEG
const WHITE_JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAAIAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AQH//2Q==';

jest.mock('expo-print', () => ({ printToFileAsync: jest.fn() }));
jest.mock('../modules/scanflow-ocr', () => ({ ScanFlowOcr: null }));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: (...args: unknown[]) => mockIsAvailable(...args),
  shareAsync: (...args: unknown[]) => mockShare(...args),
}));
jest.mock('expo-file-system/legacy', () => ({
  deleteAsync: (...args: unknown[]) => mockDelete(...args),
  makeDirectoryAsync: (...args: unknown[]) => mockMakeDir(...args),
  writeAsStringAsync: (...args: unknown[]) => mockWriteFile(...args),
  EncodingType: { Base64: 'base64' },
}));
jest.mock('../src/services/ImagePipelineService', () => ({
  imagePipeline: {
    renderForExport: (...args: unknown[]) => mockRenderForExport(...args),
  },
}));
jest.mock('../src/services/OcrService', () => ({
  ocrService: {
    textForDocument: (...args: unknown[]) => mockTextForDocument(...args),
  },
}));
jest.mock('../src/services/StorageService', () => ({
  storageService: { exportDir: 'file:///var/mobile/Containers/Data/Application/ABC/Library/Caches/scanflow-export/' },
}));

beforeEach(() => {
  mockIsAvailable.mockReset().mockResolvedValue(true);
  mockShare.mockReset().mockResolvedValue(undefined);
  mockDelete.mockReset().mockResolvedValue(undefined);
  mockMakeDir.mockReset().mockResolvedValue(undefined);
  mockWriteFile.mockReset().mockResolvedValue(undefined);
  mockRenderForExport.mockReset().mockResolvedValue({
    base64: WHITE_JPEG,
    widthPt: 595.28,
    heightPt: 841.89,
  });
  mockTextForDocument.mockReset().mockResolvedValue(new Map());
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('exportFolderOf', () => {
  it('returns the per-export folder or a file directly in the export directory', () => {
    expect(exportFolderOf(`${EXPORT_DIR}1712000000000/Rechnung März.pdf`, EXPORT_DIR)).toBe(`${EXPORT_DIR}1712000000000/`);
    expect(exportFolderOf(`${EXPORT_DIR}1712000000000/a/b.jpg`, EXPORT_DIR)).toBe(`${EXPORT_DIR}1712000000000/`);
    expect(exportFolderOf(`${EXPORT_DIR}Scan.pdf`, EXPORT_DIR)).toBe(`${EXPORT_DIR}Scan.pdf`);
  });

  it('never points outside the export directory', () => {
    for (const uri of [
      EXPORT_DIR,
      'file:///var/mobile/Containers/Data/Application/ABC/Documents/scanflow/doc-1/page-1.jpg',
      'file:///var/mobile/Containers/Data/Application/ABC/Library/Caches/scanflow-export-old/x.pdf',
      `${EXPORT_DIR}../../Documents/scanflow/db.sqlite`,
      `${EXPORT_DIR}1712/../../x.pdf`,
      '',
    ]) {
      expect(exportFolderOf(uri, EXPORT_DIR)).toBeNull();
    }
    expect(exportFolderOf(`${EXPORT_DIR}1712/Scan.pdf`, '')).toBeNull();
  });
});

describe('shareDocument', () => {
  const uri = `${EXPORT_DIR}1712000000000/Scan.pdf`;

  it('deletes the export folder once the share sheet is closed', async () => {
    await exportService.shareDocument(uri, 'pdf', 'Teilen');
    expect(mockShare).toHaveBeenCalledWith(uri, expect.objectContaining({ mimeType: 'application/pdf', UTI: 'com.adobe.pdf' }));
    expect(mockDelete).toHaveBeenCalledWith(`${EXPORT_DIR}1712000000000/`, { idempotent: true });
    expect(mockDelete.mock.invocationCallOrder[0]).toBeGreaterThan(mockShare.mock.invocationCallOrder[0]);
  });

  it('shares JPGs without a declared type (no extra ".jpeg" copy in expo-sharing\'s cache)', async () => {
    const jpg = `${EXPORT_DIR}1712000000000/Scan-2.jpg`;
    await exportService.shareDocument(jpg, 'jpg', 'Teilen');
    expect(mockShare).toHaveBeenCalledWith(jpg, { dialogTitle: 'Teilen' });
    expect(mockDelete).toHaveBeenCalledWith(`${EXPORT_DIR}1712000000000/`, { idempotent: true });
  });

  it('shares Word (.docx) files with the OpenXML UTI and deletes the export folder afterwards', async () => {
    const docx = `${EXPORT_DIR}1712000000000/Vertrag.docx`;
    await exportService.shareDocument(docx, 'docx', 'Teilen');
    expect(mockShare).toHaveBeenCalledWith(
      docx,
      expect.objectContaining({
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        UTI: 'org.openxmlformats.wordprocessingml.document',
        dialogTitle: 'Teilen',
      })
    );
    expect(mockDelete).toHaveBeenCalledWith(`${EXPORT_DIR}1712000000000/`, { idempotent: true });
  });

  it('also deletes it when sharing fails or is not available', async () => {
    mockShare.mockRejectedValueOnce(new Error('share failed'));
    await expect(exportService.shareDocument(uri, 'pdf')).rejects.toThrow('share failed');
    expect(mockDelete).toHaveBeenCalledTimes(1);
    mockIsAvailable.mockResolvedValueOnce(false);
    await expect(exportService.shareDocument(uri, 'jpg')).rejects.toThrow();
    expect(mockDelete).toHaveBeenCalledTimes(2);
  });

  it('a failed deletion does not break sharing; foreign files are never deleted', async () => {
    mockDelete.mockRejectedValueOnce(new Error('busy'));
    await expect(exportService.shareDocument(uri, 'pdf')).resolves.toBeUndefined();
    mockDelete.mockClear();
    await exportService.discardExport('file:///var/mobile/Containers/Data/Application/ABC/Documents/scanflow/doc-1/page-1.jpg');
    expect(mockDelete).not.toHaveBeenCalled();
  });
});

describe('generateBatchZip with receipt CSV (PROD3-1)', () => {
  it('reads OCR text via ocrService.textForDocument (redacted) and bundles Uebersicht.csv', async () => {
    const page = {
      id: 'p1',
      documentId: 'doc-1',
      pageNumber: 1,
      originalUri: 'file:///orig.jpg',
      previewUri: 'file:///prev.jpg',
      filter: 'auto' as const,
      rotation: 0 as const,
      corners: null,
      pageFormat: 'a4' as const,
      adjustments: { brightness: 0, contrast: 1, sharpness: 0, denoise: false },
      proxyUri: null,
      renderKey: null,
      legacyOriginalUri: null,
      createdAt: 1,
      updatedAt: 1,
    };

    // Simulate ocrService.textForDocument returning redacted text (IBAN redacted out!)
    mockTextForDocument.mockResolvedValueOnce(
      new Map([
        [
          'p1',
          {
            pageId: 'p1',
            key: 'k1',
            text: 'Rechnungsnummer: RE-42\nGesamtbetrag: 50,00 EUR',
            lines: [],
            updatedAt: 1,
          },
        ],
      ])
    );

    const folderNames = new Map([['f1', 'Steuer 2026']]);
    const zipUri = await exportService.generateBatchZip(
      [
        {
          id: 'doc-1',
          title: 'Beleg 1',
          folderId: 'f1',
          tags: ['Steuer'],
          createdAt: new Date(2026, 2, 10).getTime(),
          pages: [page],
        },
      ],
      { dpi: 200, quality: 'medium' },
      'Steuer-Paket',
      { includeReceiptCsv: true, locale: 'de', folderNames }
    );

    expect(zipUri).toContain('Steuer-Paket.zip');
    expect(mockTextForDocument).toHaveBeenCalledWith('doc-1', [page]);
    expect(mockWriteFile).toHaveBeenCalledTimes(1);

    const writtenB64 = mockWriteFile.mock.calls[0][1] as string;
    const zipBytes = base64ToUint8(writtenB64);
    const zipText = Buffer.from(zipBytes).toString('utf8');
    expect(zipText).toContain('Uebersicht.csv');
    expect(zipText).toContain('Beleg 1.pdf');
    expect(zipText).toContain('Steuer 2026');
    expect(zipText).toContain('RE-42');
    expect(zipText).toContain('50,00');
  });

  it('produces valid readZip archives without calling doc.saveAsBase64() (IMG4-4)', async () => {
    const saveAsB64Spy = jest.spyOn(PDFDocument.prototype, 'saveAsBase64');
    const page = {
      id: 'p1',
      documentId: 'doc-1',
      pageNumber: 1,
      originalUri: 'file:///orig.jpg',
      previewUri: 'file:///prev.jpg',
      filter: 'auto' as const,
      rotation: 0 as const,
      corners: null,
      pageFormat: 'a4' as const,
      adjustments: { brightness: 0, contrast: 1, sharpness: 0, denoise: false },
      proxyUri: null,
      renderKey: null,
      legacyOriginalUri: null,
      createdAt: 1,
      updatedAt: 1,
    };

    try {
      await exportService.generateBatchZip(
        [{ id: 'doc-1', title: 'Beleg', pages: [page] }],
        { dpi: 200, quality: 'medium' },
        'Batch'
      );

      expect(saveAsB64Spy).not.toHaveBeenCalled();
      const writtenB64 = mockWriteFile.mock.calls[0][1] as string;
      const entries = readZip(base64ToUint8(writtenB64));
      expect(entries.has('Beleg.pdf')).toBe(true);
      const pdfBytes = entries.get('Beleg.pdf')!;
      const loaded = await PDFDocument.load(pdfBytes);
      expect(loaded.getPageCount()).toBe(1);
    } finally {
      saveAsB64Spy.mockRestore();
    }
  });

  it('deletes exportDir/<ts>/ on mid-batch failure and on export write errors (SEC4-1)', async () => {
    const page = {
      id: 'p1',
      documentId: 'doc-1',
      pageNumber: 1,
      originalUri: 'file:///orig.jpg',
      previewUri: 'file:///prev.jpg',
      filter: 'auto' as const,
      rotation: 0 as const,
      corners: null,
      pageFormat: 'a4' as const,
      adjustments: { brightness: 0, contrast: 1, sharpness: 0, denoise: false },
      proxyUri: null,
      renderKey: null,
      legacyOriginalUri: null,
      createdAt: 1,
      updatedAt: 1,
    };

    // Mid-batch failure on item 2
    mockRenderForExport
      .mockResolvedValueOnce({ base64: WHITE_JPEG, widthPt: 595.28, heightPt: 841.89 })
      .mockRejectedValueOnce(new Error('render failed on doc 2'));

    await expect(
      exportService.generateBatchZip(
        [
          { id: 'doc-1', title: 'Beleg 1', pages: [page] },
          { id: 'doc-2', title: 'Beleg 2', pages: [page] },
        ],
        { dpi: 200, quality: 'medium' }
      )
    ).rejects.toThrow('render failed on doc 2');

    // freshExportDir deletes EXPORT_DIR once, then catch calls discardExport(dir) -> EXPORT_DIR<ts>/
    const createdDir = mockMakeDir.mock.calls[0][0] as string;
    expect(mockDelete).toHaveBeenCalledWith(createdDir, { idempotent: true });

    // Also verify generateJpg, generateMultiJpgZip, and generateDocxFromPages clean up on failure
    mockDelete.mockClear();
    mockMakeDir.mockClear();
    mockWriteFile.mockRejectedValueOnce(new Error('disk full'));
    await expect(exportService.generateJpg('Scan', page, 0, { dpi: 200, quality: 'medium' })).rejects.toThrow('disk full');
    expect(mockDelete).toHaveBeenCalledWith(mockMakeDir.mock.calls[0][0] as string, { idempotent: true });

    mockDelete.mockClear();
    mockMakeDir.mockClear();
    mockWriteFile.mockRejectedValueOnce(new Error('disk full'));
    await expect(exportService.generateMultiJpgZip('Scan', [page], { dpi: 200, quality: 'medium' })).rejects.toThrow('disk full');
    expect(mockDelete).toHaveBeenCalledWith(mockMakeDir.mock.calls[0][0] as string, { idempotent: true });

    mockDelete.mockClear();
    mockMakeDir.mockClear();
    mockWriteFile.mockRejectedValueOnce(new Error('disk full'));
    await expect(exportService.generateDocxFromPages('Scan', [{ pageNumber: 1, lines: [] }])).rejects.toThrow('disk full');
    expect(mockDelete).toHaveBeenCalledWith(mockMakeDir.mock.calls[0][0] as string, { idempotent: true });
  });
});
