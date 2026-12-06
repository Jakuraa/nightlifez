/**
 * Safe CSV cell for exports opened in Excel / Google Sheets / Numbers.
 *
 * Guest names, emails and custom-question answers are attacker-controlled. A
 * cell starting with = + - @ (or TAB / CR) is evaluated as a formula by
 * spreadsheet apps (CSV / formula injection), e.g. =HYPERLINK(...) exfiltrating
 * neighbouring PII. Such cells are prefixed with an apostrophe so they render as
 * text. Plain phone numbers ("+91 98765 43210") are left intact: digits and
 * spaces after an optional "+" cannot form a formula.
 */
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const PLAIN_PHONE = /^\+?[0-9][0-9 ]*$/;

export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (FORMULA_TRIGGER.test(text) && !PLAIN_PHONE.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function csvRow(cells: readonly unknown[]): string {
  return cells.map(csvCell).join(",");
}
