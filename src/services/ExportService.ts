import type { PDFDocument } from 'pdf-lib';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { ScanFlowOcr } from '../../modules/scanflow-ocr';
import { deduplicateFileNames, sanitizeFileName } from '../db/documentOperations';
import {
  base64ToUint8,
  buildDocxBase64,
  buildZip,
  uint8ToBase64,
  utf8Encode,
  type DocxPageInput,
  type ZipEntryInput,
} from '../docx';
import { isUnlocked } from '../entitlements';
import {
  buildPdf,
  estimatePdfKb,
  ESTIMATED_PAGE_KB,
  formatPageNumberLabel,
  MAIL_SIZE_LIMITS,
  planMailBudget,
  sanitizeWatermarkText,
  type MailSizePreset,
  type PdfPageNumberOptions,
} from '../imaging/pdf';
import type { OcrLine } from '../ocr/types';
import type { DocumentPage, ExportDpi, ExportFormat, ExportQuality } from '../types';
import { imagePipeline } from './ImagePipelineService';
import { ocrService } from './OcrService';
import { storageService } from './StorageService';
import { extractInvoiceData } from '../utils/invoiceExtractor';
import {
  buildReceiptSummaryCsv,
  deduplicateBatchPdfNames,
  formatCsvDate,
  RECEIPT_CSV_FILENAME,
  type ReceiptCsvRow,
} from '../utils/receiptCsv';
import { safeWarn } from '../utils/safeLog';

export { sanitizeFileName };

export interface ExportOptions {
  dpi: ExportDpi;
  quality: ExportQuality;
  /** Diagonal watermark text, already localized (e.g. "VERTRAULICH"). */
  watermark?: string;
  /** Optional bottom-right corner page numbers ("1 / N" or "Seite 1 von N"). */
  pageNumbers?: PdfPageNumberOptions;
  /** Optional PDF user/owner password (encrypted via iOS PDFKit in the installed app). */
  password?: string;
  /**
   * Recognized text of a page for the invisible PDF text layer (searchable
   * PDF); null / errors → page without text layer.
   */
  textForPage?: (page: DocumentPage, index: number) => Promise<OcrLine[] | null>;
  onProgress?: (done: number, total: number) => void;
  /** Optional mail size limit preset ('2mb', '5mb', '10mb'). */
  mailPreset?: MailSizePreset;
  /** Custom maximum byte cap for budget planning. */
  maxBytes?: number;
}

/**
 * The per-export folder (`<exportDir><timestamp>/`) containing `uri`, or the
 * file itself when it lies directly in the export directory; null for
 * anything outside it (never delete foreign files).
 */
export function exportFolderOf(uri: string, exportDir: string): string | null {
  if (!exportDir || !uri.startsWith(exportDir) || uri.includes('..')) return null;
  const rest = uri.slice(exportDir.length);
  if (rest.length === 0) return null;
  const slash = rest.indexOf('/');
  return slash > 0 ? `${exportDir}${rest.slice(0, slash + 1)}` : uri;
}

export class ExportService {
  /** True when native iOS PDFKit password encryption is available (installed IPA). */
  get canEncryptPdf(): boolean {
    return (
      isUnlocked('pdf_password') &&
      ScanFlowOcr !== null &&
      typeof ScanFlowOcr.encryptPdfAsync === 'function'
    );
  }

  private async freshExportDir(): Promise<string> {
    // Old export files are no longer needed once a new export starts.
    await FileSystem.deleteAsync(storageService.exportDir, { idempotent: true });
    const dir = `${storageService.exportDir}${Date.now()}/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    return dir;
  }

  /**
   * Renders every page from its original (crop, perspective, filter, rotation,
   * adjustments) at the chosen DPI and writes a PDF with exactly one
   * full-bleed image per page at the exact page size (A4 / Letter / custom),
   * plus an invisible text layer where recognized text is available.
   *
   * When `opts.password` is set, the unencrypted PDF is written to a temporary
   * file inside the export folder, encrypted via iOS PDFKit (`encryptPdfAsync`),
   * verified (`isEncrypted && isLocked`), and the unencrypted temp file is deleted.
   */
  async generatePdf(title: string, pages: DocumentPage[], opts: ExportOptions): Promise<string> {
    const dir = await this.freshExportDir();
    const target = `${dir}${sanitizeFileName(title)}.pdf`;
    const wantsPassword = typeof opts.password === 'string' && opts.password.length > 0;
    const rawTarget = wantsPassword ? `${dir}__unencrypted_${Date.now()}.pdf` : target;

    try {
      let rawUri = rawTarget;
      try {
        const doc = await this.renderPdfDocument(title, pages, opts);
        const b64 = await doc.saveAsBase64();
        await FileSystem.writeAsStringAsync(rawTarget, b64, { encoding: FileSystem.EncodingType.Base64 });
      } catch (err) {
        safeWarn('[ExportService] pdf-lib export failed, falling back to expo-print', err);
        rawUri = await this.generatePdfWithPrint(title, pages, opts, dir, wantsPassword ? rawTarget : undefined);
      }

      if (!wantsPassword) {
        return rawUri;
      }

      try {
        const native = ScanFlowOcr;
        if (!native || typeof native.encryptPdfAsync !== 'function') {
          throw new Error('PDF password encryption requires the native ScanFlow module.');
        }
        const encrypted = await native.encryptPdfAsync(rawUri, target, opts.password!);
        if (!encrypted || !encrypted.isEncrypted || !encrypted.isLocked) {
          await FileSystem.deleteAsync(target, { idempotent: true });
          throw new Error('Encrypted PDF failed post-write lock verification.');
        }
        return target;
      } finally {
        await FileSystem.deleteAsync(rawUri, { idempotent: true });
      }
    } catch (err) {
      await this.discardExport(dir);
      throw err;
    }
  }

  private async renderPdfDocument(
    title: string,
    pages: DocumentPage[],
    opts: ExportOptions
  ): Promise<PDFDocument> {
    const budgetLimit = opts.maxBytes ?? (opts.mailPreset && opts.mailPreset !== 'none' ? MAIL_SIZE_LIMITS[opts.mailPreset] : undefined);
    const plan = budgetLimit
      ? planMailBudget(pages.length, budgetLimit, {
          hasTextLayer: !!opts.textForPage,
          hasPassword: !!opts.password,
        })
      : null;

    let usedImageBytes = 0;
    let remainingTextLayerReserve = plan ? plan.textLayerOverheadBytes : 0;
    return buildPdf(
      pages.length,
      async (i) => {
        const text = await this.pageText(pages[i], i, opts);
        let r;
        if (plan) {
          if (!text || text.length === 0) {
            remainingTextLayerReserve = Math.max(0, remainingTextLayerReserve - 25 * 1024);
          }
          const remainingPages = pages.length - i;
          const overhead =
            plan.pdfOverheadBytes +
            plan.encryptionOverheadBytes +
            remainingTextLayerReserve;
          const dynamicBudget = Math.max(
            30 * 1024,
            Math.floor((plan.maxBytes * 0.95 - overhead - usedImageBytes) / remainingPages)
          );
          r = await imagePipeline.renderForExportBudget(pages[i], dynamicBudget, plan.plannedDpi, plan.plannedQuality);
          usedImageBytes += Math.round((r.base64.length * 3) / 4);
        } else {
          r = await imagePipeline.renderForExport(pages[i], opts.dpi, opts.quality);
        }
        return { jpeg: r.base64, widthPt: r.widthPt, heightPt: r.heightPt, text };
      },
      {
        title,
        watermark: opts.watermark ? sanitizeWatermarkText(opts.watermark) || undefined : undefined,
        pageNumbers: opts.pageNumbers,
        onProgress: opts.onProgress,
      }
    );
  }

  /**
   * Serial multi-document batch export: generates each document's PDF one by one
   * and packages all PDFs (plus optional `Uebersicht.csv`) into a single `.zip` archive.
   */
  async generateBatchZip(
    items: {
      title: string;
      pages: DocumentPage[];
      id?: string;
      folderId?: string | null;
      tags?: string[];
      createdAt?: number;
    }[],
    opts: ExportOptions,
    archiveTitle = 'ScanFlow-Export',
    options?: {
      includeReceiptCsv?: boolean;
      locale?: 'de' | 'en';
      folderNames?: ReadonlyMap<string, string>;
    }
  ): Promise<string> {
    if (items.length === 0) {
      throw new Error('generateBatchZip: no documents to export');
    }
    const dir = await this.freshExportDir();
    try {
      const includeCsv = Boolean(options?.includeReceiptCsv);
      const locale = options?.locale ?? 'de';
      const fileNames = includeCsv
        ? deduplicateBatchPdfNames(items.map((item) => item.title), sanitizeFileName)
        : deduplicateFileNames(items.map((item) => item.title), '.pdf', sanitizeFileName);

      const zipEntries: ZipEntryInput[] = [];
      const csvRows: ReceiptCsvRow[] = [];

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        opts.onProgress?.(i + 1, items.length);
        const doc = await this.renderPdfDocument(item.title, item.pages, {
          ...opts,
          onProgress: undefined,
        });
        zipEntries.push({
          name: fileNames[i],
          data: await doc.save(),
        });

        if (includeCsv) {
          const docId = item.id ?? item.pages[0]?.documentId;
          let redactedText = '';
          if (docId) {
            try {
              const textMap = await ocrService.textForDocument(docId, item.pages);
              redactedText = item.pages
                .map((p) => textMap.get(p.id)?.text ?? '')
                .filter((t) => t.length > 0)
                .join('\n');
            } catch (err) {
              safeWarn(`[ExportService] CSV OCR read skipped for ${docId}`, err);
            }
          }
          const invoice = extractInvoiceData(redactedText);
          const folderName = item.folderId ? options?.folderNames?.get(item.folderId) ?? '' : '';
          csvRows.push({
            title: item.title,
            date: formatCsvDate(item.createdAt, locale),
            folder: folderName,
            tags: item.tags ?? [],
            invoiceNumber: invoice.invoiceNumber,
            amountCents: invoice.amountCents,
            totalAmount: invoice.totalAmount,
            iban: invoice.ibanFormatted ?? invoice.iban,
            bic: invoice.bic,
            dueDate: invoice.dueDate,
            fileName: fileNames[i],
          });
        }
      }

      if (includeCsv) {
        const csvString = buildReceiptSummaryCsv(csvRows, locale);
        zipEntries.push({
          name: RECEIPT_CSV_FILENAME,
          data: utf8Encode(csvString),
        });
      }

      const zipBytes = buildZip(zipEntries);
      zipEntries.length = 0;
      const target = `${dir}${sanitizeFileName(archiveTitle)}.zip`;
      await FileSystem.writeAsStringAsync(target, uint8ToBase64(zipBytes), {
        encoding: FileSystem.EncodingType.Base64,
      });
      return target;
    } catch (err) {
      await this.discardExport(dir);
      throw err;
    }
  }

  /** Text layer of one page; a failing recognition only costs this page its text layer. */
  private async pageText(page: DocumentPage, index: number, opts: ExportOptions): Promise<OcrLine[] | null> {
    if (!opts.textForPage) return null;
    try {
      return await opts.textForPage(page, index);
    } catch (err) {
      safeWarn(`[ExportService] No text layer for page ${index + 1}`, err);
      return null;
    }
  }

  /**
   * Fallback: expo-print. One page size for the whole document (the size of
   * the first page); the rendered images still fill each page edge to edge.
   */
  private async generatePdfWithPrint(
    title: string,
    pages: DocumentPage[],
    opts: ExportOptions,
    dir: string,
    overrideTarget?: string
  ): Promise<string> {
    const parts: string[] = [];
    let size = { widthPt: 595.28, heightPt: 841.89 };
    const cleanWatermark = opts.watermark ? sanitizeWatermarkText(opts.watermark) : '';
    for (let i = 0; i < pages.length; i++) {
      const r = await imagePipeline.renderForExport(pages[i], opts.dpi, opts.quality);
      if (i === 0) size = { widthPt: r.widthPt, heightPt: r.heightPt };
      const wm = cleanWatermark ? `<div class="wm">${escapeHtml(cleanWatermark)}</div>` : '';
      const pn = opts.pageNumbers
        ? `<div class="pn">${escapeHtml(formatPageNumberLabel(i + 1, pages.length, opts.pageNumbers))}</div>`
        : '';
      parts.push(`<div class="page"><img src="data:image/jpeg;base64,${r.base64}" />${wm}${pn}</div>`);
      opts.onProgress?.(i + 1, pages.length);
    }
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title>
<style>
@page { size: ${size.widthPt}pt ${size.heightPt}pt; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
.page { width: ${size.widthPt}pt; height: ${size.heightPt}pt; position: relative; overflow: hidden; page-break-after: always; }
.page:last-child { page-break-after: avoid; }
img { width: 100%; height: 100%; object-fit: fill; display: block; }
.wm { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-45deg); font: 800 48px -apple-system, sans-serif; color: rgba(220,20,60,0.2); white-space: nowrap; }
.pn { position: absolute; right: 20pt; bottom: 14pt; font: 400 8.5pt Helvetica, -apple-system, sans-serif; color: rgb(115,115,122); white-space: nowrap; }
</style></head><body>${parts.join('')}</body></html>`;
    const { uri } = await Print.printToFileAsync({ html, width: size.widthPt, height: size.heightPt });
    const target = overrideTarget ?? `${dir}${sanitizeFileName(title)}.pdf`;
    try {
      await FileSystem.moveAsync({ from: uri, to: target });
    } catch (err) {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      throw err;
    }
    return target;
  }

  /** Renders one page as JPG at the chosen DPI / quality. */
  async generateJpg(title: string, page: DocumentPage, pageIndex: number, opts: ExportOptions): Promise<string> {
    const dir = await this.freshExportDir();
    try {
      const r = await imagePipeline.renderForExport(page, opts.dpi, opts.quality);
      const target = `${dir}${sanitizeFileName(title)}${pageIndex > 0 ? `-${pageIndex + 1}` : ''}.jpg`;
      await FileSystem.writeAsStringAsync(target, r.base64, { encoding: FileSystem.EncodingType.Base64 });
      opts.onProgress?.(1, 1);
      return target;
    } catch (err) {
      await this.discardExport(dir);
      throw err;
    }
  }

  /** Renders multiple pages as JPGs and packages them into a ZIP archive. */
  async generateMultiJpgZip(title: string, pages: DocumentPage[], opts: ExportOptions): Promise<string> {
    const dir = await this.freshExportDir();
    try {
      const zipEntries: ZipEntryInput[] = [];
      const padLen = Math.max(2, String(pages.length).length);
      for (let i = 0; i < pages.length; i++) {
        opts.onProgress?.(i + 1, pages.length);
        const r = await imagePipeline.renderForExport(pages[i], opts.dpi, opts.quality);
        const pageNumStr = String(i + 1).padStart(padLen, '0');
        zipEntries.push({
          name: `${sanitizeFileName(title)}-${pageNumStr}.jpg`,
          data: base64ToUint8(r.base64),
        });
      }
      const zipBytes = buildZip(zipEntries);
      zipEntries.length = 0;
      const target = `${dir}${sanitizeFileName(title)}.zip`;
      await FileSystem.writeAsStringAsync(target, uint8ToBase64(zipBytes), {
        encoding: FileSystem.EncodingType.Base64,
      });
      return target;
    } catch (err) {
      await this.discardExport(dir);
      throw err;
    }
  }

  /**
   * Generates an editable OpenXML Word (.docx) file from a ScanFlow document's
   * pages using their recognized text lines.
   */
  async generateDocx(
    title: string,
    pages: DocumentPage[],
    opts: ExportOptions,
    emptyPageNote?: string
  ): Promise<string> {
    const docxPages: DocxPageInput[] = [];
    for (let i = 0; i < pages.length; i++) {
      const lines = await this.pageText(pages[i], i, opts);
      docxPages.push({
        pageNumber: i + 1,
        lines: lines ?? [],
      });
      opts.onProgress?.(i + 1, pages.length);
    }
    return this.generateDocxFromPages(title, docxPages, emptyPageNote);
  }

  /**
   * Writes an editable OpenXML Word (.docx) file inside the temporary export
   * directory from extracted or recognized page text inputs.
   */
  async generateDocxFromPages(
    title: string,
    pages: DocxPageInput[],
    emptyPageNote?: string
  ): Promise<string> {
    const dir = await this.freshExportDir();
    try {
      const target = `${dir}${sanitizeFileName(title)}.docx`;
      const b64 = buildDocxBase64({
        title,
        pages,
        emptyPageNote,
      });
      await FileSystem.writeAsStringAsync(target, b64, { encoding: FileSystem.EncodingType.Base64 });
      return target;
    } catch (err) {
      await this.discardExport(dir);
      throw err;
    }
  }

  /**
   * Native iOS share sheet. The exported file is deleted as soon as the sheet
   * is closed (expo-sharing resolves on dismissal, after the target app or
   * "Save to Files" has taken its copy) – no readable PDF/JPG/DOCX copy stays
   * in the app cache.
   *
   * JPGs are shared without a declared type: expo-sharing re-stages a file
   * whose extension differs from the type's preferred one ("public.jpeg" →
   * .jpeg) as a hard link "Scan.jpg.jpeg" in its own cache, which would
   * survive the deletion below until the next share. iOS derives the type
   * from the .jpg extension.
   */
  async shareDocument(uri: string, format: ExportFormat | 'zip', dialogTitle?: string): Promise<void> {
    try {
      const isAvailable = await Sharing.isAvailableAsync();
      if (!isAvailable) throw new Error('Sharing is not available on this device.');
      const shareOptions =
        format === 'pdf'
          ? { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle }
          : format === 'docx'
            ? {
                mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                UTI: 'org.openxmlformats.wordprocessingml.document',
                dialogTitle,
              }
            : format === 'zip'
              ? {
                  mimeType: 'application/zip',
                  UTI: 'public.zip-archive',
                  dialogTitle,
                }
              : { dialogTitle };
      await Sharing.shareAsync(uri, shareOptions);
    } finally {
      await this.discardExport(uri);
    }
  }

  /** Deletes an export (its whole per-export folder below the export directory). */
  async discardExport(uri: string): Promise<void> {
    const target = exportFolderOf(uri, storageService.exportDir);
    if (!target) return;
    try {
      await FileSystem.deleteAsync(target, { idempotent: true });
    } catch (err) {
      safeWarn('[ExportService] Could not delete the exported file:', err);
    }
  }

  /** Estimated size (rough, from measured JPEG sizes per page). */
  estimateBytes(
    pageCount: number,
    format: ExportFormat | 'zip',
    dpi: ExportDpi,
    quality: ExportQuality,
    mailPreset?: MailSizePreset,
    pageFilters?: (string | undefined)[]
  ): number {
    if (mailPreset && mailPreset !== 'none') {
      return Math.min(
        MAIL_SIZE_LIMITS[mailPreset],
        estimatePdfKb(pageCount, dpi, quality, pageFilters) * 1024
      );
    }
    if (format === 'docx') {
      return Math.max(12, pageCount * 6) * 1024;
    }
    if (format === 'jpg') {
      const kb = (ESTIMATED_PAGE_KB[dpi] ?? ESTIMATED_PAGE_KB[200])[quality];
      return pageCount > 1 ? Math.round(pageCount * kb * 1024) : Math.round(kb * 1024);
    }
    const kb = estimatePdfKb(pageCount, dpi, quality, pageFilters);
    return kb * 1024;
  }

  formatBytes(bytes: number, locale: 'de' | 'en'): string {
    const sep = (s: string) => (locale === 'de' ? s.replace('.', ',') : s);
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${sep((bytes / (1024 * 1024)).toFixed(1))} MB`;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

export const exportService = new ExportService();
