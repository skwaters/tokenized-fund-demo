// CSV export. Pure functions, no DOM.

/**
 * One cell, quoted as RFC 4180 requires: a cell holding a comma, a double quote or a line break
 * is wrapped in double quotes, and any double quote inside it is doubled.
 *
 * A cell that starts with =, +, - or @ is treated by spreadsheet programs as a formula. Such a
 * cell gets a leading apostrophe so that it opens as text. Nothing the contracts emit starts that
 * way today, but an export that a compliance team opens in a spreadsheet should not depend on that.
 */
export function csvCell(value: string): string {
  let text = value;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** A whole file: a header row, then one line per row, with CRLF line endings. */
export function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
  return lines.join('\r\n') + '\r\n';
}
