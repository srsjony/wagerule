/**
 * Payroll parsing — pure ESM, no Node or ExcelJS dependency.
 *
 * Shared by the server importer and the in-browser demo: header detection,
 * column mapping, CSV parsing and row extraction all live here.
 */
import { COMPONENTS, num } from './wages.js';

/** Canonicalise a header: lowercase, strip punctuation and spacing. */
export function canon(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ALIASES = {
  employeeId: ['employee id', 'emp id', 'emp code', 'employee code', 'staff id', 'staff code', 'employee no', 'emp no', 'code', 'id', 'employee number'],
  name: ['name', 'employee name', 'emp name', 'staff name', 'employee', 'full name'],
  designation: ['designation', 'role', 'job title', 'title', 'position', 'grade'],
  department: ['department', 'dept', 'function', 'division'],
  location: ['location', 'state', 'branch', 'city', 'site', 'unit'],
  yearsOfService: ['years of service', 'service years', 'years', 'tenure', 'doj years', 'service', 'experience'],
  minWage: ['minimum wage', 'min wage', 'statutory minimum wage'],
  pfApplicable: ['pf applicable', 'pf', 'epf applicable'],
  esiApplicable: ['esi applicable', 'esi'],
  basic: ['basic', 'basic pay', 'basic salary', 'basic wage', 'basic da', 'basic + da', 'basic and da'],
  da: ['da', 'dearness allowance', 'dearness pay'],
  retaining: ['retaining allowance', 'retaining'],
  hra: ['hra', 'house rent allowance', 'house rent', 'rent allowance'],
  conveyance: ['conveyance', 'conveyance allowance', 'transport allowance', 'travel allowance'],
  special: ['special allowance', 'special pay', 'special', 'flexi allowance', 'other allowance special'],
  other: ['other allowances', 'other allowance', 'other', 'misc allowance', 'sundry allowance'],
  lta: ['lta', 'leave travel allowance', 'leave travel'],
  medical: ['medical allowance', 'medical', 'medical reimbursement allowance'],
  inKind: ['in kind', 'inkind', 'in kind benefit', 'food coupon', 'meal voucher', 'sodexo', 'food allowance in kind'],
  employerPf: ['employer pf', 'employer pf contribution', 'pf employer', 'employer epf', 'employer contribution pf'],
  gratuity: ['gratuity', 'gratuity provision', 'gratuity accrual'],
  reimbursement: ['reimbursement', 'reimbursements', 'reimbursement pay', 'bill reimbursement'],
  variable: ['variable', 'variable pay', 'incentive', 'incentives', 'variable incentive', 'bonus variable', 'performance pay'],
  esop: ['esop', 'esops', 'equity', 'stock options'],
};

function buildHeaderMap() {
  const map = new Map();
  for (const [key, list] of Object.entries(ALIASES)) {
    for (const a of list) map.set(canon(a), key);
  }
  return map;
}

const HEADER_MAP = buildHeaderMap();

function headerScore(row) {
  if (!row) return 0;
  let hits = 0;
  for (const cell of row) {
    if (cell === null || cell === undefined) continue;
    if (HEADER_MAP.has(canon(cell))) hits += 1;
  }
  return hits;
}

/** Find the header row index: the row with the most recognised headers. */
export function findHeaderRow(rows) {
  let best = -1;
  let bestScore = 0;
  const limit = Math.min(rows.length, 25);
  for (let i = 0; i < limit; i += 1) {
    const s = headerScore(rows[i]);
    if (s > bestScore) { bestScore = s; best = i; }
  }
  return { index: best, score: bestScore };
}

/** Map header cells to WageRule keys; unknown headers are reported, not guessed. */
export function mapHeaders(headerRow) {
  const mapping = {};
  const unknown = [];
  headerRow.forEach((cell, idx) => {
    const c = canon(cell);
    if (!c) return;
    const key = HEADER_MAP.get(c);
    if (key) {
      if (!(key in mapping)) mapping[key] = idx;
    } else {
      unknown.push(String(cell));
    }
  });
  return { mapping, unknown };
}

export function cellValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if ('result' in v) return v.result ?? '';
    if ('text' in v) return v.text ?? '';
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    return '';
  }
  return v;
}

/** Parse a CSV string into rows of cells. Handles quoted fields. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch === '\r') { /* skip */ }
    else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/**
 * Turn a matrix into normalised employee rows.
 * Returns { rows, mapping, unknown, headerIndex, skipped, totalRows }.
 */
export function extractEmployees(matrix) {
  if (!matrix.length) {
    return { rows: [], mapping: {}, unknown: [], headerIndex: -1, skipped: 0, totalRows: 0, error: 'The file is empty.' };
  }
  const { index, score } = findHeaderRow(matrix);
  if (index < 0 || score < 2) {
    return {
      rows: [], mapping: {}, unknown: [], headerIndex: index, skipped: 0, totalRows: matrix.length,
      error: 'Could not find a payroll header row. Expected column names like "Basic", "HRA", "Special Allowance".',
    };
  }
  const { mapping, unknown } = mapHeaders(matrix[index]);
  const rows = [];
  let skipped = 0;

  for (let i = index + 1; i < matrix.length; i += 1) {
    const r = matrix[i];
    if (!r || r.every((c) => c === null || c === undefined || String(c).trim() === '')) { skipped += 1; continue; }
    const obj = {};
    for (const [key, col] of Object.entries(mapping)) {
      const raw = r[col];
      if (key === 'name' || key === 'employeeId' || key === 'designation' || key === 'department' || key === 'location') {
        obj[key] = String(cellValue(raw) ?? '').trim();
      } else if (key === 'pfApplicable' || key === 'esiApplicable') {
        const v = cellValue(raw);
        if (v === '' || v === null || v === undefined) obj[key] = null;
        else obj[key] = !/^(no|false|0|n|na|n\/a)$/i.test(String(v).trim());
      } else {
        obj[key] = num(cellValue(raw));
      }
    }
    if (!obj.name && !obj.employeeId) { skipped += 1; continue; }
    if (/^(total|grand total|sum|subtotal)/i.test(String(obj.name || ''))) { skipped += 1; continue; }
    rows.push(obj);
  }

  return { rows, mapping, unknown, headerIndex: index, skipped, totalRows: matrix.length - index - 1 };
}

/** Human-readable mapping report for the UI. */
export function mappingReport(mapping, unknown) {
  const byKey = {};
  for (const c of COMPONENTS) byKey[c.key] = c.label;
  const labels = {
    employeeId: 'Employee ID', name: 'Name', designation: 'Designation', department: 'Department',
    location: 'Location', yearsOfService: 'Years of service', minWage: 'Minimum wage',
    pfApplicable: 'PF applicable', esiApplicable: 'ESI applicable',
  };
  const recognised = Object.keys(mapping).map((k) => labels[k] || byKey[k] || k);
  return { recognised, ignored: unknown };
}
