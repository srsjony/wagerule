/* WageRule app — vanilla JS, no build step. */
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const state = {
    user: null,
    view: 'dashboard',
    file: null,
    preview: null,
    audit: null,
    auditTab: 'all',
    plans: [],
  };

  const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const inr2 = (n) => '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (n) => ((Number(n) || 0) * 100).toFixed(1) + '%';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.body && !(opts.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, { ...opts, headers, credentials: 'same-origin' });
    let data = null;
    try { data = await res.json(); } catch { data = {}; }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function flash(msg, kind = 'ok') {
    const el = $('#flash');
    el.className = `alert alert-${kind === 'error' ? 'error' : kind === 'info' ? 'info' : 'ok'}`;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(flash._t);
    flash._t = setTimeout(() => el.classList.add('hidden'), 6000);
  }

  /* ---------------- auth ---------------- */

  function showAuth(tab = 'login') {
    $('#authView').classList.remove('hidden');
    $('#appView').classList.add('hidden');
    $('#newAuditTop').classList.add('hidden');
    $('#logoutLink').classList.add('hidden');
    $$('#authTabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('#loginForm').classList.toggle('hidden', tab !== 'login');
    $('#signupForm').classList.toggle('hidden', tab !== 'signup');
  }

  function showApp() {
    $('#authView').classList.add('hidden');
    $('#appView').classList.remove('hidden');
    $('#newAuditTop').classList.remove('hidden');
    $('#logoutLink').classList.remove('hidden');
    const u = state.user;
    $('#whoami').textContent = u ? `${u.firmName || u.name || u.email} · ${u.planName || u.plan}` : '';
    const isAdmin = u && u.role === 'admin';
    $('#adminNav').classList.toggle('hidden', !isAdmin);
    $('#adminHead').classList.toggle('hidden', !isAdmin);
    go('dashboard');
  }

  async function refreshMe() {
    const d = await api('/api/me');
    state.user = d.user;
    return d.user;
  }

  /* ---------------- navigation ---------------- */

  function go(view) {
    state.view = view;
    $$('.view').forEach((v) => v.classList.add('hidden'));
    const el = $(`#view-${view}`);
    if (el) el.classList.remove('hidden');
    $$('.side .navitem').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
    if (view === 'dashboard') loadDashboard();
    if (view === 'audits') loadAudits();
    if (view === 'clients') loadClients();
    if (view === 'billing') loadBilling();
    if (view === 'admin') loadAdmin();
  }

  /* ---------------- dashboard ---------------- */

  async function loadDashboard() {
    try {
      const [{ audits }, { clients }] = await Promise.all([api('/api/audits'), api('/api/clients')]);
      const totalExposure = audits.reduce((s, a) => s + (a.annual_exposure || 0), 0);
      const totalEmp = audits.reduce((s, a) => s + (a.employee_count || 0), 0);
      const totalNc = audits.reduce((s, a) => s + (a.non_compliant || 0), 0);
      $('#dashSub').textContent = `${state.user.firmName || state.user.name || 'Your workspace'} · ${state.user.planName} plan`;
      $('#dashKpis').innerHTML = `
        <div class="kpi"><div class="k">Audits</div><div class="v">${audits.length}</div></div>
        <div class="kpi"><div class="k">Employees tested</div><div class="v">${totalEmp}</div></div>
        <div class="kpi"><div class="k">Non-compliant</div><div class="v ${totalNc ? 'red' : ''}">${totalNc}</div></div>
        <div class="kpi"><div class="k">Annual exposure</div><div class="v ${totalExposure ? 'red' : ''}">${inr(totalExposure)}</div></div>`;
      $('#dashAudits').innerHTML = audits.length ? auditsTable(audits.slice(0, 8)) : '<p class="muted small">No audits yet. Run your first one.</p>';
    } catch (e) { flash(e.message, 'error'); }
  }

  function auditsTable(audits) {
    return `<table class="data"><thead><tr>
      <th>Client</th><th>Audit</th><th class="right">Employees</th><th class="right">Non-compliant</th>
      <th class="right">Annual exposure</th><th>Saved</th><th></th></tr></thead><tbody>
      ${audits.map((a) => `<tr>
        <td>${esc(a.client_name)}</td>
        <td>${esc(a.title)}${a.period ? `<br><span class="small muted">${esc(a.period)}</span>` : ''}</td>
        <td class="num">${a.employee_count}</td>
        <td class="num">${a.non_compliant ? `<span class="pill pill-red">${a.non_compliant}</span>` : '<span class="pill pill-green">0</span>'}</td>
        <td class="num">${inr(a.annual_exposure)}</td>
        <td class="small muted">${String(a.created_at).slice(0, 10)}</td>
        <td><button class="btn btn-ghost btn-sm" data-open-audit="${a.id}">Open</button></td>
      </tr>`).join('')}
    </tbody></table>`;
  }

  /* ---------------- new audit ---------------- */

  function wireDropzone() {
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
    $('#clearFile').addEventListener('click', () => {
      state.file = null; state.preview = null;
      $('#previewPanel').classList.add('hidden');
      $('#savePanel').classList.add('hidden');
      $('#fileChosen').textContent = '';
      input.value = '';
    });
  }

  async function handleFile(file) {
    state.file = file;
    $('#fileChosen').textContent = `Selected: ${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
    const fd = new FormData();
    fd.append('file', file);
    $('#previewPanel').classList.remove('hidden');
    $('#previewMeta').textContent = 'Running the s.2(y) test…';
    $('#previewKpis').innerHTML = '';
    $('#previewTable').innerHTML = '';
    $('#savePanel').classList.add('hidden');
    try {
      const d = await api('/api/audits/preview', { method: 'POST', body: fd });
      state.preview = d;
      renderPreview(d);
      $('#savePanel').classList.remove('hidden');
      if (!$('#saveClient').value) {
        $('#saveClient').value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 60);
      }
    } catch (e) {
      $('#previewMeta').textContent = '';
      $('#previewPanel').classList.remove('hidden');
      $('#previewKpis').innerHTML = `<div class="alert alert-error" style="grid-column:1/-1">${esc(e.message)}</div>`;
    }
  }

  function renderPreview(d) {
    const s = d.summary;
    $('#previewMeta').textContent = `${d.meta.rowsFound} employees found in ${d.meta.filename}${d.meta.skipped ? ` (${d.meta.skipped} non-employee rows skipped)` : ''}`;
    const rec = d.meta.mapping.recognised || [];
    const ign = d.meta.mapping.ignored || [];
    $('#previewMapping').innerHTML =
      `<div><b>Columns recognised:</b> ${rec.length ? rec.map(esc).join(', ') : '<span class="muted">none</span>'}</div>` +
      (ign.length ? `<div style="margin-top:4px"><b>Ignored:</b> <span class="muted">${ign.map(esc).join(', ')}</span></div>` : '');
    $('#previewKpis').innerHTML = `
      <div class="kpi"><div class="k">Employees</div><div class="v">${s.employees}</div></div>
      <div class="kpi"><div class="k">Non-compliant</div><div class="v red">${s.nonCompliant}</div></div>
      <div class="kpi"><div class="k">Add-back / month</div><div class="v">${inr(s.totalAddBackMonthly)}</div></div>
      <div class="kpi"><div class="k">Annual exposure</div><div class="v red">${inr(s.annualExposure)}</div></div>`;
    $('#previewTable').innerHTML = employeeTable(d.sample, false);
  }

  function employeeTable(rows, showAll = true) {
    if (!rows || !rows.length) return '<p class="muted small">No rows.</p>';
    return `<div style="overflow-x:auto"><table class="data"><thead><tr>
      <th>Employee</th><th class="right">Total remuneration</th><th class="right">Excluded</th>
      <th class="right">50% threshold</th><th class="right">Excess added back</th><th class="right">Wages</th>
      <th class="right">Wage share</th><th>Status</th></tr></thead><tbody>
      ${rows.map((a) => `<tr>
        <td><b>${esc(a.name || a.employeeId)}</b>${a.designation ? `<br><span class="small muted">${esc(a.designation)}</span>` : ''}</td>
        <td class="num">${inr2(a.totalRemuneration)}</td>
        <td class="num">${inr2(a.excluded)}</td>
        <td class="num">${inr2(a.threshold)}</td>
        <td class="num">${a.excess > 0 ? `<b style="color:var(--danger)">${inr2(a.excess)}</b>` : '—'}</td>
        <td class="num">${inr2(a.wages)}</td>
        <td class="num">${pct(a.wageShare)}</td>
        <td>${statusPill(a.status)}</td>
      </tr>`).join('')}
    </tbody></table></div>`;
  }

  function statusPill(status) {
    if (status === 'NON_COMPLIANT') return '<span class="pill pill-red">Non-compliant</span>';
    if (status === 'OVER_COMPLIANT') return '<span class="pill pill-amber">Over-compliant</span>';
    return '<span class="pill pill-green">Compliant</span>';
  }

  async function saveAudit() {
    if (!state.file) return flash('Choose a payroll file first.', 'error');
    const fd = new FormData();
    fd.append('file', state.file);
    fd.append('clientName', $('#saveClient').value.trim() || 'Unnamed client');
    fd.append('period', $('#savePeriod').value.trim());
    fd.append('title', $('#saveTitle').value.trim() || `${state.file.name} — ${new Date().toISOString().slice(0, 10)}`);
    const btn = $('#saveAuditBtn');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const d = await api('/api/audits', { method: 'POST', body: fd });
      flash('Audit saved.');
      state.file = null; state.preview = null;
      $('#previewPanel').classList.add('hidden');
      $('#savePanel').classList.add('hidden');
      $('#fileChosen').textContent = '';
      $('#fileInput').value = '';
      openAudit(d.id);
    } catch (e) {
      flash(e.message, 'error');
    } finally {
      btn.disabled = false; btn.textContent = 'Save audit';
    }
  }

  /* ---------------- audits ---------------- */

  async function loadAudits() {
    try {
      const { audits } = await api('/api/audits');
      $('#auditsList').innerHTML = audits.length ? auditsTable(audits) : '<p class="muted small">No audits yet.</p>';
    } catch (e) { flash(e.message, 'error'); }
  }

  async function openAudit(id) {
    try {
      const d = await api(`/api/audits/${id}`);
      state.audit = d;
      state.auditTab = 'all';
      go('audit');
      const s = d.summary;
      $('#auditTitle').textContent = d.title;
      $('#auditSub').textContent = `${d.clientName}${d.period ? ' · ' + d.period : ''} · saved ${String(d.createdAt).slice(0, 10)}`;
      $('#downloadXlsx').href = `/api/audits/${id}/xlsx`;
      $('#auditKpis').innerHTML = `
        <div class="kpi"><div class="k">Employees</div><div class="v">${s.employees}</div></div>
        <div class="kpi"><div class="k">Non-compliant</div><div class="v red">${s.nonCompliant}</div></div>
        <div class="kpi"><div class="k">Add-back / month</div><div class="v">${inr(s.totalAddBackMonthly)}</div></div>
        <div class="kpi"><div class="k">Annual exposure</div><div class="v red">${inr(s.annualExposure)}</div></div>`;
      $$('#auditTabs button').forEach((b) => b.classList.toggle('active', b.dataset.atab === 'all'));
      renderAuditTab();
    } catch (e) { flash(e.message, 'error'); }
  }

  function renderAuditTab() {
    const d = state.audit;
    if (!d) return;
    const tab = state.auditTab;
    if (tab === 'restructure') {
      const rs = d.restructures || [];
      if (!rs.length) { $('#auditTable').innerHTML = '<p class="muted small">No non-compliant employees — nothing to restructure.</p>'; return; }
      $('#auditTable').innerHTML = restructureTable(rs);
      return;
    }
    const rows = tab === 'all' ? d.assessments : d.assessments.filter((a) => a.status === tab);
    $('#auditTable').innerHTML = rows.length ? employeeTable(rows) : '<p class="muted small">No employees in this category.</p>';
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
    <p class="small muted" style="margin-top:10px">Total remuneration held constant. Basic pay is raised to bring basic+DA to 50% of total remuneration, funded from excluded allowances (special allowance first). Download the Excel working paper for the full working.</p>`;
  }

  /* ---------------- clients ---------------- */

  async function loadClients() {
    try {
      const { clients } = await api('/api/clients');
      $('#clientsList').innerHTML = clients.length ? `<table class="data"><thead><tr>
        <th>Client</th><th>GSTIN</th><th>State</th><th class="right">Headcount</th><th class="right">Audits</th><th>Added</th></tr></thead><tbody>
        ${clients.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td class="mono">${esc(c.gstin) || '—'}</td>
          <td>${esc(c.state) || '—'}</td><td class="num">${c.headcount || '—'}</td><td class="num">${c.audit_count}</td>
          <td class="small muted">${String(c.created_at).slice(0, 10)}</td></tr>`).join('')}
      </tbody></table>` : '<p class="muted small">No clients yet.</p>';
    } catch (e) { flash(e.message, 'error'); }
  }

  async function addClient() {
    const name = $('#clName').value.trim();
    if (!name) return flash('Client name is required.', 'error');
    try {
      await api('/api/clients', { method: 'POST', body: {
        name, gstin: $('#clGstin').value.trim(), state: $('#clState').value.trim(), headcount: Number($('#clHead').value || 0),
      } });
      $('#clName').value = ''; $('#clGstin').value = ''; $('#clState').value = ''; $('#clHead').value = '';
      flash('Client added.');
      loadClients();
    } catch (e) { flash(e.message, 'error'); }
  }

  /* ---------------- billing ---------------- */

  async function loadBilling() {
    try {
      const [{ plans }, { payments }] = await Promise.all([api('/api/plans'), api('/api/payments')]);
      state.plans = plans;
      const u = state.user;
      $('#billingSub').textContent = `You are on the ${u.planName} plan${u.planExpiresAt ? ` until ${String(u.planExpiresAt).slice(0, 10)}` : ''}.`;
      $('#billingPlans').innerHTML = plans.filter((p) => p.id !== 'free').map((p) => `
        <div class="plan ${p.id === 'pro' ? 'featured' : ''}">
          <h3>${esc(p.name)}</h3>
          <div class="price">${inr(p.priceMonthly)}<small>/mo</small></div>
          <div class="blurb">${esc(p.blurb)}</div>
          <ul>
            <li>${p.clients >= 100000 ? 'Unlimited clients' : p.clients + ' clients'}</li>
            <li>${p.employeesPerAudit >= 100000 ? 'Unlimited employees' : p.employeesPerAudit.toLocaleString('en-IN') + ' employees per audit'}</li>
            <li>${p.users} seat${p.users > 1 ? 's' : ''}</li>
            ${p.whiteLabel ? '<li>White-label reports</li>' : ''}
          </ul>
          <button class="btn btn-primary btn-sm" data-buy="${p.id}" data-months="12">Pay ${inr(p.priceAnnual)} / year</button>
          <button class="btn btn-ghost btn-sm" style="margin-top:8px" data-buy="${p.id}" data-months="1">Pay ${inr(p.priceMonthly)} / month</button>
        </div>`).join('');
      $('#paymentsList').innerHTML = payments.length ? `<table class="data"><thead><tr>
        <th>Reference</th><th>Plan</th><th class="right">Amount</th><th>Status</th><th>Created</th></tr></thead><tbody>
        ${payments.map((p) => `<tr><td class="mono">${esc(p.reference)}</td><td>${esc(p.plan)} · ${p.months}m</td>
          <td class="num">${inr(p.amount)}</td><td><span class="pill ${p.status === 'confirmed' ? 'pill-green' : p.status === 'claimed' ? 'pill-amber' : 'pill-grey'}">${esc(p.status)}</span></td>
          <td class="small muted">${String(p.created_at).slice(0, 10)}</td></tr>`).join('')}
      </tbody></table>` : '<p class="muted small">No payments yet.</p>';
    } catch (e) { flash(e.message, 'error'); }
  }

  async function startPayment(planId, months) {
    try {
      const d = await api('/api/payments', { method: 'POST', body: { plan: planId, months: Number(months) } });
      openModal(`
        <button class="modal-close" data-close-modal>&times;</button>
        <h3>Pay ${inr(d.amount)} by UPI</h3>
        <p class="hint">Scan the QR, or pay to <b>${esc(d.vpa)}</b> with reference <b class="mono">${esc(d.reference)}</b>.</p>
        <div class="qr-box"><img src="${d.qr}" alt="UPI QR code"></div>
        <div class="field"><label for="utrInput">UPI reference / UTR number</label><input type="text" id="utrInput" placeholder="12-digit UTR from your payment app"></div>
        <button class="btn btn-primary" id="claimBtn" data-payment="${d.id}">I've paid — submit UTR</button>
        <p class="small muted" style="margin-top:12px">We confirm the payment and activate your licence within one business day.</p>`);
    } catch (e) { flash(e.message, 'error'); }
  }

  async function claimPayment(id) {
    const utr = $('#utrInput').value.trim();
    if (utr.length < 6) return flash('Enter the UTR from your payment app.', 'error');
    try {
      const d = await api(`/api/payments/${id}/claim`, { method: 'POST', body: { utr } });
      closeModal();
      flash(d.message || 'Payment submitted for confirmation.');
      loadBilling();
    } catch (e) { flash(e.message, 'error'); }
  }

  /* ---------------- licence ---------------- */

  async function activateLicence() {
    const key = $('#licKey').value.trim();
    if (!key) return flash('Enter a licence key.', 'error');
    try {
      const d = await api('/api/licence/activate', { method: 'POST', body: { key } });
      await refreshMe();
      $('#licKey').value = '';
      flash(`Licence activated: ${d.plan} until ${String(d.expires).slice(0, 10)}.`);
      $('#whoami').textContent = `${state.user.firmName || state.user.name || state.user.email} · ${state.user.planName}`;
    } catch (e) { flash(e.message, 'error'); }
  }

  /* ---------------- admin ---------------- */

  async function loadAdmin() {
    try {
      const [ov, pays, users, leads] = await Promise.all([
        api('/api/admin/overview'), api('/api/admin/payments'), api('/api/admin/users'), api('/api/admin/leads'),
      ]);
      $('#adminKpis').innerHTML = `
        <div class="kpi"><div class="k">Users</div><div class="v">${ov.users}</div></div>
        <div class="kpi"><div class="k">Paid accounts</div><div class="v">${ov.paid}</div></div>
        <div class="kpi"><div class="k">Collected revenue</div><div class="v">${inr(ov.revenue)}</div></div>
        <div class="kpi"><div class="k">Pending payments</div><div class="v">${ov.pending}</div></div>`;
      $('#adminPayments').innerHTML = pays.payments.length ? `<table class="data"><thead><tr>
        <th>User</th><th>Reference</th><th>Plan</th><th class="right">Amount</th><th>Status</th><th></th></tr></thead><tbody>
        ${pays.payments.map((p) => `<tr><td>${esc(p.email)}</td><td class="mono">${esc(p.reference)}</td>
          <td>${esc(p.plan)} · ${p.months}m</td><td class="num">${inr(p.amount)}</td>
          <td><span class="pill ${p.status === 'confirmed' ? 'pill-green' : 'pill-amber'}">${esc(p.status)}</span></td>
          <td>${p.status === 'confirmed' ? '' : `<button class="btn btn-accent btn-sm" data-confirm-payment="${p.id}">Confirm &amp; issue key</button>`}</td></tr>`).join('')}
      </tbody></table>` : '<p class="muted small">No payments yet.</p>';
      $('#adminUsers').innerHTML = `<table class="data"><thead><tr><th>Email</th><th>Firm</th><th>Plan</th><th class="right">Audits</th><th>Joined</th></tr></thead><tbody>
        ${users.users.map((u) => `<tr><td>${esc(u.email)}</td><td>${esc(u.firm_name) || '—'}</td><td>${esc(u.plan)}</td>
        <td class="num">${u.audits}</td><td class="small muted">${String(u.created_at).slice(0, 10)}</td></tr>`).join('')}</tbody></table>`;
      $('#adminLeads').innerHTML = leads.leads.length ? `<table class="data"><thead><tr><th>Email</th><th>Firm</th><th>Headcount</th><th>Message</th><th>When</th></tr></thead><tbody>
        ${leads.leads.map((l) => `<tr><td>${esc(l.email)}</td><td>${esc(l.firm_name)}</td><td>${esc(l.headcount)}</td>
        <td class="small">${esc(l.message)}</td><td class="small muted">${String(l.created_at).slice(0, 16)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No leads yet.</p>';
    } catch (e) { flash(e.message, 'error'); }
  }

  async function confirmPayment(id) {
    try {
      const d = await api(`/api/admin/payments/${id}/confirm`, { method: 'POST', body: {} });
      flash(`Payment confirmed. Licence key: ${d.licenceKey}`);
      loadAdmin();
    } catch (e) { flash(e.message, 'error'); }
  }

  async function issueLicence() {
    try {
      const d = await api('/api/admin/licences', { method: 'POST', body: {
        plan: $('#admPlan').value, months: Number($('#admMonths').value || 12),
      } });
      $('#issuedKey').textContent = d.key;
      flash('Licence key generated.');
    } catch (e) { flash(e.message, 'error'); }
  }

  /* ---------------- modal ---------------- */

  function openModal(html) {
    $('#modalBox').innerHTML = html;
    $('#modalBack').classList.remove('hidden');
  }
  function closeModal() {
    $('#modalBack').classList.add('hidden');
    $('#modalBox').innerHTML = '';
  }

  /* ---------------- events ---------------- */

  function wire() {
    $$('#authTabs button').forEach((b) => b.addEventListener('click', () => showAuth(b.dataset.tab)));

    $('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#authError').classList.add('hidden');
      try {
        await api('/api/auth/login', { method: 'POST', body: {
          email: $('#loginEmail').value.trim(), password: $('#loginPassword').value,
        } });
        await refreshMe();
        showApp();
      } catch (err) {
        $('#authError').textContent = err.message;
        $('#authError').classList.remove('hidden');
      }
    });

    $('#signupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#authError').classList.add('hidden');
      try {
        await api('/api/auth/register', { method: 'POST', body: {
          email: $('#suEmail').value.trim(), password: $('#suPassword').value,
          name: $('#suName').value.trim(), firmName: $('#suFirm').value.trim(), phone: $('#suPhone').value.trim(),
        } });
        await refreshMe();
        showApp();
      } catch (err) {
        $('#authError').textContent = err.message;
        $('#authError').classList.remove('hidden');
      }
    });

    $('#logoutLink').addEventListener('click', async (e) => {
      e.preventDefault();
      await api('/api/auth/logout', { method: 'POST', body: {} });
      state.user = null;
      showAuth('login');
    });

    $('#newAuditTop').addEventListener('click', (e) => { e.preventDefault(); go('new'); });
    $('#saveAuditBtn').addEventListener('click', saveAudit);
    $('#addClientBtn').addEventListener('click', addClient);
    $('#activateBtn').addEventListener('click', activateLicence);
    $('#issueLicenceBtn').addEventListener('click', issueLicence);

    document.addEventListener('click', (e) => {
      const t = e.target.closest('[data-view],[data-goto],[data-open-audit],[data-buy],[data-claim],[data-payment],[data-confirm-payment],[data-close-modal],[data-atab]');
      if (!t) return;
      if (t.dataset.view) { e.preventDefault(); go(t.dataset.view); }
      else if (t.dataset.goto) { e.preventDefault(); go(t.dataset.goto); }
      else if (t.dataset.openAudit) { e.preventDefault(); openAudit(t.dataset.openAudit); }
      else if (t.dataset.buy) { e.preventDefault(); startPayment(t.dataset.buy, t.dataset.months); }
      else if (t.dataset.payment) { e.preventDefault(); claimPayment(t.dataset.payment); }
      else if (t.dataset.confirmPayment) { e.preventDefault(); confirmPayment(t.dataset.confirmPayment); }
      else if (t.hasAttribute('data-close-modal')) { e.preventDefault(); closeModal(); }
      else if (t.dataset.atab) {
        state.auditTab = t.dataset.atab;
        $$('#auditTabs button').forEach((b) => b.classList.toggle('active', b === t));
        renderAuditTab();
      }
    });

    $('#modalBack').addEventListener('click', (e) => { if (e.target === $('#modalBack')) closeModal(); });
  }

  /* ---------------- boot ---------------- */

  async function boot() {
    wire();
    wireDropzone();
    const params = new URLSearchParams(location.search);
    try {
      const u = await refreshMe();
      if (u) showApp();
      else showAuth(params.get('signup') ? 'signup' : 'login');
    } catch {
      showAuth('login');
    }
  }

  boot();
})();
