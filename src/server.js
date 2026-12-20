/**
 * WageRule server — Express 5 + node:sqlite.
 *
 * Routes:
 *   GET  /                      landing page
 *   GET  /app                   the product (SPA shell)
 *   POST /api/auth/register     create account
 *   POST /api/auth/login
 *   POST /api/auth/logout
 *   GET  /api/me
 *   POST /api/audits/preview    free: run the engine on an uploaded file, no save
 *   POST /api/audits            save an audit (plan limits apply)
 *   GET  /api/audits            list
 *   GET  /api/audits/:id        detail
 *   GET  /api/audits/:id/xlsx   download working paper
 *   POST /api/clients
 *   GET  /api/clients
 *   POST /api/licence/activate
 *   POST /api/payments          create a payment intent (UPI reference)
 *   GET  /api/plans
 *   POST /api/leads
 *   GET  /api/admin/*           admin only
 */
import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  db, hashPassword, verifyPassword, createSession, getSessionUser, destroySession,
  PLANS, planOf, issueLicence, activateLicence, logEvent, countEvent, isAdmin, nowIso,
} from './db.js';
import { runAudit, proposeRestructure, RULES } from './engine/wages.js';
import { importPayroll, mappingReport } from './engine/importer.js';
import { toBuffer } from './engine/report.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PORT = Number(process.env.PORT || 4180);
const UPI_VPA = process.env.WAGERULE_UPI || '8981333855@icici';
const UPI_NAME = process.env.WAGERULE_UPI_NAME || 'WageRule';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

/* ---------- auth middleware ---------- */

function bearer(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  const cookie = req.headers.cookie || '';
  const m = /(?:^|;\s*)wr_session=([^;]+)/.exec(cookie);
  return m ? decodeURIComponent(m[1]) : null;
}

function attachUser(req, _res, next) {
  const token = bearer(req);
  req.sessionToken = token;
  req.user = token ? getSessionUser(token) : null;
  next();
}
app.use(attachUser);

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue.' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue.' });
  if (!isAdmin(req.user)) return res.status(403).json({ error: 'Admin access required.' });
  next();
}

function setCookie(res, token, expires) {
  const maxAge = Math.floor((new Date(expires).getTime() - Date.now()) / 1000);
  res.setHeader('Set-Cookie', `wr_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`);
}

/* ---------- static ---------- */

app.use('/static', express.static(join(ROOT, 'public'), { maxAge: '5m' }));

app.get('/', (_req, res) => res.sendFile(join(ROOT, 'public', 'index.html')));
app.get('/app', (_req, res) => res.sendFile(join(ROOT, 'public', 'app.html')));
app.get('/pricing', (_req, res) => res.sendFile(join(ROOT, 'public', 'pricing.html')));

/* ---------- auth ---------- */

app.post('/api/auth/register', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const name = String(req.body.name || '').trim();
  const firmName = String(req.body.firmName || req.body.firm_name || '').trim();
  const phone = String(req.body.phone || '').trim();

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) return res.status(409).json({ error: 'An account with this email already exists.' });

  const info = db.prepare(
    'INSERT INTO users (email, password_hash, name, firm_name, phone) VALUES (?, ?, ?, ?, ?)'
  ).run(email, hashPassword(password), name, firmName, phone);
  const userId = Number(info.lastInsertRowid);
  const { token, expires } = createSession(userId);
  setCookie(res, token, expires);
  logEvent('signup', email);
  res.status(201).json({ token, user: { id: userId, email, name, firmName, plan: 'free' } });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }
  const { token, expires } = createSession(user.id);
  setCookie(res, token, expires);
  logEvent('login', email);
  res.json({
    token,
    user: { id: user.id, email: user.email, name: user.name, firmName: user.firm_name, plan: user.plan, role: user.role },
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (req.sessionToken) destroySession(req.sessionToken);
  res.setHeader('Set-Cookie', 'wr_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const plan = planOf(req.user);
  res.json({
    user: {
      id: req.user.id, email: req.user.email, name: req.user.name, firmName: req.user.firm_name,
      phone: req.user.phone, role: req.user.role, plan: plan.id, planName: plan.name,
      planExpiresAt: req.user.plan_expires_at, limits: plan,
    },
  });
});

/* ---------- plans ---------- */

app.get('/api/plans', (_req, res) => {
  res.json({ plans: Object.values(PLANS), rules: { version: RULES.version, asOf: RULES.asOf } });
});

/* ---------- clients ---------- */

app.get('/api/clients', requireAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT c.*, (SELECT COUNT(*) FROM audits a WHERE a.client_id = c.id) AS audit_count
     FROM clients c WHERE c.user_id = ? ORDER BY c.created_at DESC`
  ).all(req.user.id);
  res.json({ clients: rows });
});

app.post('/api/clients', requireAuth, (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Client name is required.' });
  const plan = planOf(req.user);
  const count = db.prepare('SELECT COUNT(*) AS c FROM clients WHERE user_id = ?').get(req.user.id).c;
  if (count >= plan.clients) {
    return res.status(402).json({ error: `Your ${plan.name} plan allows ${plan.clients} client${plan.clients === 1 ? '' : 's'}. Upgrade to add more.` });
  }
  const info = db.prepare(
    'INSERT INTO clients (user_id, name, gstin, state, contact_name, contact_email, headcount, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    req.user.id, name, String(req.body.gstin || '').trim(), String(req.body.state || '').trim(),
    String(req.body.contactName || '').trim(), String(req.body.contactEmail || '').trim(),
    Number(req.body.headcount || 0), String(req.body.notes || '').trim()
  );
  res.status(201).json({ id: Number(info.lastInsertRowid), name });
});

/* ---------- audits ---------- */

function persistAudit(userId, clientId, title, period, audit) {
  const s = audit.summary;
  const info = db.prepare(
    `INSERT INTO audits (client_id, user_id, title, period, rules_version, summary_json, employee_count, non_compliant, annual_exposure)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(clientId, userId, title, period, RULES.version, JSON.stringify(s), s.employees, s.nonCompliant, Math.round(s.annualExposure));
  const auditId = Number(info.lastInsertRowid);
  const ins = db.prepare(
    `INSERT INTO employees (audit_id, employee_id, name, designation, department, location, years_of_service,
       total_remuneration, excess, wages, status, risk, annual_exposure, result_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const a of audit.assessments) {
    ins.run(auditId, a.employeeId, a.name, a.designation, a.department, a.location, a.yearsOfService,
      a.totalRemuneration, a.excess, a.wages, a.status, a.risk, Math.round(a.annualExposure), JSON.stringify(a));
  }
  return auditId;
}

/** Free preview: parse the file and run the engine, return the first rows. */
app.post('/api/audits/preview', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Upload a payroll file (.xlsx or .csv).' });
    const imported = await importPayroll(req.file.buffer, req.file.originalname);
    if (imported.error) return res.status(400).json({ error: imported.error, ...imported });
    if (!imported.rows.length) return res.status(400).json({ error: 'No employee rows found below the header.' });

    const audit = runAudit(imported.rows);
    logEvent('preview', `${imported.rows.length} rows`);
    res.json({
      meta: {
        filename: req.file.originalname,
        mapping: mappingReport(imported.mapping, imported.unknown),
        rowsFound: imported.rows.length,
        skipped: imported.skipped,
      },
      summary: audit.summary,
      sample: audit.assessments.slice(0, 25),
      restructures: audit.restructures.slice(0, 10).map((r) => ({
        employeeId: r.employeeId, name: r.name, increase: r.increase, newBasic: r.newComponents.basic,
        employerDeltaMonthly: r.employerDeltaMonthly, costVsOldBaseAnnual: r.costVsOldBaseAnnual,
      })),
    });
  } catch (err) {
    console.error('preview failed', err);
    res.status(500).json({ error: 'Could not read that file. Check it is a valid .xlsx or .csv payroll export.' });
  }
});

/** Save an audit: upload + client + title. Plan limits enforced. */
app.post('/api/audits', requireAuth, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Upload a payroll file (.xlsx or .csv).' });
    const imported = await importPayroll(req.file.buffer, req.file.originalname);
    if (imported.error) return res.status(400).json({ error: imported.error });
    if (!imported.rows.length) return res.status(400).json({ error: 'No employee rows found below the header.' });

    const plan = planOf(req.user);
    if (imported.rows.length > plan.employeesPerAudit) {
      return res.status(402).json({
        error: `Your ${plan.name} plan covers ${plan.employeesPerAudit} employees per audit. This file has ${imported.rows.length}. Upgrade to run it.`,
      });
    }

    let clientId = Number(req.body.clientId || 0);
    if (!clientId) {
      const clientName = String(req.body.clientName || 'Unnamed client').trim();
      const count = db.prepare('SELECT COUNT(*) AS c FROM clients WHERE user_id = ?').get(req.user.id).c;
      if (count >= plan.clients) {
        return res.status(402).json({ error: `Your ${plan.name} plan allows ${plan.clients} client${plan.clients === 1 ? '' : 's'}. Upgrade to add more.` });
      }
      const info = db.prepare('INSERT INTO clients (user_id, name, headcount) VALUES (?, ?, ?)')
        .run(req.user.id, clientName, imported.rows.length);
      clientId = Number(info.lastInsertRowid);
    } else {
      const owned = db.prepare('SELECT id FROM clients WHERE id = ? AND user_id = ?').get(clientId, req.user.id);
      if (!owned) return res.status(404).json({ error: 'Client not found.' });
    }

    const audit = runAudit(imported.rows);
    const title = String(req.body.title || `${req.file.originalname} — ${new Date().toISOString().slice(0, 10)}`);
    const period = String(req.body.period || '');
    const auditId = persistAudit(req.user.id, clientId, title, period, audit);
    logEvent('audit_saved', `${imported.rows.length} rows`);
    res.status(201).json({ id: auditId, summary: audit.summary, clientId });
  } catch (err) {
    console.error('audit save failed', err);
    res.status(500).json({ error: 'Could not process that file.' });
  }
});

app.get('/api/audits', requireAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT a.id, a.title, a.period, a.employee_count, a.non_compliant, a.annual_exposure, a.created_at,
            c.name AS client_name
     FROM audits a JOIN clients c ON c.id = a.client_id
     WHERE a.user_id = ? ORDER BY a.created_at DESC`
  ).all(req.user.id);
  res.json({ audits: rows });
});

function loadAudit(id, userId) {
  const row = db.prepare(
    `SELECT a.*, c.name AS client_name FROM audits a JOIN clients c ON c.id = a.client_id
     WHERE a.id = ? AND a.user_id = ?`
  ).get(id, userId);
  if (!row) return null;
  const emps = db.prepare('SELECT result_json FROM employees WHERE audit_id = ? ORDER BY id').all(id);
  const assessments = emps.map((e) => JSON.parse(e.result_json));
  return { row, assessments };
}

app.get('/api/audits/:id', requireAuth, (req, res) => {
  const loaded = loadAudit(Number(req.params.id), req.user.id);
  if (!loaded) return res.status(404).json({ error: 'Audit not found.' });
  const { row, assessments } = loaded;
  const restructures = assessments
    .filter((a) => a.status === 'NON_COMPLIANT')
    .map((a) => ({ employeeId: a.employeeId, name: a.name, ...proposeRestructure(a) }));
  res.json({
    id: row.id, title: row.title, period: row.period, clientName: row.client_name,
    createdAt: row.created_at, summary: JSON.parse(row.summary_json), assessments, restructures,
  });
});

app.get('/api/audits/:id/xlsx', requireAuth, async (req, res) => {
  try {
    const loaded = loadAudit(Number(req.params.id), req.user.id);
    if (!loaded) return res.status(404).json({ error: 'Audit not found.' });
    const { row, assessments } = loaded;
    const summary = JSON.parse(row.summary_json);
    const audit = { summary, assessments, restructures: [] };
    // rebuild restructures from the stored assessments
    audit.restructures = assessments.filter((a) => a.status === 'NON_COMPLIANT')
      .map((a) => ({ employeeId: a.employeeId, name: a.name, ...proposeRestructure(a) }));

    const buf = await toBuffer(audit, { clientName: row.client_name, period: row.period });
    logEvent('xlsx_download', String(row.id));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="wagerule-audit-${row.id}.xlsx"`);
    res.send(Buffer.from(buf));
  } catch (err) {
    console.error('xlsx failed', err);
    res.status(500).json({ error: 'Could not build the workbook.' });
  }
});

/* ---------- licence + payments ---------- */

app.post('/api/licence/activate', requireAuth, (req, res) => {
  const result = activateLicence(req.body.key, req.user.id);
  if (!result.ok) return res.status(400).json({ error: result.error });
  logEvent('licence_activated', result.plan);
  res.json(result);
});

app.get('/api/payments', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ payments: rows });
});

app.post('/api/payments', requireAuth, async (req, res) => {
  try {
    const planId = String(req.body.plan || '');
    const months = Number(req.body.months || 12);
    const plan = PLANS[planId];
    if (!plan || plan.id === 'free') return res.status(400).json({ error: 'Choose a paid plan.' });
    if (![1, 12].includes(months)) return res.status(400).json({ error: 'Choose monthly or annual billing.' });

    const amount = months === 12 ? plan.priceAnnual : plan.priceMonthly;
    const reference = `WR${Date.now().toString(36).toUpperCase()}`;
    const info = db.prepare(
      'INSERT INTO payments (user_id, plan, months, amount, method, reference, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(req.user.id, planId, months, amount, 'upi', reference, 'pending');

    const upiUrl = `upi://pay?pa=${encodeURIComponent(UPI_VPA)}&pn=${encodeURIComponent(UPI_NAME)}&am=${amount}&cu=INR&tn=${encodeURIComponent(reference)}`;
    const qr = await QRCode.toDataURL(upiUrl, { width: 320, margin: 1 });
    logEvent('pay_intent', `${planId}/${months}m/${amount}`);
    res.status(201).json({
      id: Number(info.lastInsertRowid), reference, amount, plan: planId, months, upiUrl, qr, vpa: UPI_VPA,
    });
  } catch (err) {
    console.error('payment failed', err);
    res.status(500).json({ error: 'Could not start the payment.' });
  }
});

app.post('/api/payments/:id/claim', requireAuth, (req, res) => {
  const p = db.prepare('SELECT * FROM payments WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
  if (!p) return res.status(404).json({ error: 'Payment not found.' });
  const utr = String(req.body.utr || '').trim();
  if (utr.length < 6) return res.status(400).json({ error: 'Enter the UPI reference number (UTR) from your payment app.' });
  db.prepare("UPDATE payments SET reference = ?, status = 'claimed', note = ? WHERE id = ?")
    .run(`${p.reference} / UTR ${utr}`, utr, p.id);
  logEvent('pay_claimed', p.reference);
  res.json({ ok: true, message: 'Received. We will confirm and activate your licence within one business day.' });
});

/* ---------- leads ---------- */

app.post('/api/leads', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  db.prepare('INSERT INTO leads (email, firm_name, headcount, message, source) VALUES (?, ?, ?, ?, ?)')
    .run(email, String(req.body.firmName || '').trim(), String(req.body.headcount || '').trim(),
      String(req.body.message || '').trim(), String(req.body.source || 'landing').trim());
  logEvent('lead', email);
  res.status(201).json({ ok: true });
});

/* ---------- admin ---------- */

app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const users = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  const paid = db.prepare("SELECT COUNT(*) AS c FROM users WHERE plan != 'free'").get().c;
  const audits = db.prepare('SELECT COUNT(*) AS c FROM audits').get().c;
  const leads = db.prepare('SELECT COUNT(*) AS c FROM leads').get().c;
  const revenue = db.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE status = 'confirmed'").get().s;
  const pending = db.prepare("SELECT COUNT(*) AS c FROM payments WHERE status IN ('pending','claimed')").get().c;
  res.json({
    users, paid, audits, leads, revenue, pending,
    events: {
      previews: countEvent('preview'), signups: countEvent('signup'), payIntents: countEvent('pay_intent'),
      licenceActivations: countEvent('licence_activated'), xlsxDownloads: countEvent('xlsx_download'),
    },
  });
});

app.get('/api/admin/payments', requireAdmin, (_req, res) => {
  const rows = db.prepare(
    `SELECT p.*, u.email, u.firm_name FROM payments p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 200`
  ).all();
  res.json({ payments: rows });
});

app.post('/api/admin/payments/:id/confirm', requireAdmin, (req, res) => {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Payment not found.' });
  if (p.status === 'confirmed') return res.json({ ok: true, already: true });
  db.prepare("UPDATE payments SET status = 'confirmed', confirmed_at = ?, confirmed_by = ? WHERE id = ?")
    .run(nowIso(), req.user.id, p.id);
  const key = issueLicence(p.user_id, p.plan, p.months, `payment ${p.reference}`);
  logEvent('payment_confirmed', p.reference);
  res.json({ ok: true, licenceKey: key });
});

app.get('/api/admin/users', requireAdmin, (_req, res) => {
  const rows = db.prepare(
    `SELECT u.id, u.email, u.name, u.firm_name, u.plan, u.plan_expires_at, u.role, u.created_at,
            (SELECT COUNT(*) FROM audits a WHERE a.user_id = u.id) AS audits
     FROM users u ORDER BY u.created_at DESC LIMIT 200`
  ).all();
  res.json({ users: rows });
});

app.get('/api/admin/leads', requireAdmin, (_req, res) => {
  res.json({ leads: db.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 200').all() });
});

app.post('/api/admin/licences', requireAdmin, (req, res) => {
  const plan = String(req.body.plan || 'starter');
  const months = Number(req.body.months || 12);
  const userId = req.body.userId ? Number(req.body.userId) : null;
  if (!PLANS[plan] || plan === 'free') return res.status(400).json({ error: 'Unknown plan.' });
  const key = issueLicence(userId, plan, months, String(req.body.note || 'manual issue'));
  res.status(201).json({ key, plan, months });
});

/* ---------- health ---------- */

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rules: RULES.version, asOf: RULES.asOf, time: nowIso() });
});

/* ---------- boot ---------- */

function ensureAdmin() {
  const email = process.env.WAGERULE_ADMIN_EMAIL;
  if (!email) return;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (existing) {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
    return;
  }
  const password = process.env.WAGERULE_ADMIN_PASSWORD || 'changeme-now-123';
  db.prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)')
    .run(email.toLowerCase(), hashPassword(password), 'Admin', 'admin');
}

if (process.env.NODE_ENV !== 'test') {
  ensureAdmin();
  app.listen(PORT, () => {
    console.log(`WageRule listening on http://localhost:${PORT}`);
    console.log(`Rules ${RULES.version} (as of ${RULES.asOf})`);
  });
}

export default app;
