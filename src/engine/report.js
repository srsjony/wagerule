/**
 * Excel working-paper generator.
 *
 * Produces the file a CA firm hands to its client: an executive summary,
 * an employee-wise s.2(y) computation, the restructure proposals, and a
 * statutory-basis sheet citing the rules used.
 */
import ExcelJS from 'exceljs';
import { RULES } from './wages.js';

const INR = '[$₹-4009]#,##0';
const INR2 = '[$₹-4009]#,##0.00';
const PCT = '0.00%';

const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
const HEAD_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
const TITLE_FONT = { bold: true, size: 14, color: { argb: 'FF1F3864' } };
const SUB_FONT = { size: 9, color: { argb: 'FF666666' } };
const BAND_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F5FA' } };
const RED_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE8E8' } };
const AMBER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF6E0' } };

function styleHeader(row) {
  row.eachCell((cell) => {
    cell.fill = HEAD_FILL;
    cell.font = HEAD_FONT;
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  row.height = 30;
}

export function buildWorkbook(audit, meta = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WageRule';
  wb.created = new Date();
  wb.title = `s.2(y) Wage Compliance Audit — ${meta.clientName || 'Client'}`;

  const s = audit.summary;

  /* ---------- Sheet 1: Summary ---------- */
  const sum = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  sum.columns = [{ width: 42 }, { width: 22 }, { width: 60 }];

  sum.getCell('A1').value = 's.2(y) Wage Compliance Audit';
  sum.getCell('A1').font = TITLE_FONT;
  sum.getCell('A2').value = meta.clientName || 'Client';
  sum.getCell('A2').font = { bold: true, size: 11 };
  sum.getCell('A3').value = `Period: ${meta.period || '—'}   |   Prepared: ${new Date().toISOString().slice(0, 10)}   |   Rules version ${RULES.version} (${RULES.asOf})`;
  sum.getCell('A3').font = SUB_FONT;

  let r = 5;
  sum.getCell(`A${r}`).value = 'Headline findings';
  sum.getCell(`A${r}`).font = { bold: true, size: 12, color: { argb: 'FF1F3864' } };
  r += 1;
  const headline = [
    ['Employees audited', s.employees, ''],
    ['Non-compliant (add-back applies)', s.nonCompliant, `${s.nonCompliantShare}% of the workforce`],
    ['Over-compliant (basic+DA above 55%)', s.overCompliant, 'Compliant, but paying more statutory cost than needed'],
    ['Compliant', s.compliant, ''],
    ['Total remuneration (monthly)', s.totalRemunerationMonthly, 'All components, before the s.2(y) test'],
    ['Add-back to wages (monthly)', s.totalAddBackMonthly, 'Excess excluded allowances deemed to be wages'],
    ['Annual employer exposure', s.annualExposure, 'Extra PF, EDLI, admin, gratuity and bonus created by the add-back'],
    ['Annual cost to remediate', s.annualCostImpact, 'Employer cost once structures are rebuilt to 50% basic+DA'],
    ['Employee take-home impact (annual)', s.employeeTakeHomeImpactAnnual, 'Higher PF/ESI deductions after restructuring'],
  ];
  for (const [label, value, note] of headline) {
    sum.getCell(`A${r}`).value = label;
    const vc = sum.getCell(`B${r}`);
    vc.value = value;
    if (typeof value === 'number' && label.includes('₹')) vc.numFmt = INR;
    else if (typeof value === 'number' && (label.includes('monthly') || label.includes('exposure') || label.includes('impact'))) vc.numFmt = INR;
    vc.alignment = { horizontal: 'right' };
    vc.font = { bold: true };
    sum.getCell(`C${r}`).value = note;
    sum.getCell(`C${r}`).font = SUB_FONT;
    r += 1;
  }

  r += 1;
  sum.getCell(`A${r}`).value = 'Risk distribution';
  sum.getCell(`A${r}`).font = { bold: true, size: 12, color: { argb: 'FF1F3864' } };
  r += 1;
  for (const [k, v] of Object.entries(s.byRisk)) {
    sum.getCell(`A${r}`).value = k;
    sum.getCell(`B${r}`).value = v;
    sum.getCell(`B${r}`).alignment = { horizontal: 'right' };
    r += 1;
  }

  r += 1;
  sum.getCell(`A${r}`).value = 'What the rule says';
  sum.getCell(`A${r}`).font = { bold: true, size: 12, color: { argb: 'FF1F3864' } };
  r += 1;
  const basis = [
    'Code on Wages, 2019, s.2(y): where excluded components (HRA, conveyance, special and other allowances, LTA, medical) exceed one-half of total remuneration, the excess is deemed to be wages.',
    'MoLE Compilation of FAQs on Four Labour Codes (as on 25.10.2026), Q9: total 60,000, basic+DA 20,000, allowances 40,000 -> 10,000 added back -> wages 30,000.',
    'In-kind remuneration is included in wages up to 15% of total remuneration (s.2(y); FAQ Q1/Q2).',
    'EPF wage ceiling Rs 25,000/month from 17.09.2026 (S.O. 5109(E)); 12% employee and employer, EPS 8.33% capped at Rs 2,083, EDLI 0.5%, admin 0.5%.',
    'ESI 0.75% employee / 3.25% employer up to Rs 21,000 gross. Gratuity 15/26 of wages per year after 5 years, ceiling Rs 20 lakh.',
    'The 50% test is applied monthly (FAQ Q24).',
  ];
  for (const line of basis) {
    sum.getCell(`A${r}`).value = line;
    sum.mergeCells(`A${r}:C${r}`);
    sum.getCell(`A${r}`).alignment = { wrapText: true, vertical: 'top' };
    sum.getCell(`A${r}`).font = { size: 9 };
    sum.getRow(r).height = 26;
    r += 1;
  }

  /* ---------- Sheet 2: Employee-wise ---------- */
  const emp = wb.addWorksheet('Employee-wise', { views: [{ state: 'frozen', ySplit: 4 }] });
  const cols = [
    ['Employee ID', 14], ['Name', 24], ['Designation', 18], ['Department', 16], ['Location', 14],
    ['Yrs', 6], ['Basic', 12], ['DA', 10], ['Retaining', 10], ['HRA', 12], ['Conveyance', 11],
    ['Special', 12], ['Other', 11], ['LTA', 10], ['Medical', 10], ['In-kind', 10],
    ['Total remuneration', 15], ['50% threshold', 13], ['Excluded', 12], ['Excess added back', 15],
    ['In-kind in wages', 13], ['Wages (s.2(y))', 14], ['Wage share', 10], ['Status', 16], ['Risk', 9],
    ['Annual exposure', 14], ['Employer PF', 12], ['Employer ESI', 12], ['Gratuity/mo', 11], ['Bonus/mo', 10],
  ];
  emp.columns = cols.map(([header, width]) => ({ width }));

  emp.getCell('A1').value = 'Employee-wise s.2(y) computation';
  emp.getCell('A1').font = TITLE_FONT;
  emp.mergeCells('A1:J1');
  emp.getCell('A2').value = `${meta.clientName || 'Client'} — ${meta.period || ''}`;
  emp.getCell('A2').font = SUB_FONT;
  emp.getRow(4).values = cols.map(([header]) => header);
  styleHeader(emp.getRow(4));

  let er = 5;
  for (const a of audit.assessments) {
    const c = a.components;
    const row = emp.addRow([
      a.employeeId, a.name, a.designation, a.department, a.location, a.yearsOfService,
      c.basic, c.da, c.retaining, c.hra, c.conveyance, c.special, c.other, c.lta, c.medical, c.inKind,
      a.totalRemuneration, a.threshold, a.excluded, a.excess, a.inKindInWages, a.wages, a.wageShare,
      a.status, a.risk, a.annualExposure, a.pf.employerTotal, a.esi.employer, a.gratuity.monthlyProvision, a.bonus.monthlyProvision,
    ]);
    for (let i = 7; i <= 22; i += 1) row.getCell(i).numFmt = INR2;
    row.getCell(23).numFmt = PCT;
    row.getCell(26).numFmt = INR;
    for (let i = 27; i <= 30; i += 1) row.getCell(i).numFmt = INR2;
    if (a.status === 'NON_COMPLIANT') {
      row.getCell(24).fill = RED_FILL;
      row.getCell(24).font = { bold: true, color: { argb: 'FF9C0006' } };
    } else if (a.status === 'OVER_COMPLIANT') {
      row.getCell(24).fill = AMBER_FILL;
    }
    er += 1;
  }
  emp.autoFilter = { from: { row: 4, column: 1 }, to: { row: er - 1, column: cols.length } };

  /* ---------- Sheet 3: Restructure ---------- */
  const res = wb.addWorksheet('Restructure', { views: [{ state: 'frozen', ySplit: 4 }] });
  const resCols = [
    ['Employee ID', 14], ['Name', 24], ['Current basic', 14], ['New basic', 14], ['Increase', 12],
    ['From special', 12], ['From other', 12], ['From HRA', 12], ['From conveyance', 12],
    ['New wages', 13], ['Employer cost delta / mo', 16], ['Employer cost delta / yr', 16],
    ['vs old base / yr', 14], ['Take-home delta / mo', 16],
  ];
  res.columns = resCols.map(([, width]) => ({ width }));
  res.getCell('A1').value = 'Restructure proposals — non-compliant employees';
  res.getCell('A1').font = TITLE_FONT;
  res.mergeCells('A1:H1');
  res.getCell('A2').value = 'Total remuneration held constant. Basic pay is raised to bring basic+DA to 50% of total remuneration, funded from excluded allowances (special allowance first).';
  res.getCell('A2').font = SUB_FONT;
  res.mergeCells('A2:N2');
  res.getRow(4).values = resCols.map(([header]) => header);
  styleHeader(res.getRow(4));

  let rr = 5;
  for (const p of audit.restructures) {
    const row = res.addRow([
      p.employeeId, p.name, p.rebuilt.components.basic - p.increase, p.newComponents.basic, p.increase,
      p.fundedFrom.special, p.fundedFrom.other, p.fundedFrom.hra, p.fundedFrom.conveyance,
      p.rebuilt.wages, p.employerDeltaMonthly, p.employerDeltaAnnual, p.costVsOldBaseAnnual, p.employeeTakeHomeDeltaMonthly,
    ]);
    for (let i = 3; i <= 14; i += 1) row.getCell(i).numFmt = INR2;
    rr += 1;
  }
  if (audit.restructures.length === 0) {
    res.getCell(`A${rr}`).value = 'No non-compliant employees in this audit.';
    res.getCell(`A${rr}`).font = SUB_FONT;
  }

  /* ---------- Sheet 4: Basis ---------- */
  const basisSheet = wb.addWorksheet('Statutory basis', { views: [{ showGridLines: false }] });
  basisSheet.columns = [{ width: 34 }, { width: 16 }, { width: 80 }];
  basisSheet.getCell('A1').value = 'Statutory basis and assumptions';
  basisSheet.getCell('A1').font = TITLE_FONT;
  const rows = [
    ['Rule', 'Value', 'Source'],
    ['Wage threshold', '50%', 'Code on Wages 2019 s.2(y) proviso; MoLE FAQ Q9 (25.10.2026)'],
    ['In-kind cap in wages', '15%', 'Code on Wages 2019 s.2(y); MoLE FAQ Q1/Q2'],
    ['Test frequency', 'Monthly', 'MoLE FAQ Q24'],
    ['EPF wage ceiling', 'Rs 25,000', 'S.O. 5109(E) dated 17.09.2026'],
    ['EPF employee / employer', '12% / 12%', 'EPF Scheme; EPS 8.33% capped at Rs 2,083'],
    ['EDLI / admin charges', '0.5% / 0.5%', 'Admin minimum Rs 500 per establishment per month'],
    ['ESI ceiling', 'Rs 21,000', 'ESI coverage ceiling notified'],
    ['ESI employee / employer', '0.75% / 3.25%', 'ESI contribution rates'],
    ['Gratuity', '15/26 per year', 'After 5 years; ceiling Rs 20 lakh'],
    ['Bonus', '8.33% min', 'Eligible up to Rs 21,000/month; calculated on Rs 7,000 or minimum wage, whichever is higher'],
    ['Rules version', RULES.version, `As of ${RULES.asOf}`],
  ];
  rows.forEach((row, i) => {
    const rowObj = basisSheet.addRow(row);
    if (i === 0) styleHeader(rowObj);
    else if (i % 2 === 0) rowObj.eachCell((c) => { c.fill = BAND_FILL; });
  });

  basisSheet.addRow([]);
  basisSheet.addRow(['Assumptions', '', '']);
  basisSheet.getCell(`A${basisSheet.rowCount}`).font = { bold: true };
  const assumptions = [
    'Total remuneration = basic + DA + retaining allowance + excluded allowances + in-kind. Employer PF and statutory bonus are excluded from the base by default (conservative reading, matching MoLE FAQ Q9).',
    'Excess = max(0, excluded allowances − 50% of total remuneration). Wages = basic + DA + retaining + in-kind (capped at 15%) + excess.',
    'Employer exposure is the exact extra PF, EDLI, admin, gratuity and bonus created by the add-back, computed by re-running the employee at the pre-add-back wage base.',
    'Restructure proposals hold total remuneration constant and fund the increase in basic from excluded allowances, special allowance first.',
    'Minimum wage, state-specific Professional Tax and LWF are outside this computation.',
    'This working paper is a computation aid. It is not legal advice; the firm remains responsible for the positions it takes.',
  ];
  for (const a of assumptions) {
    const row = basisSheet.addRow([a]);
    basisSheet.mergeCells(`A${row.number}:C${row.number}`);
    row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(1).font = { size: 9 };
    row.height = 26;
  }

  return wb;
}

export async function toBuffer(audit, meta = {}) {
  const wb = buildWorkbook(audit, meta);
  return wb.xlsx.writeBuffer();
}
