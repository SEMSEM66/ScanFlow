import { describe, expect, it } from '@jest/globals';
import {
  extractInvoiceData,
  formatIban,
  hasDetectedInvoiceData,
  isValidBic,
  isValidIban,
} from '../src/utils/invoiceExtractor';

describe('DACH Invoice & Receipt Extractor', () => {
  // Valid Deutsche Bank demo IBAN (Mod-97 = 1)
  const VALID_DE_IBAN = 'DE89370400440532013000';
  const VALID_DE_IBAN_SPACED = 'DE89 3704 0044 0532 0130 00';
  const INVALID_IBAN = 'DE89370400440532013001'; // checksum fails

  describe('IBAN validation', () => {
    it('validates ISO 13616 Modulo-97 checksums accurately', () => {
      expect(isValidIban(VALID_DE_IBAN)).toBe(true);
      expect(isValidIban(VALID_DE_IBAN_SPACED)).toBe(true);
      expect(isValidIban(INVALID_IBAN)).toBe(false);
      expect(isValidIban('NOT AN IBAN')).toBe(false);
      expect(isValidIban('')).toBe(false);
    });

    it('formats IBAN with 4-character blocks', () => {
      expect(formatIban(VALID_DE_IBAN)).toBe('DE89 3704 0044 0532 0130 00');
    });
  });

  describe('BIC validation', () => {
    it('validates 8 and 11 character SWIFT/BIC codes', () => {
      expect(isValidBic('DEUTDEDDFXX')).toBe(true);
      expect(isValidBic('DEUTDEDD')).toBe(true);
      expect(isValidBic('INVALID')).toBe(false);
    });
  });

  describe('Invoice data extraction from OCR text', () => {
    it('extracts all structured fields from a complete German invoice', () => {
      const text = `
Musterfirma GmbH
Hauptstraße 12, 10115 Berlin

RECHNUNG
Rechnungs-Nr.: RE-2026-4401
Datum: 29.11.2026
Lieferdatum: 28.11.2026

Positionen:
1. Webdesign Beratung      1.000,00 EUR
2. Domain Hosting            150,00 EUR

Nettobetrag: 1.150,00 EUR
MwSt. 19%:     218,50 EUR
Gesamtbetrag: 1.368,50 €

Bitte überweisen Sie den Rechnungsbetrag bis zum Fälligkeitsdatum.
Zahlbar bis: 15.12.2026

Bankverbindung:
IBAN: DE89 3704 0044 0532 0130 00
BIC: DEUTDEDDXXX
      `.trim();

      const data = extractInvoiceData(text);
      expect(data.iban).toBe(VALID_DE_IBAN);
      expect(data.ibanFormatted).toBe('DE89 3704 0044 0532 0130 00');
      expect(data.bic).toBe('DEUTDEDDXXX');
      expect(data.totalAmount).toBe('1368,50 €');
      expect(data.amountCents).toBe(136850);
      expect(data.invoiceNumber).toBe('RE-2026-4401');
      expect(data.dueDate).toBe('15.12.2026');
      expect(hasDetectedInvoiceData(data)).toBe(true);
    });

    it('extracts amount when labeled "Zu zahlen" or "Rechnungsbetrag"', () => {
      const text = `
Telekom Deutschland GmbH
Rechnungsnummer: 99120488
Zu zahlen: 49,95 €
Fällig am: 05.12.2026
IBAN: DE89 3704 0044 0532 0130 00
      `.trim();

      const data = extractInvoiceData(text);
      expect(data.totalAmount).toBe('49,95 €');
      expect(data.amountCents).toBe(4995);
      expect(data.invoiceNumber).toBe('99120488');
      expect(data.dueDate).toBe('05.12.2026');
    });

    it('rejects invalid IBANs and ignores them', () => {
      const text = `
Handwerker Rechnung
Rechnungs-Nr: 5542
IBAN: ${INVALID_IBAN}
Endbetrag: 250,00 EUR
      `.trim();

      const data = extractInvoiceData(text);
      expect(data.iban).toBeNull();
      expect(data.totalAmount).toBe('250,00 €');
      expect(data.invoiceNumber).toBe('5542');
      // 2 fields detected (amount + invoiceNumber)
      expect(hasDetectedInvoiceData(data)).toBe(true);
    });

    it('returns empty results on plain text without invoice indicators', () => {
      const text = 'Das ist eine normale Notiz vom Meeting am Montag. Keine Rechnungsdaten hier.';
      const data = extractInvoiceData(text);
      expect(data.iban).toBeNull();
      expect(data.totalAmount).toBeNull();
      expect(data.invoiceNumber).toBeNull();
      expect(hasDetectedInvoiceData(data)).toBe(false);
    });

    it('safely handles null and empty text', () => {
      expect(extractInvoiceData(null).iban).toBeNull();
      expect(extractInvoiceData('').iban).toBeNull();
      expect(hasDetectedInvoiceData(extractInvoiceData(undefined))).toBe(false);
    });

    it('extracts rightmost gross amount on single-line net + VAT + gross and supports Bruttobetrag/Gesamtbrutto', () => {
      const singleLine = extractInvoiceData('Gesamtbetrag netto 100,00 € MwSt 19,00 € Brutto 119,00 €');
      expect(singleLine.totalAmount).toBe('119,00 €');
      expect(singleLine.amountCents).toBe(11900);

      const brutto = extractInvoiceData('Bruttobetrag: 238,00 EUR');
      expect(brutto.totalAmount).toBe('238,00 €');
      expect(brutto.amountCents).toBe(23800);

      const gesamtBrutto = extractInvoiceData('Gesamtbrutto 59,50 €');
      expect(gesamtBrutto.totalAmount).toBe('59,50 €');
      expect(gesamtBrutto.amountCents).toBe(5950);
    });

    it('extracts split-line table total while skipping non-gross next lines like MwSt/Netto/Zwischensumme', () => {
      const splitTable = extractInvoiceData(`
        Zwischensumme
        100,00 €
        Gesamtbetrag
        119,00 €
      `);
      expect(splitTable.totalAmount).toBe('119,00 €');
      expect(splitTable.amountCents).toBe(11900);

      const vatAfterLabel = extractInvoiceData(`
        Gesamtbetrag
        MwSt 19,00 €
        Bruttobetrag: 119,00 €
      `);
      expect(vatAfterLabel.totalAmount).toBe('119,00 €');
      expect(vatAfterLabel.amountCents).toBe(11900);

      const onlyVatAfterLabel = extractInvoiceData(`
        Gesamtbetrag
        USt 19,00 €
      `);
      expect(onlyVatAfterLabel.totalAmount).toBeNull();
    });

    it('rejects invoiceNumber candidates without digits such as stop-words', () => {
      const stopWord = extractInvoiceData('Rechnungsnummer vom 01.12.2026');
      expect(stopWord.invoiceNumber).toBeNull();

      const stopWordThenReal = extractInvoiceData('Rechnungsnummer vom 01.12.2026\nRechnungs-Nr.: INV-2026-99');
      expect(stopWordThenReal.invoiceNumber).toBe('INV-2026-99');
    });
  });
});
