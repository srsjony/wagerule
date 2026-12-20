/**
 * Build a realistic sample payroll workbook for demos and tests.
 * 120 employees across grades, with the allowance-heavy structures that
 * the s.2(y) rule catches.
 */
import ExcelJS from 'exceljs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, '..', 'samples');
mkdirSync(outDir, { recursive: true });

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Payroll');

// A realistic Indian payroll export: title rows above the header, then data.
ws.addRow(['Meridian Textiles Pvt Ltd']);
ws.addRow(['Payroll extract — November 2026']);
ws.addRow([]);
ws.addRow([
  'Employee ID', 'Employee Name', 'Designation', 'Department', 'Location', 'Years of Service',
  'Basic', 'DA', 'HRA', 'Conveyance', 'Special Allowance', 'Other Allowances', 'LTA', 'Medical',
  'In Kind', 'Employer PF', 'Gratuity', 'Reimbursements', 'Variable Pay',
]);

const first = ['Aarav', 'Vivaan', 'Aditya', 'Diya', 'Ananya', 'Ishaan', 'Kabir', 'Meera', 'Rohan', 'Sneha', 'Arjun', 'Kavya', 'Nikhil', 'Pooja', 'Rahul', 'Priya', 'Sanjay', 'Neha', 'Vikram', 'Anjali'];
const last = ['Sharma', 'Verma', 'Patel', 'Reddy', 'Iyer', 'Nair', 'Gupta', 'Singh', 'Das', 'Mehta', 'Joshi', 'Kulkarni', 'Bose', 'Rao', 'Chopra'];
const depts = ['Production', 'Stores', 'Accounts', 'Sales', 'Quality', 'Maintenance', 'HR', 'Dispatch'];
const locs = ['Pune', 'Nashik', 'Aurangabad'];
const grades = [
  { title: 'Operator', basicPct: 0.30, gross: 24000, yrs: [0, 4] },
  { title: 'Senior Operator', basicPct: 0.32, gross: 30000, yrs: [3, 8] },
  { title: 'Line Supervisor', basicPct: 0.35, gross: 42000, yrs: [5, 12] },
  { title: 'Accounts Executive', basicPct: 0.40, gross: 38000, yrs: [1, 7] },
  { title: 'Sales Executive', basicPct: 0.38, gross: 52000, yrs: [2, 9] },
  { title: 'Quality Engineer', basicPct: 0.42, gross: 48000, yrs: [2, 10] },
  { title: 'Plant Manager', basicPct: 0.50, gross: 95000, yrs: [8, 20] },
  { title: 'HR Manager', basicPct: 0.60, gross: 78000, yrs: [6, 16] },
];

let seed = 20261220;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function pick(a) { return a[Math.floor(rnd() * a.length)]; }

const rows = [];
for (let i = 1; i <= 120; i += 1) {
  const g = grades[i % grades.length];
  const jitter = 0.9 + rnd() * 0.25;
  const gross = Math.round(g.gross * jitter);
  const basic = Math.round(gross * g.basicPct);
  const da = Math.round(basic * 0.05);
  const hra = Math.round(basic * 0.4);
  const conveyance = 1600;
  const lta = Math.round(basic * 0.08);
  const medical = 1250;
  const rest = Math.max(0, gross - basic - da - hra - conveyance - lta - medical);
  const special = Math.round(rest * 0.85);
  const other = rest - special;
  const inKind = i % 7 === 0 ? 2200 : 0; // meal vouchers for some staff
  const yrs = Math.round(g.yrs[0] + rnd() * (g.yrs[1] - g.yrs[0]));
  const employerPf = Math.round(Math.min(basic + da, 25000) * 0.12);
  const gratuity = Math.round((basic + da) * 15 / 26);
  const reimbursements = i % 5 === 0 ? 3000 : 0;
  const variable = i % 4 === 0 ? Math.round(gross * 0.1) : 0;

  rows.push([
    `MTL-${String(i).padStart(4, '0')}`, `${pick(first)} ${pick(last)}`, g.title, pick(depts), pick(locs), yrs,
    basic, da, hra, conveyance, special, other, lta, medical, inKind, employerPf, gratuity, reimbursements, variable,
  ]);
}
for (const r of rows) ws.addRow(r);

// A totals row that should be skipped by the importer.
ws.addRow(['', 'TOTAL', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']);

ws.columns.forEach((c, i) => { c.width = i === 1 ? 24 : 14; });
ws.getRow(4).font = { bold: true };

const out = join(outDir, 'sample-payroll-120.xlsx');
await wb.xlsx.writeFile(out);
console.log('wrote', out, rows.length, 'employees');
