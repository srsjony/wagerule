/**
 * WageRule public demo — runs the statutory engine entirely in the browser.
 * No network calls. Reads .xlsx via xlsx-lite.js and .csv via the shared parser.
 */
import { runAudit, proposeRestructure, RULES } from './engine/wages.js?v=2026-12-20b';
import { extractEmployees, parseCsv, mappingReport } from './engine/parse.js?v=2026-12-20b';
import { readXlsx } from './xlsx-lite.js?v=2026-12-20b';

const $ = (s) => document.querySelector(s);
const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const inr2 = (n) => '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n) => ((Number(n) || 0) * 100).toFixed(1) + '%';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = { audit: null, tab: 'nc' };

function showError(msg) {
  const el = $('#errorBox');
  el.textContent = msg;
  el.classList.remove('hidden');
}
function clearError() { $('#errorBox').classList.add('hidden'); }

async function readFile(file) {
  if (/\.csv$/i.test(file.name)) {
    return parseCsv(await file.text());
  }
  if (/\.xlsx$/i.test(file.name)) {
    return readXlsx(await file.arrayBuffer());
  }
  throw new Error('Use an .xlsx or .csv payroll extract.');
}

async function handleFile(file) {
  clearError();
  $('#fileChosen').textContent = `Reading ${file.name} (${(file.size / 1024).toFixed(0)} KB)…`;
  try {
    const matrix = await readFile(file);
    const imported = extractEmployees(matrix);
    if (imported.error) throw new Error(imported.error);
    if (!imported.rows.length) throw new Error('No employee rows found below the header.');
    runOnRows(imported, file.name);
  } catch (e) {
    $('#fileChosen').textContent = '';
    showError(e.message || 'Could not read that file.');
  }
}

function runOnRows(imported, filename) {
  const audit = runAudit(imported.rows);
  state.audit = audit;
  state.tab = 'nc';
  state.meta = { filename, imported };
  render();
}

function render() {
  const a = state.audit;
  if (!a) return;
  const s = a.summary;
  $('#results').classList.remove('hidden');
  $('#fileChosen').textContent = `${state.meta.filename} · ${state.meta.imported.rows.length} employees`;

  $('#kpis').innerHTML = `
    <div class="kpi"><div class="k">Employees</div><div class="v">${s.employees}</div></div>
    <div class="kpi"><div class="k">Non-compliant</div><div class="v red">${s.nonCompliant}</div></div>
    <div class="kpi"><div class="k">Add-back / month</div><div class="v">${inr(s.totalAddBackMonthly)}</div></div>
    <div class="kpi"><div class="k">Annual exposure</div><div class="v red">${inr(s.annualExposure)}</div></div>`;

  const rep = mappingReport(state.meta.imported.mapping, state.meta.imported.unknown);
  $('#metaLine').textContent = `${s.employees} employees · ${s.compliant} compliant · ${s.overCompliant} over-compliant · ${s.nonCompliant} non-compliant`;
  $('#mapping').innerHTML =
    `<div><b>Columns recognised:</b> ${rep.recognised.length ? rep.recognised.map(esc).join(', ') : '<span class="muted">none</span>'}</div>` +
    (rep.ignored.length ? `<div style="margin-top:4px"><b>Ignored:</b> <span class="muted">${rep.ignored.map(esc).join(', ')}</span></div>` : '');

  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  renderTable();
}

function renderTable() {
  const a = state.audit;
  const tab = state.tab;
  if (tab === 'restructure') {
    const rows = a.restructures || [];
    $('#table').innerHTML = rows.length ? restructureTable(rows) : '<p class="muted small">No non-compliant employees — nothing to restructure.</p>';
    return;
  }
  const rows = tab === 'all' ? a.assessments : a.assessments.filter((x) => x.status === 'NON_COMPLIANT');
  $('#table').innerHTML = rows.length ? employeeTable(rows) : '<p class="muted small">No employees in this category.</p>';
}

function employeeTable(rows) {
  return `<div style="overflow-x:auto"><table class="data"><thead><tr>
    <th>Employee</th><th class="right">Total remuneration</th><th class="right">Excluded</th>
    <th class="right">50% threshold</th><th class="right">Excess added back</th><th class="right">Wages</th>
    <th class="right">Wage share</th><th>Status</th></tr></thead><tbody>
    ${rows.map((x) => `<tr>
      <td><b>${esc(x.name || x.employeeId)}</b>${x.designation ? `<br><span class="small muted">${esc(x.designation)}</span>` : ''}</td>
      <td class="num">${inr2(x.totalRemuneration)}</td>
      <td class="num">${inr2(x.excluded)}</td>
      <td class="num">${inr2(x.threshold)}</td>
      <td class="num">${x.excess > 0 ? `<b style="color:var(--danger)">${inr2(x.excess)}</b>` : '—'}</td>
      <td class="num">${inr2(x.wages)}</td>
      <td class="num">${pct(x.wageShare)}</td>
      <td>${statusPill(x.status)}</td>
    </tr>`).join('')}
  </tbody></table></div>`;
}

function restructureTable(rows) {
  return `<div style="overflow-x:auto"><table class="data"><thead><tr>
    <th>Employee</th><th class="right">Current basic</th><th class="right">New basic</th><th class="right">Increase</th>
    <th class="right">Funded from</th><th class="right">New wages</th><th class="right">Employer cost / mo</th>
    <th class="right">vs old base / yr</th><th class="right">Take-home / mo</th></tr></thead><tbody>
    ${rows.map((p) => {
      const f = p.fundedFrom || {};
      const parts = [];
      if (f.special) parts.push(`special ${inr2(f.special)}`);
      if (f.other) parts.push(`other ${inr2(f.other)}`);
      if (f.hra) parts.push(`HRA ${inr2(f.hra)}`);
      if (f.conveyance) parts.push(`conveyance ${inr2(f.conveyance)}`);
      if (f.lta) parts.push(`LTA ${inr2(f.lta)}`);
      if (f.medical) parts.push(`medical ${inr2(f.medical)}`);
      return `<tr>
        <td><b>${esc(p.name || p.employeeId)}</b></td>
        <td class="num">${inr2(p.rebuilt.components.basic - p.increase)}</td>
        <td class="num">${inr2(p.newComponents.basic)}</td>
        <td class="num">${inr2(p.increase)}</td>
        <td class="num small muted">${parts.join(' · ') || '—'}</td>
        <td class="num">${inr2(p.rebuilt.wages)}</td>
        <td class="num">${inr2(p.employerDeltaMonthly)}</td>
        <td class="num">${inr2(p.costVsOldBaseAnnual)}</td>
        <td class="num">${inr2(p.employeeTakeHomeDeltaMonthly)}</td>
      </tr>`;
    }).join('')}
  </tbody></table></div>
  <p class="small muted" style="margin-top:10px">Total remuneration held constant. Basic pay is raised to bring basic+DA to 50% of total remuneration, funded from excluded allowances (special allowance first).</p>`;
}

function statusPill(status) {
  if (status === 'NON_COMPLIANT') return '<span class="pill pill-red">Non-compliant</span>';
  if (status === 'OVER_COMPLIANT') return '<span class="pill pill-amber">Over-compliant</span>';
  return '<span class="pill pill-green">Compliant</span>';
}

/* ---------- sample data (generated in-browser, same shape as the 120-employee file) ---------- */

function sampleCsv() {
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
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const rows = [['Employee ID', 'Employee Name', 'Designation', 'Department', 'Location', 'Years of Service', 'Basic', 'DA', 'HRA', 'Conveyance', 'Special Allowance', 'Other Allowances', 'LTA', 'Medical', 'In Kind']];
  for (let i = 1; i <= 120; i += 1) {
    const g = grades[i % grades.length];
    const gross = Math.round(g.gross * (0.9 + rnd() * 0.25));
    const basic = Math.round(gross * g.basicPct);
    const da = Math.round(basic * 0.05);
    const hra = Math.round(basic * 0.4);
    const conveyance = 1600;
    const lta = Math.round(basic * 0.08);
    const medical = 1250;
    const rest = Math.max(0, gross - basic - da - hra - conveyance - lta - medical);
    const special = Math.round(rest * 0.85);
    const other = rest - special;
    const inKind = i % 7 === 0 ? 2200 : 0;
    const yrs = Math.round(g.yrs[0] + rnd() * (g.yrs[1] - g.yrs[0]));
    rows.push([`MTL-${String(i).padStart(4, '0')}`, `${pick(first)} ${pick(last)}`, g.title, pick(depts), pick(locs), yrs, basic, da, hra, conveyance, special, other, lta, medical, inKind]);
  }
  return rows.map((r) => r.join(',')).join('\n');
}

/* ---------- wiring ---------- */

function wire() {
  const dz = $('#dropzone');
  const input = $('#fileInput');
  dz.addEventListener('click', () => input.click());
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault(); dz.classList.remove('over');
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
  });
  input.addEventListener('change', () => { if (input.files.length) handleFile(input.files[0]); });

  $('#sampleBtn').addEventListener('click', () => {
    clearError();
    const matrix = parseCsv(sampleCsv());
    const imported = extractEmployees(matrix);
    runOnRows(imported, 'sample-payroll-120.csv');
  });

  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => {
    state.tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
    renderTable();
  }));
}

wire();
console.log('WageRule demo ready · rules', RULES.version, RULES.asOf);
