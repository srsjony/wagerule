/**
 * API integration tests — run against a live server on PORT (default 4199).
 * Start the server first:  PORT=4199 WAGERULE_DATA_DIR=./data-test node src/server.js
 * Then:                    node --test tests/api.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.WAGERULE_TEST_BASE || 'http://localhost:4199';
const SAMPLE = join(__dirname, '..', 'samples', 'sample-payroll-120.xlsx');

async function call(path, opts = {}) {
  const res = await fetch(BASE + path, opts);
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

function json(method, data, token) {
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(data),
  };
}

const stamp = Date.now();
const email = `test-${stamp}@example.test`;
let token = null;

test('health endpoint reports the pinned ruleset', async () => {
  const r = await call('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.rules, '2026.12');
});

test('register creates an account and returns a token', async () => {
  const r = await call('/api/auth/register', json('POST', {
    email, password: 'Test-Password-2026', name: 'Test User', firmName: 'Test & Co',
  }));
  assert.equal(r.status, 201);
  assert.ok(r.body.token);
  token = r.body.token;
});

test('duplicate registration is rejected', async () => {
  const r = await call('/api/auth/register', json('POST', { email, password: 'Test-Password-2026' }));
  assert.equal(r.status, 409);
});

test('short password is rejected', async () => {
  const r = await call('/api/auth/register', json('POST', { email: `x-${stamp}@example.test`, password: 'short' }));
  assert.equal(r.status, 400);
});

test('login with wrong password is rejected', async () => {
  const r = await call('/api/auth/login', json('POST', { email, password: 'wrong-password' }));
  assert.equal(r.status, 401);
});

test('me returns the signed-in user on the free plan', async () => {
  const r = await call('/api/me', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.email, email);
  assert.equal(r.body.user.plan, 'free');
  assert.equal(r.body.user.limits.clients, 1);
});

test('unauthenticated audit list is rejected', async () => {
  const r = await call('/api/audits');
  assert.equal(r.status, 401);
});

test('preview runs the engine on the sample file without an account', async () => {
  const fd = new FormData();
  fd.append('file', new Blob([readFileSync(SAMPLE)]), 'sample-payroll-120.xlsx');
  const res = await fetch(`${BASE}/api/audits/preview`, { method: 'POST', body: fd });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.summary.employees, 120);
  assert.equal(body.summary.nonCompliant, 90);
  assert.equal(body.summary.compliant, 15);
  assert.equal(body.summary.overCompliant, 15);
  assert.equal(body.summary.totalAddBackMonthly, 386663);
  assert.equal(body.summary.annualExposure, 519648);
  assert.equal(body.meta.rowsFound, 120);
  assert.ok(body.meta.mapping.recognised.includes('Basic pay'));
});

test('preview rejects a file with no recognisable header', async () => {
  const fd = new FormData();
  fd.append('file', new Blob(['just,some,random\n1,2,3\n']), 'junk.csv');
  const res = await fetch(`${BASE}/api/audits/preview`, { method: 'POST', body: fd });
  const body = await res.json();
  assert.equal(res.status, 400);
  assert.match(body.error, /header/i);
});

test('free plan blocks a 120-employee audit (50-employee cap)', async () => {
  const fd = new FormData();
  fd.append('file', new Blob([readFileSync(SAMPLE)]), 'sample-payroll-120.xlsx');
  fd.append('clientName', 'Blocked Co');
  const res = await fetch(`${BASE}/api/audits`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
  const body = await res.json();
  assert.equal(res.status, 402);
  assert.match(body.error, /50 employees/);
});

test('a small CSV audit saves on the free plan', async () => {
  const csv = 'Employee ID,Employee Name,Basic,HRA,Special Allowance,Years of Service\n'
    + 'E1,Asha Rao,20000,5000,25000,6\n'
    + 'E2,Ravi Kumar,30000,15000,15000,3\n';
  const fd = new FormData();
  fd.append('file', new Blob([csv]), 'small.csv');
  fd.append('clientName', 'Small Client');
  fd.append('title', 'Small audit');
  const res = await fetch(`${BASE}/api/audits`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
  const body = await res.json();
  assert.equal(res.status, 201);
  assert.equal(body.summary.employees, 2);
  assert.equal(body.summary.nonCompliant, 1);
  assert.equal(body.summary.compliant, 1);
});

test('saved audit detail returns assessments and restructures', async () => {
  const list = await call('/api/audits', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(list.status, 200);
  assert.ok(list.body.audits.length >= 1);
  const id = list.body.audits[0].id;
  const detail = await call(`/api/audits/${id}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.assessments.length, 2);
  assert.equal(detail.body.restructures.length, 1);
  assert.ok(detail.body.restructures[0].increase > 0);
});

test('Excel working paper downloads and has the right sheets', async () => {
  const list = await call('/api/audits', { headers: { Authorization: `Bearer ${token}` } });
  const id = list.body.audits[0].id;
  const res = await fetch(`${BASE}/api/audits/${id}/xlsx`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(buf.length > 8000);
  assert.equal(buf.slice(0, 2).toString(), 'PK'); // xlsx is a zip
});

test('another user cannot read the audit', async () => {
  const other = await call('/api/auth/register', json('POST', {
    email: `other-${stamp}@example.test`, password: 'Other-Password-2026',
  }));
  const list = await call('/api/audits', { headers: { Authorization: `Bearer ${token}` } });
  const id = list.body.audits[0].id;
  const r = await call(`/api/audits/${id}`, { headers: { Authorization: `Bearer ${other.body.token}` } });
  assert.equal(r.status, 404);
});

test('payment intent creates a UPI reference and QR', async () => {
  const r = await call('/api/payments', json('POST', { plan: 'starter', months: 12 }, token));
  assert.equal(r.status, 201);
  assert.equal(r.body.amount, 14990);
  assert.match(r.body.reference, /^WR/);
  assert.ok(r.body.qr.startsWith('data:image/png;base64,'));
  assert.ok(r.body.upiUrl.includes('am=14990'));
});

test('payment claim requires a UTR', async () => {
  const list = await call('/api/payments', { headers: { Authorization: `Bearer ${token}` } });
  const id = list.body.payments[0].id;
  const bad = await call(`/api/payments/${id}/claim`, json('POST', { utr: '123' }, token));
  assert.equal(bad.status, 400);
  const ok = await call(`/api/payments/${id}/claim`, json('POST', { utr: '412938475610' }, token));
  assert.equal(ok.status, 200);
});

test('non-admin cannot reach the admin console', async () => {
  const r = await call('/api/admin/overview', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(r.status, 403);
});

test('licence activation rejects an unknown key', async () => {
  const r = await call('/api/licence/activate', json('POST', { key: 'WR-PRO-AAAA-BBBB-CCCC' }, token));
  assert.equal(r.status, 400);
});

test('lead capture validates the email', async () => {
  const bad = await call('/api/leads', json('POST', { email: 'not-an-email' }));
  assert.equal(bad.status, 400);
  const ok = await call('/api/leads', json('POST', { email: `lead-${stamp}@example.test`, firmName: 'Lead & Co', headcount: '200' }));
  assert.equal(ok.status, 201);
});

test('logout invalidates the session', async () => {
  const r = await call('/api/auth/logout', json('POST', {}, token));
  assert.equal(r.status, 200);
  const me = await call('/api/me', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(me.body.user, null);
});
