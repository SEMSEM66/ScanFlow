/**
 * Pure deterministic DACH Steuer- & Beleg-Paket CSV builder (PROD3-1).
 * Zero React or Expo imports. Emits Excel-DE compatible UTF-8 BOM + semicolon CSV.
 */

export const RECEIPT_CSV_FILENAME = 'Uebersicht.csv';

export interface ReceiptCsvRow {
  title: string;
  date: string;
  folder?: string | null;
  tags?: string[] | string | null;
  invoiceNumber?: string | null;
  amountCents?: number | null;
  totalAmount?: string | null;
  iban?: string | null;
  bic?: string | null;
  dueDate?: string | null;
  fileName: string;
}

const HEADERS_DE = [
  'Titel',
  'Datum',
  'Ordner',
  'Tags',
  'Rechnungs-Nr.',
  'Betrag (EUR)',
  'IBAN',
  'BIC',
  'Fälligkeit',
  'Dateiname',
] as const;

const HEADERS_EN = [
  'Title',
  'Date',
  'Folder',
  'Tags',
  'Invoice No.',
  'Amount (EUR)',
  'IBAN',
  'BIC',
  'Due Date',
  'Filename',
] as const;

export const MAX_CSV_CELL_LENGTH = 1000;

const FORMULA_TRIGGER_CHARS = new Set(['=', '+', '-', '@']);
// Strip NUL, C0 controls (except \t, \n, \r), DEL, and Unicode BiDi override/isolate controls
const UNSAFE_CSV_CONTROLS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Strips unsafe control/BiDi characters, bounds length to `MAX_CSV_CELL_LENGTH`,
 * neutralizes spreadsheet formula injection (inspecting `trimStart()` so leading
 * spaces/tabs cannot bypass), and applies RFC-4180 quoting for `;`, `"`, `\t`, `\r`, `\n`.
 */
export function sanitizeCsvCell(value: string | null | undefined): string {
  const raw = value == null ? '' : String(value);
  const cleaned = raw.replace(UNSAFE_CSV_CONTROLS_RE, '');
  const bounded =
    cleaned.length > MAX_CSV_CELL_LENGTH ? cleaned.slice(0, MAX_CSV_CELL_LENGTH) : cleaned;
  const trimmed = bounded.trimStart();
  const neutralized =
    trimmed.length > 0 && FORMULA_TRIGGER_CHARS.has(trimmed[0]) ? `'${bounded}` : bounded;

  if (/[;"\t\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/** Formats an invoice amount in EUR using German decimal comma or English dot. */
export function formatCsvAmountEur(
  amountCents: number | null | undefined,
  totalAmount: string | null | undefined,
  locale: 'de' | 'en'
): string {
  if (typeof amountCents === 'number' && Number.isFinite(amountCents)) {
    const fixed = (amountCents / 100).toFixed(2);
    return locale === 'de' ? fixed.replace('.', ',') : fixed;
  }
  if (!totalAmount) return '';
  return totalAmount;
}

/** Formats an epoch-ms timestamp as DD.MM.YYYY (de) or YYYY-MM-DD (en). */
export function formatCsvDate(timestampMs: number | undefined, locale: 'de' | 'en'): string {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) return '';
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return locale === 'de' ? `${dd}.${mm}.${yyyy}` : `${yyyy}-${mm}-${dd}`;
}

/**
 * Deduplicates PDF filenames while reserving `Uebersicht.csv` (case-insensitive)
 * so no document title can collide with the bundled CSV entry in a batch ZIP.
 */
export function deduplicateBatchPdfNames(
  titles: readonly string[],
  sanitize: (title: string) => string,
  reservedNames: readonly string[] = [RECEIPT_CSV_FILENAME]
): string[] {
  const used = new Set<string>(reservedNames.map((n) => n.toLowerCase()));
  return titles.map((rawTitle) => {
    const base = sanitize(rawTitle);
    let candidate = `${base}.pdf`;
    let n = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${base} (${n}).pdf`;
      n++;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/**
 * Builds an Excel-DE safe CSV summary with UTF-8 BOM (`\uFEFF`), `;` delimiter,
 * `\r\n` line endings, localized headers, and formula-injection protection.
 */
export function buildReceiptSummaryCsv(rows: ReceiptCsvRow[], locale: 'de' | 'en'): string {
  const headers = locale === 'de' ? HEADERS_DE : HEADERS_EN;
  const lines: string[] = [headers.map((h) => sanitizeCsvCell(h)).join(';')];

  for (const row of rows) {
    const tagsStr = Array.isArray(row.tags) ? row.tags.join(', ') : (row.tags ?? '');
    const amountStr = formatCsvAmountEur(row.amountCents, row.totalAmount, locale);
    const cells = [
      row.title,
      row.date,
      row.folder ?? '',
      tagsStr,
      row.invoiceNumber ?? '',
      amountStr,
      row.iban ?? '',
      row.bic ?? '',
      row.dueDate ?? '',
      row.fileName,
    ];
    lines.push(cells.map((c) => sanitizeCsvCell(c)).join(';'));
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
