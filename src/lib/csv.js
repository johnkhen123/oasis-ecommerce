// CSV export helpers shared by the sales, report and inventory screens.
// Only the rows handed in are written, so an exported file always matches the
// filtered table the manager is looking at. Values are quoted and embedded
// quotes are doubled, which keeps commas, quotes and line breaks intact.

export function toCsv(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';

  return rows
    .map((row) =>
      row
        .map((value) => `"${String(value ?? '').replace(/"/g, '""')}"`)
        .join(',')
    )
    .join('\r\n');
}

export function downloadCsv(filename, rows) {
  const csv = toCsv(rows);
  if (!csv) return false;

  // A UTF-8 BOM keeps ₱ and accented names readable when the file is opened in
  // Excel on Windows.
  const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return true;
}

export function csvFilename(prefix, suffix = '') {
  const stamp = new Date().toISOString().slice(0, 10);
  const part = suffix ? `-${String(suffix).replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}` : '';
  return `${prefix}${part}-${stamp}.csv`;
}
