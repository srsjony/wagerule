/**
 * WageRule statutory engine — Code on Wages 2019, s.2(y) wage test.
 *
 * Pure ES module: no Node or browser APIs, so the same file runs on the
 * server and in the free browser demo.
 *
 * Statutory basis (all figures as of 2026-12-20):
 *  - Code on Wages, 2019, s.2(y) proviso: where excluded components exceed
 *    one-half of total remuneration, the excess is deemed to be wages.
 *  - MoLE "Compilation of FAQs on Four Labour Codes & Central Rules"
 *    (as on 25.10.2026), Q9 worked example: total 60,000, basic+DA 20,000,
 *    allowances 40,000 -> excess 10,000 added back -> wages 30,000.
 *  - In-kind remuneration is included in wages up to 15% of total
 *    remuneration (s.2(y) second proviso; FAQ Q1/Q2).
 *  - EPF wage ceiling Rs 25,000/month from 17.09.2026 (S.O. 5109(E)).
 *  - EPF 12% employee and employer; EPS 8.33% of PF wages capped at Rs 2,083;
 *    EDLI 0.5%; admin charges 0.5% (minimum Rs 500 per establishment).
 *  - ESI 0.75% employee / 3.25% employer, coverage ceiling Rs 21,000/month.
 *  - Gratuity 15/26 of wages per completed year, ceiling Rs 20 lakh.
 *  - Bonus: eligible up to Rs 21,000/month; calculated on Rs 7,000 or the
 *    minimum wage, whichever is higher; 8.33% minimum.
 */

export const RULES = Object.freeze({
  version: '2026.12',
  asOf: '2026-12-20',
  wageThresholdPct: 0.5,
  inKindCapPct: 0.15,
  pf: {
    ceiling: 25000,
    employeeRate: 0.12,
    employerRate: 0.12,
    epsRate: 0.0833,
    epsCap: 2083,
    edliRate: 0.005,
    adminRate: 0.005,
    adminMin: 500,
  },
  esi: { ceiling: 21000, employeeRate: 0.0075, employerRate: 0.0325 },
  gratuity: { factor: 15 / 26, ceiling: 2000000, yearsRequired: 5, annualRate: 15 / 26 / 12 },
  bonus: { eligibility: 21000, calcCeiling: 7000, minRate: 0.0833, maxRate: 0.2, minAmount: 100 },
});

/** Component taxonomy. bucket: wages | excluded | inkind | ignore */
export const COMPONENTS = Object.freeze([
  { key: 'basic', label: 'Basic pay', bucket: 'wages', aliases: ['basic', 'basic_pay', 'basic salary', 'basic da'] },
  { key: 'da', label: 'Dearness allowance', bucket: 'wages', aliases: ['da', 'dearness_allowance', 'dearness allowance'] },
  { key: 'retaining', label: 'Retaining allowance', bucket: 'wages', aliases: ['retaining', 'retaining_allowance', 'retaining allowance'] },
  { key: 'hra', label: 'House rent allowance', bucket: 'excluded', aliases: ['hra', 'house_rent_allowance', 'house rent allowance'] },
  { key: 'conveyance', label: 'Conveyance', bucket: 'excluded', aliases: ['conveyance', 'conveyance_allowance', 'conveyance allowance'] },
  { key: 'special', label: 'Special allowance', bucket: 'excluded', aliases: ['special', 'special_allowance', 'special allowance', 'special pay'] },
  { key: 'other', label: 'Other allowances', bucket: 'excluded', aliases: ['other', 'other_allowance', 'other allowances', 'other_allowances'] },
  { key: 'lta', label: 'Leave travel allowance', bucket: 'excluded', aliases: ['lta', 'leave_travel_allowance', 'leave travel allowance'] },
  { key: 'medical', label: 'Medical allowance', bucket: 'excluded', aliases: ['medical', 'medical_allowance', 'medical allowance'] },
  { key: 'inKind', label: 'Remuneration in kind', bucket: 'inkind', aliases: ['in_kind', 'inkind', 'in kind', 'food_coupon', 'food coupons', 'meal_voucher'] },
  { key: 'employerPf', label: 'Employer PF contribution', bucket: 'ignore', aliases: ['employer_pf', 'employer pf', 'employer_pf_contribution', 'pf_employer'] },
  { key: 'gratuity', label: 'Gratuity provision', bucket: 'ignore', aliases: ['gratuity', 'gratuity_provision'] },
  { key: 'reimbursement', label: 'Reimbursements', bucket: 'ignore', aliases: ['reimbursement', 'reimbursements', 'reimbursement_pay'] },
  { key: 'variable', label: 'Variable pay / incentive', bucket: 'ignore', aliases: ['variable', 'variable_pay', 'variable pay', 'incentive', 'incentives', 'bonus_variable'] },
  { key: 'esop', label: 'ESOP / equity', bucket: 'ignore', aliases: ['esop', 'esops', 'equity'] },
]);

const NUMERIC_KEYS = COMPONENTS.map((c) => c.key);

export function num(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const cleaned = String(v).replace(/[₹,\s]/g, '').replace(/[^0-9.\-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function roundRupee(n) {
  return Math.round(n + Number.EPSILON);
}

/** Normalise an input row into the component shape. Missing = 0. */
export function normaliseEmployee(row) {
  const out = {
    employeeId: String(row.employeeId ?? row.employee_id ?? row.id ?? '').trim(),
    name: String(row.name ?? row.employee_name ?? '').trim(),
    designation: String(row.designation ?? row.role ?? '').trim(),
    department: String(row.department ?? '').trim(),
    location: String(row.location ?? row.state ?? '').trim(),
    yearsOfService: num(row.yearsOfService ?? row.years_of_service ?? row.service_years ?? 0),
    pfApplicable: row.pfApplicable ?? row.pf_applicable ?? true,
    esiApplicable: row.esiApplicable ?? row.esi_applicable ?? null,
    minWage: num(row.minWage ?? row.min_wage ?? 0),
  };
  for (const k of NUMERIC_KEYS) out[k] = num(row[k]);
  return out;
}

/**
 * The s.2(y) test for one employee.
 *
 * totalRemuneration = basic + DA + retaining + excluded allowances + in-kind
 *   (+ employer PF and statutory bonus when includeStatutoryInBase is set,
 *    per MoLE FAQ 16.03.2026 — off by default, which is the conservative
 *    reading and matches the Q9 worked example).
 * excluded = HRA + conveyance + special + other + LTA + medical
 * threshold = 50% of totalRemuneration
 * excess = max(0, excluded - threshold)   -> added back to wages
 * inKindInWages = min(inKind, 15% of totalRemuneration)
 * wages = basic + DA + retaining + inKindInWages + excess
 */
export function assessEmployee(raw, opts = {}) {
  const e = normaliseEmployee(raw);
  const includeStatutoryInBase = Boolean(opts.includeStatutoryInBase);

  const coreWages = e.basic + e.da + e.retaining;
  const excluded = e.hra + e.conveyance + e.special + e.other + e.lta + e.medical;

  // Employer PF and statutory bonus enter "total remuneration" only when the
  // caller opts into the wider reading (MoLE FAQ 16.03.2026). Off by default:
  // the conservative reading, and the one the Q9 worked example uses.
  const prePfWages = Math.min(coreWages, RULES.pf.ceiling);
  const employerPfBase = roundRupee(prePfWages * RULES.pf.employerRate);
  const bonusBase = Math.max(RULES.bonus.calcCeiling, e.minWage);
  const statutoryBonusMonthly = coreWages <= RULES.bonus.eligibility
    ? round2(bonusBase * RULES.bonus.minRate) : 0;

  let totalRemuneration = coreWages + excluded + e.inKind;
  if (includeStatutoryInBase) totalRemuneration += employerPfBase + statutoryBonusMonthly;

  const threshold = totalRemuneration * RULES.wageThresholdPct;
  const excess = Math.max(0, excluded - threshold);
  const inKindInWages = Math.min(e.inKind, totalRemuneration * RULES.inKindCapPct);
  const wages = coreWages + inKindInWages + excess;

  const wageShare = totalRemuneration > 0 ? wages / totalRemuneration : 0;
  const coreShare = totalRemuneration > 0 ? coreWages / totalRemuneration : 0;

  let status = 'COMPLIANT';
  if (excess > 0.005) status = 'NON_COMPLIANT';
  else if (coreShare > 0.55) status = 'OVER_COMPLIANT';

  const pfApp = e.pfApplicable !== false && e.pfApplicable !== 'false' && e.pfApplicable !== 'no';
  const pf = computePf(wages, pfApp);
  const esi = computeEsi(totalRemuneration, e.esiApplicable);
  const gratuity = computeGratuity(wages, e.yearsOfService);
  // Bonus eligibility is tested on s.2(y) wages, not on basic pay.
  const bonus = computeBonus(wages, e.minWage);

  const employerStatutory =
    pf.employerTotal + esi.employer + gratuity.monthlyProvision + bonus.monthlyProvision;

  // Exposure: the exact employer cost the add-back creates, computed by
  // running the same employee at the pre-add-back wage base. A flat rate
  // would overstate it above the Rs 25,000 PF ceiling, where PF is capped.
  const baseWages = coreWages + inKindInWages;
  const pfBase = computePf(baseWages, pfApp);
  const gratuityBase = computeGratuity(baseWages, e.yearsOfService);
  const bonusBaseCalc = computeBonus(baseWages, e.minWage);
  const employerStatutoryBase =
    pfBase.employerTotal + esi.employer + gratuityBase.monthlyProvision + bonusBaseCalc.monthlyProvision;
  const annualExposure = roundRupee((employerStatutory - employerStatutoryBase) * 12);

  const addBackShare = totalRemuneration > 0 ? excess / totalRemuneration : 0;
  let risk = 'LOW';
  if (addBackShare >= 0.1) risk = 'HIGH';
  else if (addBackShare > 0.005) risk = 'MEDIUM';

  return {
    employeeId: e.employeeId,
    name: e.name,
    designation: e.designation,
    department: e.department,
    location: e.location,
    yearsOfService: e.yearsOfService,
    pfApplicable: e.pfApplicable,
    esiApplicable: e.esiApplicable,
    components: Object.fromEntries(NUMERIC_KEYS.map((k) => [k, round2(e[k])])),
    totalRemuneration: round2(totalRemuneration),
    coreWages: round2(coreWages),
    excluded: round2(excluded),
    threshold: round2(threshold),
    excess: round2(excess),
    inKindInWages: round2(inKindInWages),
    wages: round2(wages),
    wageShare: round2(wageShare * 10000) / 10000,
    coreShare: round2(coreShare * 10000) / 10000,
    status,
    risk,
    annualExposure,
    pf,
    esi,
    gratuity,
    bonus,
    employerStatutory: round2(employerStatutory),
  };
}

export function computePf(wages, applicable = true) {
  if (!applicable) {
    return { applicable: false, pfWages: 0, employee: 0, employer: 0, eps: 0, epfEmployer: 0, edli: 0, admin: 0, employerTotal: 0 };
  }
  const pfWages = Math.min(wages, RULES.pf.ceiling);
  const employee = roundRupee(pfWages * RULES.pf.employeeRate);
  const employer = roundRupee(pfWages * RULES.pf.employerRate);
  const eps = Math.min(roundRupee(pfWages * RULES.pf.epsRate), RULES.pf.epsCap);
  const epfEmployer = employer - eps;
  const edli = roundRupee(pfWages * RULES.pf.edliRate);
  const admin = roundRupee(pfWages * RULES.pf.adminRate);
  return {
    applicable: true,
    pfWages: round2(pfWages),
    employee,
    employer,
    eps,
    epfEmployer,
    edli,
    admin,
    employerTotal: employer + edli + admin,
  };
}

export function computeEsi(gross, applicable = null) {
  const covered = applicable === null || applicable === undefined ? gross <= RULES.esi.ceiling : Boolean(applicable);
  if (!covered || gross > RULES.esi.ceiling) {
    return { applicable: false, gross: round2(gross), employee: 0, employer: 0 };
  }
  return {
    applicable: true,
    gross: round2(gross),
    employee: roundRupee(gross * RULES.esi.employeeRate),
    employer: roundRupee(gross * RULES.esi.employerRate),
  };
}

export function computeGratuity(wages, years = 0) {
  const eligible = years >= RULES.gratuity.yearsRequired;
  const annual = Math.min(wages * RULES.gratuity.factor, RULES.gratuity.ceiling);
  return {
    eligible,
    years,
    annual: round2(eligible ? annual : 0),
    monthlyProvision: round2(eligible ? annual / 12 : 0),
  };
}

export function computeBonus(wages, minWage = 0, eligibleOverride = null) {
  const eligible = eligibleOverride === null ? wages <= RULES.bonus.eligibility : eligibleOverride;
  const base = Math.max(RULES.bonus.calcCeiling, minWage);
  const annual = eligible ? Math.max(base * RULES.bonus.minRate * 12, RULES.bonus.minAmount) : 0;
  return { eligible, base: round2(base), annual: round2(annual), monthlyProvision: round2(annual / 12) };
}

/**
 * Restructure proposal for a non-compliant employee.
 *
 * Target: bring basic + DA up to exactly 50% of total remuneration by moving
 * money out of the excluded allowances. Total remuneration is held constant,
 * so CTC does not change. The cost impact is the higher PF, gratuity and
 * bonus on the rebuilt wage base.
 */
export function proposeRestructure(assessment) {
  const a = assessment;
  const c = a.components;
  const targetWages = a.threshold; // exactly 50% -> no add-back
  const coreWages = c.basic + c.da + c.retaining;
  const pfApp = a.pfApplicable !== false && a.pfApplicable !== 'false' && a.pfApplicable !== 'no';

  // in-kind stays where it is; the rest of the target comes from basic + DA
  const targetCore = Math.max(0, targetWages - a.inKindInWages);
  const currentCore = c.basic + c.da + c.retaining;
  const increase = Math.max(0, targetCore - currentCore);

  // Take the increase out of excluded allowances, special allowance first.
  let remaining = increase;
  const take = (key) => {
    const amt = Math.min(c[key], remaining);
    remaining -= amt;
    return round2(amt);
  };
  const fromSpecial = take('special');
  const fromOther = take('other');
  const fromHra = take('hra');
  const fromConveyance = take('conveyance');
  const fromLta = take('lta');
  const fromMedical = take('medical');
  const funded = round2(fromSpecial + fromOther + fromHra + fromConveyance + fromLta + fromMedical);

  const newBasic = round2(c.basic + funded);
  const newComponents = {
    ...c,
    basic: newBasic,
    special: round2(c.special - fromSpecial),
    other: round2(c.other - fromOther),
    hra: round2(c.hra - fromHra),
    conveyance: round2(c.conveyance - fromConveyance),
    lta: round2(c.lta - fromLta),
    medical: round2(c.medical - fromMedical),
  };

  const rebuilt = assessEmployee({
    ...newComponents,
    employeeId: a.employeeId,
    name: a.name,
    yearsOfService: a.yearsOfService,
  });

  const employerDeltaMonthly = round2(rebuilt.employerStatutory - a.employerStatutory);

  // What the rule costs against the pre-Code position. There, wages were
  // basic + DA only (no add-back, no in-kind), while gross pay — and so ESI
  // coverage — was the same total remuneration as today.
  const oldPf = computePf(coreWages, pfApp);
  const oldGratuity = computeGratuity(coreWages, a.yearsOfService);
  const oldBonus = computeBonus(coreWages, 0);
  const oldEsi = computeEsi(a.totalRemuneration, null);
  const oldEmployerStatutory =
    oldPf.employerTotal + oldEsi.employer + oldGratuity.monthlyProvision + oldBonus.monthlyProvision;
  const costVsOldBaseMonthly = round2(rebuilt.employerStatutory - oldEmployerStatutory);

  // Take-home: the rebuilt structure against the pre-Code payslip, which is
  // what the employee actually sees today. PF and ESI deductions rise.
  const oldEmployeeDeductions = oldPf.employee + oldEsi.employee;
  const newEmployeeDeductions = rebuilt.pf.employee + rebuilt.esi.employee;
  const employeeTakeHomeDeltaMonthly = round2(-(newEmployeeDeductions - oldEmployeeDeductions));

  return {
    feasible: remaining <= 0.005,
    shortfall: round2(remaining),
    targetWages: round2(targetWages),
    increase,
    fundedFrom: { special: fromSpecial, other: fromOther, hra: fromHra, conveyance: fromConveyance, lta: fromLta, medical: fromMedical },
    newComponents,
    rebuilt,
    employerDeltaMonthly,
    employerDeltaAnnual: round2(employerDeltaMonthly * 12),
    costVsOldBaseMonthly,
    costVsOldBaseAnnual: round2(costVsOldBaseMonthly * 12),
    employeeTakeHomeDeltaMonthly,
  };
}

/** Roll a list of employee assessments into a client-level summary. */
export function summarise(assessments) {
  const n = assessments.length;
  const nonCompliant = assessments.filter((a) => a.status === 'NON_COMPLIANT');
  const overCompliant = assessments.filter((a) => a.status === 'OVER_COMPLIANT');
  const totalRemuneration = assessments.reduce((s, a) => s + a.totalRemuneration, 0);
  const totalAddBack = assessments.reduce((s, a) => s + a.excess, 0);
  const annualExposure = assessments.reduce((s, a) => s + a.annualExposure, 0);

  let annualCostImpact = 0;
  let employeeTakeHomeImpact = 0;
  for (const a of nonCompliant) {
    const p = proposeRestructure(a);
    annualCostImpact += p.costVsOldBaseAnnual;
    employeeTakeHomeImpact += p.employeeTakeHomeDeltaMonthly * 12;
  }

  const byRisk = { HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const a of assessments) byRisk[a.risk] = (byRisk[a.risk] || 0) + 1;

  return {
    employees: n,
    nonCompliant: nonCompliant.length,
    overCompliant: overCompliant.length,
    compliant: n - nonCompliant.length - overCompliant.length,
    nonCompliantShare: n ? round2((nonCompliant.length / n) * 100) : 0,
    totalRemunerationMonthly: round2(totalRemuneration),
    totalAddBackMonthly: round2(totalAddBack),
    annualExposure: roundRupee(annualExposure),
    annualCostImpact: roundRupee(annualCostImpact),
    employeeTakeHomeImpactAnnual: roundRupee(employeeTakeHomeImpact),
    byRisk,
  };
}

/** Full audit: assess every employee, then summarise. */
export function runAudit(rows, opts = {}) {
  const assessments = rows.map((r) => assessEmployee(r, opts));
  const summary = summarise(assessments);
  const restructures = assessments
    .filter((a) => a.status === 'NON_COMPLIANT')
    .map((a) => ({ employeeId: a.employeeId, name: a.name, ...proposeRestructure(a) }));
  return { rules: RULES, asOf: RULES.asOf, summary, assessments, restructures };
}
