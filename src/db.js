/**
 * WageRule database layer — SQLite via node:sqlite (built into Node 24).
 * No external DB to install; the file lives in ./data/wagerule.db.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.WAGERULE_DATA_DIR || join(__dirname, '..', 'data');
mkdirSync(DATA_DIR, { recursive: true });

export const DB_PATH = join(DATA_DIR, 'wagerule.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  firm_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member',
  plan TEXT NOT NULL DEFAULT 'free',
  plan_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  gstin TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  contact_name TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  headcount INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  period TEXT NOT NULL DEFAULT '',
  rules_version TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  employee_count INTEGER NOT NULL DEFAULT 0,
  non_compliant INTEGER NOT NULL DEFAULT 0,
  annual_exposure INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  designation TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  years_of_service REAL NOT NULL DEFAULT 0,
  total_remuneration REAL NOT NULL DEFAULT 0,
  excess REAL NOT NULL DEFAULT 0,
  wages REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'COMPLIANT',
  risk TEXT NOT NULL DEFAULT 'LOW',
  annual_exposure INTEGER NOT NULL DEFAULT 0,
  result_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS licences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  plan TEXT NOT NULL,
  months INTEGER NOT NULL DEFAULT 12,
  status TEXT NOT NULL DEFAULT 'issued',
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  activated_at TEXT,
  expires_at TEXT,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  months INTEGER NOT NULL DEFAULT 12,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi',
  reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  confirmed_at TEXT,
  confirmed_by INTEGER,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  firm_name TEXT NOT NULL DEFAULT '',
  headcount TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'landing',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_clients_user ON clients(user_id);
CREATE INDEX IF NOT EXISTS idx_audits_client ON audits(client_id);
CREATE INDEX IF NOT EXISTS idx_audits_user ON audits(user_id);
CREATE INDEX IF NOT EXISTS idx_employees_audit ON employees(audit_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
`);

/* ---------- password hashing ---------- */

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, saltHex, hashHex] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(String(password), salt, expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/* ---------- sessions ---------- */

const SESSION_DAYS = 30;

export function createSession(userId) {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  return { token, expires };
}

export function getSessionUser(token) {
  if (!token) return null;
  const row = db.prepare(
    `SELECT s.token, s.expires_at, u.id, u.email, u.name, u.firm_name, u.phone, u.role, u.plan, u.plan_expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`
  ).get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return row;
}

export function destroySession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

/* ---------- plans ---------- */

export const PLANS = {
  free: {
    id: 'free', name: 'Trial', priceMonthly: 0, priceAnnual: 0,
    clients: 1, employeesPerAudit: 50, users: 1, whiteLabel: false, excel: true,
    blurb: 'One client, 50 employees, full engine and report.',
  },
  starter: {
    id: 'starter', name: 'Starter', priceMonthly: 1499, priceAnnual: 14990,
    clients: 5, employeesPerAudit: 500, users: 1, whiteLabel: false, excel: true,
    blurb: '5 clients, 500 employees per audit, Excel working papers.',
  },
  pro: {
    id: 'pro', name: 'Pro', priceMonthly: 3999, priceAnnual: 39990,
    clients: 30, employeesPerAudit: 5000, users: 3, whiteLabel: false, excel: true,
    blurb: '30 clients, 5,000 employees per audit, 3 seats.',
  },
  firm: {
    id: 'firm', name: 'Firm', priceMonthly: 9999, priceAnnual: 99990,
    clients: 100000, employeesPerAudit: 100000, users: 10, whiteLabel: true, excel: true,
    blurb: 'Unlimited clients, white-label reports, 10 seats.',
  },
};

export function planOf(user) {
  const p = PLANS[user?.plan] || PLANS.free;
  if (p.id !== 'free' && user?.plan_expires_at && new Date(user.plan_expires_at).getTime() < Date.now()) {
    return PLANS.free;
  }
  return p;
}

/* ---------- licence keys ---------- */

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeLicenceKey(plan) {
  const bytes = randomBytes(12);
  let body = '';
  for (let i = 0; i < 12; i += 1) body += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  return `WR-${plan.slice(0, 3).toUpperCase()}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

export function issueLicence(userId, plan, months, note = '') {
  const key = makeLicenceKey(plan);
  db.prepare(
    'INSERT INTO licences (key, user_id, plan, months, status, note) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(key, userId, plan, months, userId ? 'issued' : 'unassigned', note);
  return key;
}

export function activateLicence(key, userId) {
  const lic = db.prepare('SELECT * FROM licences WHERE key = ?').get(String(key || '').trim().toUpperCase());
  if (!lic) return { ok: false, error: 'Licence key not found.' };
  if (lic.status === 'revoked') return { ok: false, error: 'This licence key has been revoked.' };
  if (lic.user_id && lic.user_id !== userId) return { ok: false, error: 'This licence key belongs to another account.' };

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  const now = Date.now();
  const current = user.plan_expires_at ? new Date(user.plan_expires_at).getTime() : 0;
  const base = Math.max(now, current);
  const expires = new Date(base + lic.months * 30 * 86400_000).toISOString();

  db.prepare('UPDATE users SET plan = ?, plan_expires_at = ? WHERE id = ?').run(lic.plan, expires, userId);
  db.prepare('UPDATE licences SET user_id = ?, status = ?, activated_at = ?, expires_at = ? WHERE id = ?')
    .run(userId, 'active', new Date().toISOString(), expires, lic.id);
  return { ok: true, plan: lic.plan, expires, months: lic.months };
}

/* ---------- events ---------- */

export function logEvent(name, meta = '') {
  try {
    db.prepare('INSERT INTO events (name, meta) VALUES (?, ?)').run(name, String(meta).slice(0, 500));
  } catch { /* never let analytics break a request */ }
}

export function countEvent(name) {
  return db.prepare('SELECT COUNT(*) AS c FROM events WHERE name = ?').get(name)?.c ?? 0;
}

/* ---------- misc ---------- */

export function nowIso() {
  return new Date().toISOString();
}

export function isAdmin(user) {
  return user?.role === 'admin';
}
