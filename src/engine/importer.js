/**
 * Payroll file importer (Node).
 *
 * Reads .xlsx and .csv payroll extracts into a matrix, then hands off to the
 * shared pure parser in parse.js. The browser demo uses parse.js directly.
 */
import ExcelJS from 'exceljs';
import {
  canon, findHeaderRow, mapHeaders, cellValue, parseCsv, extractEmployees, mappingReport,
} from './parse.js';

export { canon, findHeaderRow, mapHeaders, cellValue, parseCsv, extractEmployees, mappingReport };

/** Read a workbook buffer into a matrix of cell values (first sheet). */
export async function readWorkbook(buffer, filename = '') {
  if (/\.csv$/i.test(filename)) {
    return parseCsv(buffer.toString('utf8'));
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      vals[col - 1] = cellValue(cell.value);
    });
    rows.push(vals);
  });
  return rows;
}

/** Convenience: buffer -> employees. */
export async function importPayroll(buffer, filename) {
  const matrix = await readWorkbook(buffer, filename);
  return extractEmployees(matrix);
}
