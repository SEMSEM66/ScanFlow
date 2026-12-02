/**
 * Pure deterministic DACH Invoice & Receipt Helper (M0 / PROD-4).
 * Extracts IBAN (Modulo-97 checksum validated), BIC, total EUR amount,
 * invoice number, and due date from recognized OCR text.
 *
 * Zero network, zero third-party ML, 100% on-device and offline.
 */

export interface ExtractedInvoiceData {
  iban: string | null;
  ibanFormatted: string | null;
  bic: string | null;
  totalAmount: string | null;
  amountCents: number | null;
  invoiceNumber: string | null;
  dueDate: string | null;
}

/** ISO 13616 IBAN check (country code, length 15..34, mod-97 = 1). */
export function isValidIban(input: string): boolean {
  const iban = input.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    const digits = code >= 65 ? String(code - 55) : ch;
    for (const d of digits) {
      remainder = (remainder * 10 + (d.charCodeAt(0) - 48)) % 97;
    }
  }
  return remainder === 1;
}

/** Groups an IBAN in blocks of four for display ("DE89 3704 0044 …"). */
export function formatIban(iban: string): string {
  return iban.replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();
}

/** BIC / SWIFT code check: 4 bank + 2 country + 2 location (+ 3 branch). */
export function isValidBic(input: string): boolean {
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(input.toUpperCase());
}

/**
 * Returns true if the extracted data meets the threshold for displaying
 * the "Rechnungsdaten erkannt" summary card (valid IBAN or >= 2 fields).
 */
export function hasDetectedInvoiceData(data: ExtractedInvoiceData): boolean {
  if (data.iban !== null) return true;
  let count = 0;
  if (data.bic !== null) count++;
  if (data.totalAmount !== null) count++;
  if (data.invoiceNumber !== null) count++;
  if (data.dueDate !== null) count++;
  return count >= 2;
}

/**
 * Extracts structured invoice data from OCR text.
 */
export function extractInvoiceData(text: string | null | undefined): ExtractedInvoiceData {
  const empty: ExtractedInvoiceData = {
    iban: null,
    ibanFormatted: null,
    bic: null,
    totalAmount: null,
    amountCents: null,
    invoiceNumber: null,
    dueDate: null,
  };

  if (!text || typeof text !== 'string') return empty;

  const raw = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = raw.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);

  // 1. IBAN Extraction
  let foundIban: string | null = null;
  // First attempt: lines with explicit 'IBAN' label
  const ibanLabelRegex = /(?:IBAN\s*[:\.]?\s*)([A-Z]{2}\s*\d{2}(?:\s*[A-Z0-9]){11,30})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = ibanLabelRegex.exec(raw)) !== null) {
    const cand = m[1].replace(/\s+/g, '').toUpperCase();
    if (isValidIban(cand)) {
      foundIban = cand;
      break;
    }
  }

  // Second attempt: scan words/tokens across text for any valid ISO IBAN
  if (!foundIban) {
    const generalIbanRegex = /\b([A-Z]{2}\d{2}(?:\s*[A-Z0-9]{4}){2,7}(?:\s*[A-Z0-9]{1,4})?)\b/gi;
    while ((m = generalIbanRegex.exec(raw)) !== null) {
      const cand = m[1].replace(/\s+/g, '').toUpperCase();
      if (isValidIban(cand)) {
        foundIban = cand;
        break;
      }
    }
  }

  // 2. BIC Extraction
  let foundBic: string | null = null;
  const bicRegex = /(?:BIC|SWIFT)(?:\s*[:\.]?\s*|\s+)([A-Z0-9]{8}(?:[A-Z0-9]{3})?)\b/i;
  const bicMatch = bicRegex.exec(raw);
  if (bicMatch && isValidBic(bicMatch[1])) {
    foundBic = bicMatch[1].toUpperCase();
  }

  // 3. Total EUR Amount Extraction
  let foundTotal: string | null = null;
  let foundCents: number | null = null;

  // Strict primary labels first, followed by secondary labels
  const primaryAmountLabels = [
    'Gesamtbetrag',
    'Gesamtbrutto',
    'Bruttobetrag',
    'Rechnungsbetrag',
    'Zu zahlen',
    'Zahlbetrag',
    'Endbetrag',
    'Fälliger Betrag',
  ];
  const secondaryAmountLabels = ['Gesamtsumme', 'Summe'];

  const nonGrossNextLineRegex = /^(?:MwSt|USt|Zwischensumme|Netto|Steuer|Subtotal|VAT)\b/i;

  const parseLastAmountMatch = (str: string): { formatted: string; cents: number } | null => {
    // Matches "123,45" or "1.234,56" or "123.45" (excluding date prefixes like "15.12.2026")
    const amountRegex = /(\d{1,6}(?:[.\s]\d{3})*,\d{2}|\d{1,6}\.\d{2})(?![.\d])/g;
    let lastValid: { formatted: string; cents: number } | null = null;
    let amtMatch: RegExpExecArray | null;
    while ((amtMatch = amountRegex.exec(str)) !== null) {
      const numPart = amtMatch[1].replace(/\s+/g, '');
      let cents = 0;
      if (numPart.includes(',')) {
        const clean = numPart.replace(/\./g, '').replace(',', '.');
        cents = Math.round(parseFloat(clean) * 100);
      } else {
        cents = Math.round(parseFloat(numPart) * 100);
      }
      if (!Number.isFinite(cents) || cents <= 0) continue;
      const euros = (cents / 100).toFixed(2).replace('.', ',');
      lastValid = {
        formatted: `${euros} €`,
        cents,
      };
    }
    return lastValid;
  };

  const findTotalByLabels = (labels: string[]): { formatted: string; cents: number } | null => {
    for (const label of labels) {
      const rx = new RegExp(`(?:${label})(?:\\s*[:\\.]|\\s|$)`, 'i');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const lm = rx.exec(line);
        if (!lm) continue;
        const afterLabel = line.slice(lm.index + lm[0].length);
        const sameLine = parseLastAmountMatch(afterLabel);
        if (sameLine) return sameLine;
        if (i + 1 < lines.length && !nonGrossNextLineRegex.test(lines[i + 1])) {
          const nextLine = parseLastAmountMatch(lines[i + 1]);
          if (nextLine) return nextLine;
        }
      }
    }
    return null;
  };

  const totalMatch = findTotalByLabels(primaryAmountLabels) ?? findTotalByLabels(secondaryAmountLabels);
  if (totalMatch) {
    foundTotal = totalMatch.formatted;
    foundCents = totalMatch.cents;
  }

  // 4. Invoice Number Extraction
  let foundInvNum: string | null = null;
  const invNumRegex =
    /(?:Rechnungs-?Nr\.?|Rechnungsnummer|Beleg-?Nr\.?|Rechnung\s+Nr\.?)(?:\s*[:\.]?\s*|\s+)([A-Za-z0-9-_/]{3,32})\b/gi;
  let invMatch: RegExpExecArray | null;
  while ((invMatch = invNumRegex.exec(raw)) !== null) {
    const cand = invMatch[1].trim();
    if (/\d/.test(cand)) {
      foundInvNum = cand;
      break;
    }
  }

  // 5. Due Date Extraction
  let foundDueDate: string | null = null;
  const dueDateRegex =
    /(?:Fällig\s+(?:am|bis)|Zahlbar\s+bis|Fälligkeitsdatum|Zahlungsziel)(?:\s*[:\.]?\s*|\s+)(\d{1,2}\.\d{1,2}\.\d{2,4}|\d{4}-\d{2}-\d{2})/i;
  const dueMatch = dueDateRegex.exec(raw);
  if (dueMatch) {
    foundDueDate = dueMatch[1].trim();
  }

  return {
    iban: foundIban,
    ibanFormatted: foundIban ? formatIban(foundIban) : null,
    bic: foundBic,
    totalAmount: foundTotal,
    amountCents: foundCents,
    invoiceNumber: foundInvNum,
    dueDate: foundDueDate,
  };
}
