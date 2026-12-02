/// <reference types="node" />
import { describe, expect, it } from '@jest/globals';
import { extractInvoiceData } from '../src/utils/invoiceExtractor';
import {
  buildReceiptSummaryCsv,
  deduplicateBatchPdfNames,
  formatCsvDate,
  MAX_CSV_CELL_LENGTH,
  RECEIPT_CSV_FILENAME,
  sanitizeCsvCell,
} from '../src/utils/receiptCsv';
import { sanitizeFileName } from '../src/db/documentOperations';

describe('receiptCsv (PROD3-1)', () => {
  it('emits UTF-8 BOM, semicolon delimiter, CRLF line endings, and localized headers', () => {
    const csvDe = buildReceiptSummaryCsv(
      [
        {
          title: 'Rechnung Strom',
          date: '15.03.2026',
          folder: 'Steuer 2026',
          tags: ['Strom', 'Absetzbar'],
          invoiceNumber: 'RE-2026-001',
          amountCents: 12345,
          iban: 'DE89 3704 0044 0532 0130 00',
          bic: 'COBADEFFXXX',
          dueDate: '31.03.2026',
          fileName: 'Rechnung Strom.pdf',
        },
      ],
      'de'
    );

    expect(csvDe.startsWith('\uFEFF')).toBe(true);
    const lines = csvDe.slice(1).split('\r\n');
    expect(lines[0]).toBe(
      'Titel;Datum;Ordner;Tags;Rechnungs-Nr.;Betrag (EUR);IBAN;BIC;Fälligkeit;Dateiname'
    );
    expect(lines[1]).toBe(
      'Rechnung Strom;15.03.2026;Steuer 2026;Strom, Absetzbar;RE-2026-001;123,45;DE89 3704 0044 0532 0130 00;COBADEFFXXX;31.03.2026;Rechnung Strom.pdf'
    );

    const csvEn = buildReceiptSummaryCsv(
      [
        {
          title: 'Power Bill',
          date: '2026-03-15',
          amountCents: 12345,
          fileName: 'Power Bill.pdf',
        },
      ],
      'en'
    );
    const enLines = csvEn.slice(1).split('\r\n');
    expect(enLines[0]).toBe(
      'Title;Date;Folder;Tags;Invoice No.;Amount (EUR);IBAN;BIC;Due Date;Filename'
    );
    expect(enLines[1]).toContain(';123.45;');
  });

  it('neutralizes formula injection even with leading spaces or tabs (SEC)', () => {
    const payloads = [
      '=1+1',
      ' =HYPERLINK("http://evil.example","Click")',
      '\t=1+1',
      '  +cmd|\' /C calc\'!A0',
      '-2+3',
      '   -SUM(A1:A2)',
      '@SUM(1+1)',
      '\t@IMPORTXML("x","y")',
    ];
    for (const p of payloads) {
      const sanitized = sanitizeCsvCell(p);
      // Either unquoted starting with ' or quoted starting with "'
      expect(sanitized.startsWith("'") || sanitized.startsWith("\"'")).toBe(true);
    }
    expect(sanitizeCsvCell('Normaler Text')).toBe('Normaler Text');
  });

  it('RFC-4180 quotes cells containing semicolons, quotes, or newlines', () => {
    expect(sanitizeCsvCell('A; B')).toBe('"A; B"');
    expect(sanitizeCsvCell('Sag "Hallo"')).toBe('"Sag ""Hallo"""');
    expect(sanitizeCsvCell('Zeile 1\nZeile 2')).toBe('"Zeile 1\nZeile 2"');
    expect(sanitizeCsvCell('Zeile 1\r\nZeile 2')).toBe('"Zeile 1\r\nZeile 2"');
    expect(sanitizeCsvCell(' =A1;"B"')).toBe('"\' =A1;""B"""');
  });

  it('integrates cleanly with extractInvoiceData fields', () => {
    const ocrText = [
      'Stadtwerke Musterstadt',
      'Rechnungsnummer: INV-9942',
      'Fällig am 15.04.2026',
      'IBAN: DE89370400440532013000',
      'BIC: COBADEFFXXX',
      'Gesamtbetrag: 89,50 EUR',
    ].join('\n');
    const extracted = extractInvoiceData(ocrText);
    const csv = buildReceiptSummaryCsv(
      [
        {
          title: 'Stadtwerke',
          date: formatCsvDate(new Date(2026, 2, 15).getTime(), 'de'),
          folder: 'Nebenkosten',
          tags: ['Energie'],
          invoiceNumber: extracted.invoiceNumber,
          amountCents: extracted.amountCents,
          totalAmount: extracted.totalAmount,
          iban: extracted.ibanFormatted ?? extracted.iban,
          bic: extracted.bic,
          dueDate: extracted.dueDate,
          fileName: 'Stadtwerke.pdf',
        },
      ],
      'de'
    );
    expect(csv).toContain('15.03.2026');
    expect(csv).toContain('INV-9942');
    expect(csv).toContain('89,50');
    expect(csv).toContain('DE89 3704 0044 0532 0130 00');
    expect(csv).toContain('COBADEFFXXX');
    expect(csv).toContain('15.04.2026');
  });

  it('reserves Uebersicht.csv and deduplicates colliding PDF filenames', () => {
    const names = deduplicateBatchPdfNames(
      ['Rechnung', 'Rechnung', 'Uebersicht.csv'],
      sanitizeFileName
    );
    expect(names).toEqual(['Rechnung.pdf', 'Rechnung (2).pdf', 'Uebersicht.csv.pdf']);
    expect(names).not.toContain(RECEIPT_CSV_FILENAME);

    // Explicitly reserving a PDF name forces collision avoidance
    const reserved = deduplicateBatchPdfNames(
      ['Uebersicht', 'Uebersicht'],
      sanitizeFileName,
      [RECEIPT_CSV_FILENAME, 'Uebersicht.pdf']
    );
    expect(reserved).toEqual(['Uebersicht (2).pdf', 'Uebersicht (3).pdf']);
  });

  it('strips NUL, C0 controls (except \\t, \\n, \\r), BiDi overrides, quotes tabs, and bounds length (SEC4-1)', () => {
    // Strips NUL and C0 controls (except \t, \n, \r) and BiDi overrides
    expect(sanitizeCsvCell('Rechnung\u0000\u0007\u001B\u007F 2026')).toBe('Rechnung 2026');
    expect(sanitizeCsvCell('Steuer\u202A\u202E\u2066\u2069Beleg')).toBe('SteuerBeleg');

    // Quotes cells containing \t
    expect(sanitizeCsvCell('Spalte1\tSpalte2')).toBe('"Spalte1\tSpalte2"');

    // Neutralizes leading [=+-@] even after stripping leading controls/BiDi/whitespace
    expect(sanitizeCsvCell('\u0000\u202E\u0007  =HYPERLINK("x")')).toBe("'  =HYPERLINK(\"x\")".replace('"x"', '""x""').replace(/^/, '"').replace(/$/, '"'));
    const formulaWithControls = sanitizeCsvCell('\u0000\u202E\t+1+1');
    expect(formulaWithControls.startsWith('"\'')).toBe(true);
    expect(formulaWithControls).not.toContain('\u0000');
    expect(formulaWithControls).not.toContain('\u202E');

    // Enforces MAX_CSV_CELL_LENGTH
    const longText = 'A'.repeat(MAX_CSV_CELL_LENGTH + 250);
    expect(sanitizeCsvCell(longText)).toHaveLength(MAX_CSV_CELL_LENGTH);
  });
});
