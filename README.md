# WageRule

**s.2(y) wage-compliance audits for Indian CA firms and payroll advisors.**

- **Live demo (runs in your browser, nothing uploaded):** https://srsjony.github.io/wagerule/demo/
- **Landing page:** https://srsjony.github.io/wagerule/
- **Repo:** https://github.com/srsjony/wagerule

Since 21 November 2025 the Code on Wages, 2019 has been in force. Its s.2(y) proviso
says that where excluded components (HRA, conveyance, special and other allowances,
LTA, medical) exceed one half of total remuneration, the excess is deemed to be
wages — and PF, gratuity and bonus are computed on the bigger number. On
17 September 2026 the EPF wage ceiling rose from ₹15,000 to ₹25,000 a month,
pulling another 51 lakh employees into mandatory coverage.

Every employer with an allowance-heavy structure now has a number they have not
computed. WageRule computes it for a whole payroll file, shows the exposure in
rupees, and produces the restructure.

## What is deployed where

| Surface | Where | What runs there |
|---|---|---|
| Static site + demo | GitHub Pages, `docs/` folder | Landing page and the in-browser demo (engine + xlsx reader, no server) |
| Full product | `node src/server.js` on any Node 24 host | Accounts, saved audits, Excel working paper, UPI billing, admin console |

The Pages demo is deliberately honest about the difference: it runs the full
statutory engine client-side, but does not save audits or produce the Excel
working paper. Those need the Node server.

## What it does

1. **Import** — upload an .xlsx or .csv payroll extract. The importer finds the
   header row, maps the firm's column names onto the statutory components, and
   reports what it recognised and what it ignored.
2. **Test** — for every employee: total remuneration, excluded allowances, the
   50% threshold, the excess added back, and the s.2(y) wage base.
3. **Price it** — employer exposure from the add-back (PF, EDLI, admin, gratuity,
   bonus), computed exactly by re-running the employee at the pre-add-back base.
4. **Fix it** — a per-employee restructure that lifts basic to 50% funded from
   excluded allowances, holds CTC constant, and shows employer cost and take-home
   impact.
5. **Deliver** — an Excel working paper: Summary, Employee-wise, Restructure,
   Statutory basis.

## Statutory basis (ruleset 2026.12, as of 2026-12-20)

| Rule | Value | Source |
|---|---|---|
| Wage threshold | 50% of total remuneration | Code on Wages 2019 s.2(y); MoLE FAQ Q9 (25.10.2026) |
| In-kind cap in wages | 15% | s.2(y); MoLE FAQ Q1/Q2 |
| Test frequency | Monthly | MoLE FAQ Q24 |
| EPF wage ceiling | ₹25,000 | S.O. 5109(E), 17.09.2026 |
| EPF employee / employer | 12% / 12% | EPS 8.33% capped at ₹2,083; EDLI 0.5%; admin 0.5% (min ₹500) |
| ESI ceiling | ₹21,000 | 0.75% employee / 3.25% employer |
| Gratuity | 15/26 per year | after 5 years; ceiling ₹20 lakh |
| Bonus | 8.33% minimum | eligible up to ₹21,000/month; calculated on ₹7,000 or minimum wage |

The engine reproduces the Ministry's own worked example (FAQ Q9: total ₹60,000,
basic+DA ₹20,000, allowances ₹40,000 → ₹10,000 added back → wages ₹30,000).
That case is a unit test.

## Run it

```bash
npm install
npm run seed          # optional: build the 120-employee sample workbook
npm start             # http://localhost:4180
```

Environment:

| Variable | Purpose |
|---|---|
| `PORT` | default 4180 |
| `WAGERULE_DATA_DIR` | SQLite directory (default `./data`) |
| `WAGERULE_ADMIN_EMAIL` | creates/promotes an admin account on boot |
| `WAGERULE_ADMIN_PASSWORD` | password for that account |
| `WAGERULE_UPI` | UPI VPA shown in the payment modal (default `8981333855@icici`) |
| `WAGERULE_UPI_NAME` | payee name on the UPI link |

## Tests

```bash
npm test                                  # engine tests (16)
# API tests need a server on :4199 with a scratch data dir:
WAGERULE_DATA_DIR=./data-test PORT=4199 node src/server.js &
WAGERULE_TEST_BASE=http://localhost:4199 node --test tests/api.test.mjs   # 20 tests
```

36 tests total: 16 engine, 20 API.

## Layout

```
src/
  engine/wages.js      statutory engine (pure ESM, runs server and browser)
  engine/parse.js      header detection, column mapping, CSV parsing (pure, browser-safe)
  engine/importer.js   Node wrapper: xlsx/csv -> matrix -> parse.js
  engine/report.js     Excel working paper
  db.js                SQLite schema, auth, plans, licences
  server.js            Express 5 API + static
public/
  index.html           landing page
  app.html             product shell
  app.js               client logic
  styles.css
  demo/                in-browser demo (engine copy, xlsx-lite.js, demo.js)
samples/               generated sample payroll + working paper
scripts/make-sample.mjs
scripts/build-pages.mjs  builds docs/ for GitHub Pages
docs/                  GitHub Pages output (landing + demo)
tests/
```

## Deploy

GitHub Pages (static site + demo):

```bash
node scripts/build-pages.mjs   # rebuilds docs/
git add -A && git commit -m "..." && git push
```

The full product needs a Node 24 host (the SQLite layer uses `node:sqlite`).
Set `WAGERULE_ADMIN_EMAIL` and `WAGERULE_ADMIN_PASSWORD` on first boot.

## Plans

| Plan | Price | Clients | Employees / audit | Seats |
|---|---|---|---|---|
| Trial | ₹0 | 1 | 50 | 1 |
| Starter | ₹1,499/mo · ₹14,990/yr | 5 | 500 | 1 |
| Pro | ₹3,999/mo · ₹39,990/yr | 30 | 5,000 | 3 |
| Firm | ₹9,999/mo · ₹99,990/yr | unlimited | unlimited | 10, white-label |

Payment is UPI: the app shows a QR and a reference, the customer submits the UTR,
and the admin confirms in the console, which issues a licence key automatically.

## What this is not

A computation aid and working paper. Not legal advice. Minimum wage, Professional
Tax and LWF are outside the computation. The firm remains responsible for the
positions it takes.
