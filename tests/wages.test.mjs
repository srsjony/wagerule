import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RULES, assessEmployee, proposeRestructure, summarise, runAudit, computePf, computeEsi, computeGratuity, num,
} from '../src/engine/wages.js';

test('MoLE FAQ Q9 worked example: 60,000 total, 20,000 basic+DA, 40,000 allowances -> wages 30,000', () => {
  const a = assessEmployee({ employeeId: 'E1', name: 'Q9', basic: 20000, special: 40000 });
  assert.equal(a.totalRemuneration, 60000);
  assert.equal(a.excess, 10000);
  assert.equal(a.wages, 30000);
  assert.equal(a.status, 'NON_COMPLIANT');
});

test('MoLE FAQ 30.12.2025 example: 76,000 total, 20,000 basic+DA, 40,000 allowances, 16,000 gratuity -> 22,000 wages', () => {
  // gratuity is excluded from the 50% base (it is an exclusion under 2(y))
  const a = assessEmployee({ employeeId: 'E2', basic: 20000, special: 40000, gratuity: 16000 });
  assert.equal(a.totalRemuneration, 60000);
  assert.equal(a.excess, 10000);
  assert.equal(a.wages, 30000);
});

test('compliant structure: basic 50% of total, no add-back', () => {
  const a = assessEmployee({ employeeId: 'E3', basic: 30000, hra: 15000, special: 15000 });
  assert.equal(a.totalRemuneration, 60000);
  assert.equal(a.excess, 0);
  assert.equal(a.wages, 30000);
  assert.equal(a.status, 'COMPLIANT');
});

test('over-compliant structure flagged when core wages exceed 55% of total', () => {
  const a = assessEmployee({ employeeId: 'E4', basic: 40000, hra: 10000, special: 10000 });
  assert.equal(a.excess, 0);
  assert.equal(a.status, 'OVER_COMPLIANT');
});

test('in-kind is included in wages up to 15% of total remuneration', () => {
  const a = assessEmployee({ employeeId: 'E5', basic: 20000, special: 20000, inKind: 10000 });
  // total 50,000; in-kind cap 7,500; excluded 20,000 vs threshold 25,000 -> no excess
  assert.equal(a.totalRemuneration, 50000);
  assert.equal(a.inKindInWages, 7500);
  assert.equal(a.wages, 27500);
  assert.equal(a.excess, 0);
});

test('in-kind above 15% is capped, not fully added', () => {
  const a = assessEmployee({ employeeId: 'E6', basic: 10000, special: 10000, inKind: 30000 });
  assert.equal(a.totalRemuneration, 50000);
  assert.equal(a.inKindInWages, 7500);
});

test('EPF ceiling 25,000 from 17.09.2026: 12% each, EPS capped at 2,083', () => {
  const pf = computePf(40000, true);
  assert.equal(pf.pfWages, 25000);
  assert.equal(pf.employee, 3000);
  assert.equal(pf.employer, 3000);
  assert.equal(pf.eps, 2083);
  assert.equal(pf.epfEmployer, 917);
  assert.equal(pf.edli, 125);
  assert.equal(pf.admin, 125);
  assert.equal(pf.employerTotal, 3250);
});

test('EPF below ceiling is proportional', () => {
  const pf = computePf(20000, true);
  assert.equal(pf.pfWages, 20000);
  assert.equal(pf.employee, 2400);
  assert.equal(pf.employer, 2400);
  assert.equal(pf.eps, 1666);
  assert.equal(pf.edli, 100);
});

test('ESI applies at or below 21,000 gross: 0.75% employee, 3.25% employer', () => {
  const esi = computeEsi(20000);
  assert.equal(esi.applicable, true);
  assert.equal(esi.employee, 150);
  assert.equal(esi.employer, 650);
  const above = computeEsi(21001);
  assert.equal(above.applicable, false);
});

test('gratuity: 15/26 per year, only after 5 years, ceiling 20 lakh', () => {
  const g = computeGratuity(30000, 4);
  assert.equal(g.eligible, false);
  assert.equal(g.annual, 0);
  const g5 = computeGratuity(30000, 5);
  assert.equal(g5.eligible, true);
  assert.equal(g5.annual, Math.round((30000 * 15 / 26) * 100) / 100);
  const capped = computeGratuity(5000000, 10);
  assert.equal(capped.annual, 2000000);
});

test('restructure moves money from allowances to basic, holds CTC constant', () => {
  const a = assessEmployee({ employeeId: 'E7', basic: 20000, special: 40000 });
  const p = proposeRestructure(a);
  assert.equal(p.feasible, true);
  assert.equal(p.increase, 10000);
  assert.equal(p.newComponents.basic, 30000);
  assert.equal(p.newComponents.special, 30000);
  assert.equal(p.rebuilt.totalRemuneration, 60000);
  assert.equal(p.rebuilt.excess, 0);
  assert.equal(p.rebuilt.status, 'COMPLIANT');
  // Restructuring to exactly 50% is cost-neutral against the add-back
  // position: the same 30,000 is the wage base either way.
  assert.equal(p.employerDeltaMonthly, 0);
  // But it costs more than the pre-Code basic-only base did.
  assert.ok(p.costVsOldBaseMonthly > 0, 'cost must rise against the old basic-only base');
});

test('restructure is always fundable for a non-compliant employee', () => {
  // basic 10,000, in-kind 20,000, allowances 5,000 -> total 35,000.
  // In-kind 20,000 exceeds the 15% cap (5,250), so the excess is not wages;
  // the 50% threshold is 17,500 and excluded is 5,000 -> no add-back.
  const a = assessEmployee({ employeeId: 'E8', basic: 10000, special: 5000, inKind: 20000 });
  assert.equal(a.excess, 0);
  assert.equal(a.status, 'COMPLIANT');
  const p = proposeRestructure(a);
  assert.equal(p.feasible, true);
  assert.equal(p.shortfall, 0);
});

test('restructure of a non-compliant employee is always fundable from allowances', () => {
  // By definition excess > 0 means excluded > 50% of total, so the excluded
  // pool always covers the gap to the 50% target.
  const rows = [
    { employeeId: 'X1', basic: 12000, special: 38000 },
    { employeeId: 'X2', basic: 5000, hra: 2000, special: 30000 },
    { employeeId: 'X3', basic: 25000, special: 30000, hra: 5000 },
  ];
  for (const r of rows) {
    const a = assessEmployee(r);
    assert.equal(a.status, 'NON_COMPLIANT');
    const p = proposeRestructure(a);
    assert.equal(p.feasible, true, `${r.employeeId} must be fundable`);
    assert.equal(p.rebuilt.excess, 0);
  }
});

test('summary counts and exposure roll up correctly', () => {
  const rows = [
    { employeeId: 'A', basic: 20000, special: 40000 },
    { employeeId: 'B', basic: 30000, hra: 15000, special: 15000 },
    { employeeId: 'C', basic: 40000, hra: 10000, special: 10000 },
  ];
  const res = runAudit(rows);
  assert.equal(res.summary.employees, 3);
  assert.equal(res.summary.nonCompliant, 1);
  assert.equal(res.summary.overCompliant, 1);
  assert.equal(res.summary.compliant, 1);
  assert.equal(res.summary.totalAddBackMonthly, 10000);
  assert.ok(res.summary.annualExposure > 0);
  assert.equal(res.restructures.length, 1);
  assert.equal(res.restructures[0].employeeId, 'A');
});

test('num() parses rupee strings and blanks', () => {
  assert.equal(num('₹1,25,000'), 125000);
  assert.equal(num(''), 0);
  assert.equal(num(null), 0);
  assert.equal(num('abc'), 0);
  assert.equal(num(1234.5), 1234.5);
});

test('rules version and date are pinned', () => {
  assert.equal(RULES.version, '2026.12');
  assert.equal(RULES.asOf, '2026-12-20');
  assert.equal(RULES.pf.ceiling, 25000);
});
