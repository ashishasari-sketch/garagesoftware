/*
 * Garage Software — screens.
 * A small hash-router single page app. Every database call goes through window.api (preload.js).
 */
(function () {
  'use strict';
  const C = window.GarageCore;
  const D = window.GarageDocs;
  const api = window.api;
  const esc = D.esc;
  const view = document.getElementById('view');
  let settings = {};

  // ---------------- helpers ----------------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const go = (hash) => { location.hash = hash; };
  const money = (p) => C.formatINR(p || 0);
  const plateTag = (p, lg) => p ? `<span class="plate-tag ${lg ? 'lg' : ''}">${esc(C.formatPlate(p))}</span>` : '<span class="muted">—</span>';
  const pill = (status) => `<span class="pill s-${String(status).replace(/\s+/g, '-')}">${esc(status)}</span>`;
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const lines = (s) => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);

  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  let toastTimer;
  function toast(msg, isError) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, isError ? 5000 : 2500);
  }
  function fail(e) { console.error(e); toast(e && e.message ? e.message : String(e), true); }

  function modal(html, onReady) {
    const m = document.getElementById('modal');
    $('#modalBox').innerHTML = html;
    m.classList.remove('hidden');
    $$('[data-close]', m).forEach(b => b.addEventListener('click', closeModal));
    const first = $('input, textarea, select', m);
    if (first) first.focus();
    if (onReady) onReady($('#modalBox'));
  }
  function closeModal() { document.getElementById('modal').classList.add('hidden'); $('#modalBox').innerHTML = ''; }
  document.getElementById('modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });

  function confirmBox(title, body, okLabel) {
    return new Promise(resolve => {
      modal(`<h2>${esc(title)}</h2><div>${body}</div><div class="btns" style="margin-top:18px;justify-content:flex-end">
        <button data-no>Cancel</button><button class="primary" data-yes>${esc(okLabel || 'OK')}</button></div>`, box => {
        $('[data-no]', box).onclick = () => { closeModal(); resolve(false); };
        $('[data-yes]', box).onclick = () => { closeModal(); resolve(true); };
        $('[data-yes]', box).focus();
      });
    });
  }

  function formData(form) {
    const o = {};
    $$('input[name], select[name], textarea[name]', form).forEach(el => {
      o[el.name] = el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value;
    });
    return o;
  }

  async function refreshSettings() {
    settings = await api.db('getSettings');
    document.getElementById('brand').textContent = settings.garage_name || 'Garage';
    document.title = (settings.garage_name || 'Garage') + ' — Garage Software';
    const bs = document.getElementById('backupStatus');
    if (settings.last_backup_at) {
      const hrs = (Date.now() - new Date(settings.last_backup_at).getTime()) / 36e5;
      bs.innerHTML = 'Last backup: ' + esc(D.dateTimeIN(settings.last_backup_at)) +
        (settings.backup_folder ? '' : '<br><span style="color:#ffcf9e">Online backup folder not set</span>') +
        (hrs > 36 ? '<br><span style="color:#ffcf9e">Backup is old</span>' : '');
    } else bs.textContent = 'No backup yet';
  }

  // ---------------- router ----------------
  const routes = {
    home: pageHome,
    vehicle: pageVehicle,
    customer: pageCustomer,
    job: pageJob,
    jobs: pageJobs,
    bill: pageBill,
    bills: pageBills,
    due: pageDue,
    customers: pageCustomers,
    settings: pageSettings
  };

  async function router() {
    const raw = location.hash.replace(/^#\/?/, '') || 'home';
    const [path, qs] = raw.split('?');
    const parts = path.split('/');
    const query = Object.fromEntries(new URLSearchParams(qs || ''));
    const name = parts[0];
    let nav = name;
    if (name === 'job' && parts[1] === 'new') nav = 'jobnew';
    $$('.sidebar nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === nav ||
      (nav === 'job' && a.dataset.nav === 'jobs') || (nav === 'bill' && a.dataset.nav === 'bills') ||
      ((nav === 'vehicle' || nav === 'customer') && a.dataset.nav === 'customers')));
    closeModal();
    view.scrollTop = 0;
    try {
      await (routes[name] || pageHome)(parts.slice(1), query);
    } catch (e) { fail(e); }
  }

  window.addEventListener('hashchange', router);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F2') { e.preventDefault(); go('#/job/new'); }
    if (e.key === 'F3') { e.preventDefault(); if (location.hash.startsWith('#/home') || !location.hash) { const s = $('#search'); if (s) s.focus(); } else go('#/home'); }
    if (e.key === 'Escape' && !document.getElementById('modal').classList.contains('hidden')) closeModal();
  });

  // ================= HOME =================
  async function pageHome() {
    const dash = await api.db('dashboard');
    const active = await api.db('listJobCards', { status: 'active', limit: 50 });
    const collected = dash.collected.map(c => `${esc(c.mode)} ${money(c.t)}`).join(' · ');
    view.innerHTML = `
      <div class="searchbox">
        <input id="search" autocomplete="off" placeholder="Type number plate or mobile number…" />
        <span class="hint">Plate (MP09AB1234), mobile (98260 12345), last 4 digits, or name. Press Enter to open.</span>
      </div>
      <div class="results" id="results"></div>
      <div class="stats">
        <div class="stat"><div class="v">${dash.openJobs}</div><div class="k">Cars in the garage</div></div>
        <div class="stat"><div class="v">${money(dash.billedPaise)}</div><div class="k">Billed today (${dash.billedCount} ${dash.billedCount === 1 ? 'bill' : 'bills'})</div></div>
        <div class="stat"><div class="v">${money(dash.collectedPaise)}</div><div class="k">Collected today${collected ? '<br>' + collected : ''}</div></div>
        <div class="stat ${dash.outstandingPaise > 0 ? 'alert' : ''}"><div class="v">${money(dash.outstandingPaise)}</div><div class="k"><a href="#/due">Payments due</a></div></div>
      </div>
      <div class="page-head"><h2 style="margin:0">Cars in the garage</h2><a class="btn accent" href="#/job/new" style="background:var(--orange);color:#fff;border-color:var(--orange)">＋ New job card (F2)</a></div>
      ${active.length ? jobsTable(active) : '<div class="empty">No open job cards. Start one with <b>New job card</b> or press F2.</div>'}
    `;
    bindJobRows();
    const input = $('#search');
    input.focus();
    let last = [];
    const run = debounce(async () => {
      const q = input.value.trim();
      const box = $('#results');
      if (!q) { box.innerHTML = ''; last = []; return; }
      last = await api.db('search', q);
      const kind = C.classifySearch(q);
      let action = '';
      if (kind.kind === 'plate' && !last.some(r => r.plate === kind.value)) {
        action = `<div class="banner new">New car <b>${esc(C.formatPlate(kind.value))}</b>${C.isValidPlate(kind.value) ? '' : ' <span class="warn">(unusual plate format — check it)</span>'}
          &nbsp; <button class="primary" id="newForPlate">Open job card for this car</button></div>`;
      } else if (kind.kind === 'mobile' && !last.length) {
        action = `<div class="banner new">No customer with ${esc(kind.value)} yet. &nbsp; <button class="primary" id="newForMobile">Open job card for this mobile</button></div>`;
      }
      box.innerHTML = action + (last.length ? `
        <table class="t"><thead><tr><th>Number plate</th><th>Customer</th><th>Mobile</th><th>Car</th><th>Last visit</th></tr></thead><tbody>
        ${last.map((r, i) => `<tr class="click" data-i="${i}"><td>${plateTag(r.plate)}</td><td>${esc(r.name || '—')}</td><td>${esc(r.mobile)}</td>
          <td>${esc([r.make, r.model].filter(Boolean).join(' ') || '')}</td><td>${r.last_visit ? D.dateIN(r.last_visit) : '<span class="muted">—</span>'}</td></tr>`).join('')}
        </tbody></table>` : (action ? '' : '<div class="empty">Nothing found.</div>'));
      $$('tr[data-i]', box).forEach(tr => tr.onclick = () => openResult(last[+tr.dataset.i]));
      const np = $('#newForPlate'); if (np) np.onclick = () => go('#/job/new?plate=' + kind.value);
      const nm = $('#newForMobile'); if (nm) nm.onclick = () => go('#/job/new?mobile=' + kind.value);
    }, 180);
    input.addEventListener('input', run);
    input.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      const q = input.value.trim();
      if (!q) return;
      const rows = await api.db('search', q);
      const kind = C.classifySearch(q);
      if (rows.length === 1) openResult(rows[0]);
      else if (!rows.length && kind.kind === 'plate') go('#/job/new?plate=' + kind.value);
      else if (!rows.length && kind.kind === 'mobile') go('#/job/new?mobile=' + kind.value);
    });
  }

  function openResult(r) {
    if (r.vehicle_id) go('#/vehicle/' + r.vehicle_id);
    else go('#/customer/' + r.customer_id);
  }

  function jobsTable(rows) {
    return `<table class="t"><thead><tr><th>Job</th><th>Opened</th><th>Number plate</th><th>Customer</th><th>Work</th><th>Mechanic</th><th>Status</th><th>Bill</th></tr></thead><tbody>
      ${rows.map(j => `<tr class="click" data-job="${j.id}">
        <td>#${j.job_no}</td><td>${D.dateIN(j.created_at)}</td><td>${plateTag(j.plate)}</td>
        <td>${esc(j.customer_name || '')}<div class="muted small">${esc(j.customer_mobile)}</div></td>
        <td>${esc(lines(j.complaints).slice(0, 2).join(', '))}${lines(j.complaints).length > 2 ? '…' : ''}</td>
        <td>${esc(j.mechanic || '')}</td><td>${pill(j.status)}</td>
        <td>${j.invoice_id ? '<span class="pill paid">Billed</span>' : ''}</td></tr>`).join('')}
      </tbody></table>`;
  }
  function bindJobRows() { $$('tr[data-job]').forEach(tr => tr.onclick = () => go('#/job/' + tr.dataset.job)); }

  // ================= VEHICLE =================
  async function pageVehicle([id]) {
    const d = await api.db('getVehicleDetail', +id);
    if (!d) { view.innerHTML = '<div class="empty">Car not found.</div>'; return; }
    const v = d.vehicle, c = d.customer;
    const openJob = d.jobCards.find(j => !['Delivered', 'Cancelled'].includes(j.status));
    view.innerHTML = `
      <div class="page-head">
        <div style="display:flex;align-items:center;gap:14px">${plateTag(v.plate, true)}
          <div><div style="font-size:16px;font-weight:600">${esc([v.make, v.model].filter(Boolean).join(' ') || 'Car details not added')}</div>
          <div class="muted small">${esc([v.fuel, v.year].filter(Boolean).join(' · '))}</div></div></div>
        <div class="btns">
          ${openJob ? `<a class="btn primary" href="#/job/${openJob.id}">Open job #${openJob.job_no}</a>` : `<a class="btn primary" href="#/job/new?plate=${esc(v.plate)}">＋ New job card</a>`}
          <a class="btn" href="#/bill/new?vehicle=${v.id}">New bill (no job card)</a>
          <button id="editCar">Edit car</button>
          <button id="transfer">Car sold / new owner</button>
        </div>
      </div>
      <div class="grid2">
        <div class="card">
          <div class="page-head" style="margin-bottom:8px"><b>Owner</b><a href="#/customer/${c.id}">Open customer</a></div>
          <div style="font-size:16px;font-weight:600">${esc(c.name || 'Name not added')}</div>
          <div>${esc(c.mobile)}${c.alt_mobile ? ' · ' + esc(c.alt_mobile) : ''}</div>
          ${c.address ? `<div class="muted small">${D.nl2br(c.address)}</div>` : ''}
          ${d.otherVehicles.length ? `<div style="margin-top:8px" class="small">Other cars: ${d.otherVehicles.map(o => `<a href="#/vehicle/${o.id}">${esc(C.formatPlate(o.plate))}</a>`).join(', ')}</div>` : ''}
        </div>
        <div class="card">
          <b>Summary</b>
          <div style="margin-top:6px">Visits: <b>${d.jobCards.length}</b> &nbsp; Bills: <b>${d.invoices.filter(i => i.status === 'Active').length}</b></div>
          <div>Last visit: <b>${d.jobCards[0] ? D.dateIN(d.jobCards[0].created_at) : '—'}</b>${d.jobCards[0] && d.jobCards[0].odometer ? ' at ' + Number(d.jobCards[0].odometer).toLocaleString('en-IN') + ' km' : ''}</div>
          <div>Customer balance due: <b class="${d.customerBalancePaise > 0 ? 'err' : ''}">${money(d.customerBalancePaise)}</b></div>
        </div>
      </div>
      <h2>Service history</h2>
      ${d.jobCards.length ? `<table class="t"><thead><tr><th>Job</th><th>Date</th><th class="r">Km</th><th>Work</th><th>Status</th><th>Bill</th></tr></thead><tbody>
        ${d.jobCards.map(j => {
          const inv = d.invoices.find(i => i.job_card_id === j.id && i.status === 'Active');
          return `<tr class="click" data-job="${j.id}"><td>#${j.job_no}</td><td>${D.dateIN(j.created_at)}</td>
            <td class="r">${j.odometer ? Number(j.odometer).toLocaleString('en-IN') : ''}</td><td>${esc(lines(j.complaints).join(', '))}</td>
            <td>${pill(j.status)}</td><td>${inv ? `<a href="#/bill/${inv.id}" onclick="event.stopPropagation()">${esc(inv.invoice_no)}</a> · ${money(inv.total_paise)}` : ''}</td></tr>`;
        }).join('')}</tbody></table>` : '<div class="empty">No visits yet.</div>'}
      <h2>Bills</h2>
      ${billsTable(d.invoices)}
      ${d.ownerHistory.length ? `<h2>Previous owners</h2><div class="card small">${d.ownerHistory.map(h => `${esc(h.from_name || '—')} (${esc(h.from_mobile || '')}) until ${D.dateIN(h.changed_at)}`).join('<br>')}</div>` : ''}
    `;
    bindJobRows(); bindBillRows();
    $('#editCar').onclick = () => editVehicleModal(v);
    $('#transfer').onclick = () => modal(`
      <h2>Move ${esc(C.formatPlate(v.plate))} to a new owner</h2>
      <p class="muted small">The car's service history stays with the car. Old bills stay with the old owner.</p>
      <form id="f"><div class="row">
        <label class="f grow"><span class="req">New owner's mobile</span><input name="mobile" inputmode="numeric"></label>
        <label class="f grow">Name<input name="name"></label></div>
        <div class="btns" style="margin-top:16px;justify-content:flex-end"><button type="button" data-close>Cancel</button><button class="primary">Move car</button></div></form>`, box => {
      $('#f', box).onsubmit = async (e) => {
        e.preventDefault();
        try { await api.db('transferVehicle', v.id, formData(e.target)); closeModal(); toast('Owner changed'); router(); } catch (err) { fail(err); }
      };
    });
  }

  function editVehicleModal(v) {
    modal(`
      <h2>Edit car</h2>
      <form id="f">
        <div class="row"><label class="f grow"><span class="req">Number plate</span><input class="plate" name="plate" value="${esc(v.plate)}"></label></div>
        <div class="row" style="margin-top:10px">
          <label class="f grow">Make<input name="make" value="${esc(v.make || '')}" list="makes"></label>
          <label class="f grow">Model<input name="model" value="${esc(v.model || '')}"></label></div>
        <div class="row" style="margin-top:10px">
          <label class="f grow">Fuel${fuelSelect(v.fuel)}</label>
          <label class="f grow">Year<input name="year" value="${esc(v.year || '')}" inputmode="numeric"></label></div>
        <label class="f" style="margin-top:10px">Notes<textarea name="notes">${esc(v.notes || '')}</textarea></label>
        ${makesDatalist()}
        <div class="btns" style="margin-top:16px;justify-content:flex-end"><button type="button" data-close>Cancel</button><button class="primary">Save</button></div>
      </form>`, box => {
      $('#f', box).onsubmit = async (e) => {
        e.preventDefault();
        try { await api.db('updateVehicle', v.id, formData(e.target)); closeModal(); toast('Saved'); router(); } catch (err) { fail(err); }
      };
    });
  }

  const FUELS = ['', 'Petrol', 'Diesel', 'CNG', 'Petrol + CNG', 'Electric', 'Hybrid'];
  function fuelSelect(val) { return `<select name="fuel">${FUELS.map(f => `<option ${f === (val || '') ? 'selected' : ''} value="${f}">${f || '—'}</option>`).join('')}</select>`; }
  const MAKES = ['Maruti Suzuki', 'Hyundai', 'Tata', 'Mahindra', 'Kia', 'Toyota', 'Honda', 'Renault', 'Nissan', 'Volkswagen', 'Skoda', 'MG', 'Ford', 'Chevrolet', 'Jeep', 'Citroen', 'BYD'];
  function makesDatalist() { return `<datalist id="makes">${MAKES.map(m => `<option value="${m}">`).join('')}</datalist>`; }

  // ================= CUSTOMER =================
  async function pageCustomer([id]) {
    const d = await api.db('getCustomerDetail', +id);
    if (!d) { view.innerHTML = '<div class="empty">Customer not found.</div>'; return; }
    const c = d.customer;
    const bills = await api.db('listInvoices', { customer_id: c.id });
    view.innerHTML = `
      <div class="page-head"><div><h1>${esc(c.name || 'Customer')}</h1><div class="muted">${esc(c.mobile)}${c.alt_mobile ? ' · ' + esc(c.alt_mobile) : ''}</div></div>
        <div class="btns"><a class="btn primary" href="#/job/new?mobile=${esc(c.mobile)}">＋ Job card for a new car</a><button id="edit">Edit customer</button></div></div>
      <div class="grid2">
        <div class="card"><b>Details</b>
          <div style="margin-top:6px">${c.address ? D.nl2br(c.address) : '<span class="muted">No address</span>'}</div>
          ${c.gstin ? `<div>GSTIN: ${esc(c.gstin)}</div>` : ''}${c.notes ? `<div class="muted small">${D.nl2br(c.notes)}</div>` : ''}
          <div class="muted small" style="margin-top:6px">Customer since ${D.dateIN(c.created_at)}</div></div>
        <div class="card"><b>Balance due</b><div style="font-size:24px;font-weight:700;margin-top:4px" class="${d.balancePaise > 0 ? 'err' : ''}">${money(d.balancePaise)}</div></div>
      </div>
      <h2>Cars</h2>
      ${d.vehicles.length ? `<table class="t"><thead><tr><th>Number plate</th><th>Car</th><th>Fuel</th></tr></thead><tbody>
        ${d.vehicles.map(v => `<tr class="click" data-v="${v.id}"><td>${plateTag(v.plate)}</td><td>${esc([v.make, v.model].filter(Boolean).join(' '))}</td><td>${esc(v.fuel || '')}</td></tr>`).join('')}
        </tbody></table>` : '<div class="empty">No cars yet.</div>'}
      <h2>Bills</h2>${billsTable(bills)}`;
    $$('tr[data-v]').forEach(tr => tr.onclick = () => go('#/vehicle/' + tr.dataset.v));
    bindBillRows();
    $('#edit').onclick = () => modal(`
      <h2>Edit customer</h2>
      <form id="f">
        <div class="row"><label class="f grow"><span class="req">Mobile</span><input name="mobile" value="${esc(c.mobile)}"></label>
          <label class="f grow">Second mobile<input name="alt_mobile" value="${esc(c.alt_mobile || '')}"></label></div>
        <label class="f" style="margin-top:10px">Name<input name="name" value="${esc(c.name || '')}"></label>
        <label class="f" style="margin-top:10px">Address<textarea name="address">${esc(c.address || '')}</textarea></label>
        <label class="f" style="margin-top:10px">GSTIN (business customers)<input name="gstin" value="${esc(c.gstin || '')}" style="text-transform:uppercase"></label>
        <label class="f" style="margin-top:10px">Notes<textarea name="notes">${esc(c.notes || '')}</textarea></label>
        <div class="btns" style="margin-top:16px;justify-content:flex-end"><button type="button" data-close>Cancel</button><button class="primary">Save</button></div>
      </form>`, box => {
      $('#f', box).onsubmit = async (e) => {
        e.preventDefault();
        const data = formData(e.target);
        if (data.gstin && !C.isValidGSTIN(data.gstin)) { toast('GSTIN looks wrong — it should be 15 characters, e.g. 23ABCDE1234F1Z5', true); return; }
        try { await api.db('updateCustomer', c.id, data); closeModal(); toast('Saved'); router(); } catch (err) { fail(err); }
      };
    });
  }

  // ================= JOB CARDS =================
  async function pageJob(parts, query) {
    if (parts[0] === 'new') return pageJobNew(query);
    const j = await api.db('getJobCard', +parts[0]);
    if (!j) { view.innerHTML = '<div class="empty">Job card not found.</div>'; return; }
    view.innerHTML = `
      <div class="page-head">
        <div style="display:flex;align-items:center;gap:14px"><h1>Job card #${j.job_no}</h1>${pill(j.status)}</div>
        <div class="btns">
          <button id="print">Print job card</button><button id="pdf">Save PDF</button>
          ${j.invoice_id ? `<a class="btn primary" href="#/bill/${j.invoice_id}">View bill</a>` : `<a class="btn primary" href="#/bill/new?job=${j.id}">Make bill</a>`}
        </div>
      </div>
      ${query.created ? `<div class="banner ok">Job card saved. Print it for the customer to sign, or carry on.</div>` : ''}
      <div class="card"><b>Status</b>
        <div class="status-row" style="margin-top:8px">${C.JOB_STATUSES.map(s => `<button data-status="${s}" class="${s === j.status ? 'on' : ''}">${s}</button>`).join('')}
          <button class="wa" id="waReady">WhatsApp “car ready”</button></div></div>
      <div class="grid2" style="margin-top:16px">
        <div class="card">
          <div class="page-head" style="margin-bottom:6px"><b>Car &amp; customer</b><a href="#/vehicle/${j.vehicle_id}">Open car history</a></div>
          ${plateTag(j.plate, true)}
          <div style="margin-top:8px">${esc([j.make, j.model, j.fuel].filter(Boolean).join(' · '))}</div>
          <div style="margin-top:6px"><b>${esc(j.customer_name || '—')}</b> · ${esc(j.customer_mobile)}</div>
        </div>
        <div class="card">
          <div class="page-head" style="margin-bottom:6px"><b>Details</b><button id="edit">Edit</button></div>
          <div>Opened: ${D.dateTimeIN(j.created_at)}</div>
          <div>Odometer: ${j.odometer ? Number(j.odometer).toLocaleString('en-IN') + ' km' : '—'} · Fuel: ${esc(j.fuel_level || '—')}</div>
          <div>Mechanic: ${esc(j.mechanic || '—')}</div>
          <div>Promised: ${j.promised_at ? D.dateTimeIN(j.promised_at) : '—'}</div>
          ${j.delivered_at ? `<div>Delivered: ${D.dateTimeIN(j.delivered_at)}</div>` : ''}
        </div>
      </div>
      <div class="card"><b>Complaints / work</b><ol style="margin:8px 0 0 18px;padding:0">${lines(j.complaints).map(l => `<li>${esc(l)}</li>`).join('') || '<li class="muted">None written</li>'}</ol>
        ${j.items_in_car ? `<div style="margin-top:10px"><b>Items in car:</b> ${esc(j.items_in_car)}</div>` : ''}
        ${j.notes ? `<div style="margin-top:6px"><b>Notes:</b> ${D.nl2br(j.notes)}</div>` : ''}</div>`;
    $$('[data-status]').forEach(b => b.onclick = async () => {
      try {
        await api.db('setJobStatus', j.id, b.dataset.status);
        toast('Status: ' + b.dataset.status);
        router();
        if (b.dataset.status === 'Ready' && await confirmBox('Tell the customer?', 'Send a WhatsApp message that the car is ready?', 'Open WhatsApp')) await api.whatsapp('ready', j.id);
      } catch (e) { fail(e); }
    });
    $('#waReady').onclick = () => api.whatsapp('ready', j.id).catch(fail);
    $('#print').onclick = () => api.print('jobcard', j.id).catch(fail);
    $('#pdf').onclick = () => api.pdf('jobcard', j.id).then(f => toast('Saved: ' + f)).catch(fail);
    $('#edit').onclick = () => modal(`<h2>Edit job card #${j.job_no}</h2><form id="f">${jobFields(j)}
      <div class="btns" style="margin-top:16px;justify-content:flex-end"><button type="button" data-close>Cancel</button><button class="primary">Save</button></div></form>`, box => {
      bindComplaintChips(box);
      $('#f', box).onsubmit = async (e) => {
        e.preventDefault();
        try { await api.db('updateJobCard', j.id, formData(e.target)); closeModal(); toast('Saved'); router(); } catch (err) { fail(err); }
      };
    });
  }

  function jobFields(j) {
    j = j || {};
    const chosen = lines(j.complaints);
    const list = lines(settings.complaint_list);
    const mechanics = lines(settings.mechanics);
    return `
      <div class="row">
        <label class="f">Odometer (km)<input name="odometer" inputmode="numeric" value="${esc(j.odometer || '')}" style="width:140px"></label>
        <label class="f">Fuel level<select name="fuel_level">${['', 'Reserve', '1/4', '1/2', '3/4', 'Full'].map(f => `<option ${f === (j.fuel_level || '') ? 'selected' : ''} value="${f}">${f || '—'}</option>`).join('')}</select></label>
        <label class="f grow">Mechanic<input name="mechanic" list="mechs" value="${esc(j.mechanic || '')}"></label>
        <label class="f">Promised by<input type="datetime-local" name="promised_at" value="${esc(j.promised_at || '')}"></label>
      </div>
      <datalist id="mechs">${mechanics.map(m => `<option value="${esc(m)}">`).join('')}</datalist>
      <label class="f" style="margin-top:12px">Complaints / work requested <span class="hint">— tap common ones, or type one per line</span></label>
      <div class="chips">${list.map(c => `<button type="button" class="chip ${chosen.includes(c) ? 'on' : ''}" data-chip="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <textarea name="complaints" id="complaints" rows="4">${esc(j.complaints || '')}</textarea>
      <div class="row" style="margin-top:12px">
        <label class="f grow">Items left in car<input name="items_in_car" value="${esc(j.items_in_car || '')}" placeholder="Stepney, jack, music system, documents…"></label>
      </div>
      <label class="f" style="margin-top:12px">Notes<textarea name="notes" rows="2">${esc(j.notes || '')}</textarea></label>`;
  }

  function bindComplaintChips(root) {
    const ta = $('#complaints', root);
    $$('[data-chip]', root).forEach(ch => ch.onclick = () => {
      const val = ch.dataset.chip;
      let ls = lines(ta.value);
      if (ls.includes(val)) ls = ls.filter(l => l !== val); else ls.push(val);
      ta.value = ls.join('\n');
      ch.classList.toggle('on', ls.includes(val));
    });
  }

  async function pageJobNew(query) {
    view.innerHTML = `
      <h1>New job card</h1>
      <form id="f" class="card" autocomplete="off">
        <div class="row">
          <label class="f" style="min-width:260px"><span class="req">Number plate</span><input class="plate" name="plate" id="plate" value="${esc(query.plate || '')}" placeholder="MP09AB1234"></label>
          <label class="f" style="min-width:200px"><span id="mobileLabel">Mobile number</span><input name="mobile" id="mobile" inputmode="numeric" value="${esc(query.mobile || '')}" placeholder="98260 12345"></label>
          <label class="f grow">Customer name <span class="hint">(optional)</span><input name="name" id="name"></label>
        </div>
        <div id="carInfo"></div>
        <div id="newCar" class="row hidden" style="margin-top:4px">
          <label class="f grow">Make<input name="make" list="makes"></label>
          <label class="f grow">Model<input name="model" placeholder="Swift, Creta, Nexon…"></label>
          <label class="f">Fuel${fuelSelect('')}</label>
          <label class="f" style="min-width:90px">Year<input name="year" inputmode="numeric" style="width:90px"></label>
        </div>
        ${makesDatalist()}
        <hr style="border:none;border-top:1px solid var(--line);margin:16px 0">
        ${jobFields({})}
        <div class="btns" style="margin-top:18px">
          <button class="primary" name="save" value="open">Save job card</button>
          <button class="accent" name="save" value="print">Save &amp; print</button>
          <a class="btn" href="#/home">Cancel</a>
        </div>
      </form>`;
    const form = $('#f');
    bindComplaintChips(form);
    const plate = $('#plate'), mobile = $('#mobile');
    let known = null;
    const check = async () => {
      const p = C.normalizePlate(plate.value);
      const info = $('#carInfo');
      known = p.length >= 4 ? await api.db('findVehicleByPlate', p) : null;
      if (known) {
        info.innerHTML = `<div class="banner ok">Known car: <b>${esc(C.formatPlate(known.plate))}</b> · ${esc([known.make, known.model].filter(Boolean).join(' ') || 'details not added')}
          · Owner <b>${esc(known.customer_name || '—')}</b> (${esc(known.customer_mobile)}) · <a href="#/vehicle/${known.id}">see history</a>
          <div class="small muted">Leave mobile as it is. Change it only if the car has a new owner.</div></div>`;
        if (!mobile.value) mobile.value = known.customer_mobile;
        $('#newCar').classList.add('hidden');
        $('#mobileLabel').className = '';
      } else if (p.length >= 4) {
        info.innerHTML = `<div class="banner new">New car <b>${esc(C.formatPlate(p))}</b>${C.isValidPlate(p) ? '' : ' — <span class="warn">unusual plate format, please check</span>'}. Mobile number is needed.</div>`;
        $('#newCar').classList.remove('hidden');
        $('#mobileLabel').className = 'req';
      } else { info.innerHTML = ''; $('#newCar').classList.add('hidden'); }
    };
    const checkMobile = async () => {
      const m = C.normalizeMobile(mobile.value);
      if (!m) return;
      const c = await api.db('findCustomerByMobile', m);
      if (c && c.name && !$('#name').value) $('#name').placeholder = c.name + ' (existing customer)';
    };
    plate.addEventListener('input', debounce(check, 200));
    mobile.addEventListener('change', checkMobile);
    if (plate.value) check(); else plate.focus();
    if (mobile.value) checkMobile();
    if (plate.value) $('#mobile').focus();

    let submitter = 'open';
    $$('button[name=save]', form).forEach(b => b.addEventListener('click', () => { submitter = b.value; }));
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = formData(form);
      if (known && C.normalizeMobile(data.mobile) === known.customer_mobile) delete data.mobile; // same owner
      if (data.mobile && !C.isValidMobile(data.mobile)) { toast('Mobile number should be 10 digits', true); mobile.focus(); return; }
      try {
        const j = await api.db('createJobCard', data);
        if (submitter === 'print') api.print('jobcard', j.id).catch(fail);
        go('#/job/' + j.id + '?created=1');
      } catch (err) { fail(err); }
    };
  }

  async function pageJobs(_p, query) {
    const status = query.status || 'active';
    const rows = await api.db('listJobCards', { status: status === 'all' ? '' : status, q: query.q || '' });
    const tabs = [['active', 'In the garage'], ['Ready', 'Ready'], ['Delivered', 'Delivered'], ['all', 'All']];
    view.innerHTML = `
      <div class="page-head"><h1>Job cards</h1><a class="btn primary" href="#/job/new">＋ New job card</a></div>
      <div class="row" style="margin-bottom:12px">
        <div class="status-row">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${k === status ? 'on' : ''}">${l}</button>`).join('')}</div>
        <input id="q" placeholder="Search plate / mobile / name" value="${esc(query.q || '')}" style="margin-left:auto;width:280px">
      </div>
      ${rows.length ? jobsTable(rows) : '<div class="empty">No job cards here.</div>'}`;
    bindJobRows();
    $$('[data-tab]').forEach(b => b.onclick = () => go('#/jobs?status=' + b.dataset.tab + ($('#q').value ? '&q=' + encodeURIComponent($('#q').value) : '')));
    $('#q').addEventListener('keydown', e => { if (e.key === 'Enter') go('#/jobs?status=' + status + '&q=' + encodeURIComponent(e.target.value)); });
  }

  // ================= BILLS =================
  function billsTable(rows, withTotals) {
    if (!rows.length) return '<div class="empty">No bills.</div>';
    const active = rows.filter(r => r.status === 'Active');
    const sum = (k) => active.reduce((a, r) => a + (r[k] || 0), 0);
    return `<table class="t"><thead><tr><th>Bill no.</th><th>Date</th><th>Number plate</th><th>Customer</th><th class="r">Total</th><th class="r">Paid</th><th class="r">Due</th><th></th></tr></thead><tbody>
      ${rows.map(r => {
        const due = r.status === 'Active' ? r.total_paise - r.paid_paise : 0;
        return `<tr class="click" data-bill="${r.id}" style="${r.status === 'Cancelled' ? 'opacity:.55' : ''}">
          <td>${esc(r.invoice_no)}</td><td>${D.dateIN(r.invoice_date)}</td><td>${plateTag(r.plate)}</td>
          <td>${esc(r.customer_name || '')}<div class="muted small">${esc(r.customer_mobile)}</div></td>
          <td class="r">${money(r.total_paise)}</td><td class="r">${money(r.paid_paise)}</td><td class="r ${due > 0 ? 'err' : ''}">${due > 0 ? money(due) : '—'}</td>
          <td>${r.status === 'Cancelled' ? pill('Cancelled') : due > 0 ? '<span class="pill due">Due</span>' : '<span class="pill paid">Paid</span>'}</td></tr>`;
      }).join('')}</tbody>
      ${withTotals ? `<tfoot><tr><td colspan="4">${active.length} bills (cancelled not counted)</td><td class="r">${money(sum('total_paise'))}</td><td class="r">${money(sum('paid_paise'))}</td><td class="r">${money(sum('total_paise') - sum('paid_paise'))}</td><td></td></tr></tfoot>` : ''}
      </table>`;
  }
  function bindBillRows() { $$('tr[data-bill]').forEach(tr => tr.onclick = () => go('#/bill/' + tr.dataset.bill)); }

  async function pageBills(_p, query) {
    const t = today();
    const from = query.from || t.slice(0, 8) + '01';
    const to = query.to || t;
    const rows = await api.db('listInvoices', { from, to, q: query.q || '' });
    view.innerHTML = `
      <div class="page-head"><h1>Bills</h1></div>
      <form id="f" class="row" style="margin-bottom:14px">
        <label class="f">From<input type="date" name="from" value="${from}"></label>
        <label class="f">To<input type="date" name="to" value="${to}"></label>
        <label class="f grow">Search<input name="q" value="${esc(query.q || '')}" placeholder="Bill no., plate, mobile, name"></label>
        <button class="primary">Show</button>
        <button type="button" id="todayBtn">Today</button>
      </form>
      ${billsTable(rows, true)}`;
    bindBillRows();
    $('#f').onsubmit = (e) => { e.preventDefault(); const d = formData(e.target); go('#/bills?from=' + d.from + '&to=' + d.to + '&q=' + encodeURIComponent(d.q)); };
    $('#todayBtn').onclick = () => go('#/bills?from=' + t + '&to=' + t);
  }

  async function pageBill(parts, query) {
    if (parts[0] === 'new') return pageBillNew(query);
    const inv = await api.db('getInvoice', +parts[0]);
    if (!inv) { view.innerHTML = '<div class="empty">Bill not found.</div>'; return; }
    const active = inv.status === 'Active';
    view.innerHTML = `
      <div class="page-head">
        <div style="display:flex;align-items:center;gap:12px"><h1>Bill ${esc(inv.invoice_no)}</h1>
          ${!active ? pill('Cancelled') : inv.balance_paise > 0 ? `<span class="pill due">Due ${money(inv.balance_paise)}</span>` : '<span class="pill paid">Paid</span>'}</div>
        <div class="btns">
          <button class="primary" id="print">Print</button><button id="pdf">Save PDF</button>
          <button class="wa" id="wa">Send on WhatsApp</button>
          ${active && inv.balance_paise > 0 ? '<button class="accent" id="pay">Take payment</button>' : ''}
          ${active ? '<button class="danger" id="cancel">Cancel bill</button>' : ''}
        </div>
      </div>
      ${query.created ? '<div class="banner ok">Bill saved. Print it or send it on WhatsApp.</div>' : ''}
      <div class="grid2" style="grid-template-columns: 1fr 300px; align-items:start">
        <div class="doc-wrap">${D.renderInvoice(inv, settings)}</div>
        <div>
          <div class="card"><b>Payments</b>
            ${inv.payments.length ? `<table class="t" style="margin-top:8px"><tbody>${inv.payments.map(p => `<tr><td>${D.dateIN(p.paid_on)}<div class="muted small">${esc(p.mode)}${p.note ? ' · ' + esc(p.note) : ''}</div></td>
              <td class="r">${money(p.amount_paise)}<br><button class="link small" data-delpay="${p.id}">remove</button></td></tr>`).join('')}</tbody></table>` : '<div class="muted small" style="margin-top:6px">No payment yet.</div>'}
            <div style="margin-top:10px">Total ${money(inv.total_paise)} · Paid ${money(inv.paid_paise)}</div>
            ${active ? `<div style="font-weight:700" class="${inv.balance_paise > 0 ? 'err' : ''}">Balance ${money(inv.balance_paise)}</div>` : ''}
          </div>
          <div class="card small">
            ${inv.plate && inv.vehicle_id ? `<div><a href="#/vehicle/${inv.vehicle_id}">Car history ${esc(C.formatPlate(inv.plate))}</a></div>` : ''}
            ${inv.job_card_id ? `<div><a href="#/job/${inv.job_card_id}">Job card #${inv.job_no}</a></div>` : ''}
            <div><a href="#/customer/${inv.customer_id}">Customer</a></div>
            <div class="muted" style="margin-top:8px">WhatsApp opens with the message filled in. The PDF is saved in your Garage Bills folder — drag it into the chat to attach it.</div>
          </div>
        </div>
      </div>`;
    $('#print').onclick = () => api.print('invoice', inv.id).catch(fail);
    $('#pdf').onclick = () => api.pdf('invoice', inv.id).then(f => toast('Saved: ' + f)).catch(fail);
    $('#wa').onclick = () => api.whatsapp('invoice', inv.id).catch(fail);
    $$('[data-delpay]').forEach(b => b.onclick = async () => {
      if (!await confirmBox('Remove payment?', 'Use this only if the payment was entered by mistake.', 'Remove')) return;
      try { await api.db('deletePayment', +b.dataset.delpay); toast('Payment removed'); router(); } catch (e) { fail(e); }
    });
    const pay = $('#pay');
    if (pay) pay.onclick = () => paymentModal(inv);
    const cancel = $('#cancel');
    if (cancel) cancel.onclick = () => modal(`
      <h2>Cancel bill ${esc(inv.invoice_no)}?</h2>
      <p class="small">GST rules need bill numbers to stay in sequence, so the bill is <b>kept and marked Cancelled</b> — it is never deleted. Make a fresh bill if needed.</p>
      <form id="f"><label class="f"><span class="req">Reason</span><input name="reason" placeholder="e.g. wrong amount, customer changed"></label>
      <div class="btns" style="margin-top:16px;justify-content:flex-end"><button type="button" data-close>Keep bill</button><button class="danger">Cancel bill</button></div></form>`, box => {
      $('#f', box).onsubmit = async (e) => {
        e.preventDefault();
        try { await api.db('cancelInvoice', inv.id, formData(e.target).reason); closeModal(); toast('Bill cancelled'); router(); } catch (err) { fail(err); }
      };
    });
  }

  const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque'];
  function paymentModal(inv) {
    modal(`
      <h2>Take payment — ${esc(inv.invoice_no)}</h2>
      <p>Balance due: <b>${money(inv.balance_paise)}</b></p>
      <form id="f"><div class="row">
        <label class="f"><span class="req">Amount (₹)</span><input name="amount" class="num" value="${C.fromPaise(inv.balance_paise)}" inputmode="decimal"></label>
        <label class="f">Mode<select name="mode">${MODES.map(m => `<option>${m}</option>`).join('')}</select></label>
        <label class="f">Date<input type="date" name="paid_on" value="${today()}"></label></div>
        <label class="f" style="margin-top:10px">Note<input name="note" placeholder="UPI ref, cheque no…"></label>
        <div class="btns" style="margin-top:16px;justify-content:flex-end"><button type="button" data-close>Cancel</button><button class="primary">Save payment</button></div></form>`, box => {
      const amt = $('input[name=amount]', box); amt.select();
      $('#f', box).onsubmit = async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        try {
          await api.db('addPayment', { invoice_id: inv.id, amount_paise: C.toPaise(d.amount), mode: d.mode, paid_on: d.paid_on, note: d.note });
          closeModal(); toast('Payment saved'); router();
        } catch (err) { fail(err); }
      };
    });
  }

  async function pageBillNew(query) {
    let job = null, vd = null;
    if (query.job) {
      job = await api.db('getJobCard', +query.job);
      if (job && job.invoice_id && !await confirmBox('This job already has a bill', `Bill already made for job #${job.job_no}. Make another bill anyway?`, 'Make another')) { go('#/bill/' + job.invoice_id); return; }
    }
    if (query.vehicle) vd = await api.db('getVehicleDetail', +query.vehicle);
    if (!job && !vd) { view.innerHTML = '<div class="empty">Open a job card or a car first, then make the bill from there.</div>'; return; }
    const cust = job ? { id: job.customer_id, name: job.customer_name, mobile: job.customer_mobile, address: job.customer_address, gstin: job.customer_gstin } : vd.customer;
    const plate = job ? job.plate : vd.vehicle.plate;
    const gstOn = settings.gst_enabled === '1';
    const defGst = Number(settings.default_gst_rate || 18);
    let items = [];
    const blank = (type) => ({ type, description: '', hsnSac: type === 'labour' ? (settings.labour_sac || '') : '', qty: 1, rate: '', disc: '', gstRate: defGst });
    // Start with the job's complaints as labour lines (rates to fill in)
    if (job) lines(job.complaints).forEach(c => items.push(Object.assign(blank('labour'), { description: c })));
    if (!items.length) items.push(blank('part'));

    view.innerHTML = `
      <div class="page-head"><div style="display:flex;align-items:center;gap:12px"><h1>New bill</h1>${plateTag(plate)}${job ? `<span class="muted">Job #${job.job_no}</span>` : ''}</div></div>
      <form id="f" autocomplete="off">
        <div class="card">
          <div class="row">
            <label class="f grow">Customer name<input name="customer_name" value="${esc(cust.name || '')}"></label>
            <label class="f">Mobile<input value="${esc(cust.mobile)}" disabled></label>
            <label class="f">Bill date<input type="date" name="invoice_date" value="${today()}"></label>
          </div>
          <div class="row" style="margin-top:10px">
            <label class="f grow">Address <span class="hint">(optional)</span><input name="customer_address" value="${esc(cust.address || '')}"></label>
            <label class="f">Customer GSTIN <span class="hint">(business only)</span><input name="customer_gstin" value="${esc(cust.gstin || '')}" style="text-transform:uppercase"></label>
          </div>
          <div class="row" style="margin-top:10px">
            <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="gst" ${gstOn ? 'checked' : ''} style="min-height:0"> GST bill</label>
            <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="inter" style="min-height:0"> Customer from another state (IGST)</label>
          </div>
        </div>
        <div class="card">
          <table class="items-edit"><thead><tr><th class="w-type">Type</th><th>Description</th><th class="w-hsn">HSN/SAC</th><th class="w-qty">Qty</th><th class="w-rate">Rate ₹</th><th class="w-disc">Disc. ₹</th><th class="w-gst gstcol">GST %</th><th class="w-amt">Amount</th><th></th></tr></thead>
          <tbody id="items"></tbody></table>
          <div class="btns" style="margin-top:10px"><button type="button" id="addPart">＋ Part</button><button type="button" id="addLabour">＋ Labour</button></div>
        </div>
        <div class="card" style="display:flex;gap:24px;justify-content:space-between;flex-wrap:wrap;align-items:flex-start">
          <div style="flex:1;min-width:320px">
            <b>Payment now</b>
            <div class="row" style="margin-top:8px">
              <label class="f">Amount (₹)<input id="paidNow" class="num" inputmode="decimal" placeholder="0"></label>
              <label class="f">Mode<select id="paidMode">${MODES.map(m => `<option>${m}</option>`).join('')}</select></label>
              <button type="button" id="fullPay">Full amount</button>
            </div>
            ${job ? `<label style="display:flex;gap:6px;align-items:center;margin-top:12px"><input type="checkbox" id="delivered" checked style="min-height:0"> Mark car as delivered</label>` : ''}
            <label class="f" style="margin-top:12px">Note on bill<input name="notes" placeholder="Next service due at … km"></label>
          </div>
          <div class="totals-box" id="totals"></div>
        </div>
        <div class="btns"><button class="primary" style="font-size:16px;padding:10px 22px">Save bill</button><a class="btn" href="${job ? '#/job/' + job.id : '#/vehicle/' + vd.vehicle.id}">Cancel</a></div>
      </form>`;

    const tbody = $('#items');
    function drawItems() {
      tbody.innerHTML = items.map((it, i) => `
        <tr data-i="${i}">
          <td><select data-k="type"><option value="part" ${it.type === 'part' ? 'selected' : ''}>Part</option><option value="labour" ${it.type === 'labour' ? 'selected' : ''}>Labour</option></select></td>
          <td><input data-k="description" value="${esc(it.description)}" placeholder="${it.type === 'labour' ? 'e.g. Periodic service labour' : 'e.g. Oil filter'}"></td>
          <td><input data-k="hsnSac" value="${esc(it.hsnSac)}"></td>
          <td><input data-k="qty" class="num" value="${esc(it.qty)}" inputmode="decimal"></td>
          <td><input data-k="rate" class="num" value="${esc(it.rate)}" inputmode="decimal"></td>
          <td><input data-k="disc" class="num" value="${esc(it.disc)}" inputmode="decimal"></td>
          <td class="gstcol"><select data-k="gstRate">${[0, 5, 18, 40].map(r => `<option ${Number(it.gstRate) === r ? 'selected' : ''} value="${r}">${r}%</option>`).join('')}</select></td>
          <td class="w-amt" data-amt></td>
          <td><button type="button" class="link" data-del title="Remove line">✕</button></td>
        </tr>`).join('');
      recalc();
    }
    function calc() {
      return C.calcInvoice(items.map(it => ({
        type: it.type, description: it.description, hsnSac: it.hsnSac, qty: Number(it.qty) || 0,
        ratePaise: C.toPaise(it.rate || 0), discountPaise: C.toPaise(it.disc || 0), gstRate: Number(it.gstRate)
      })), { gstEnabled: $('#gst').checked, interState: $('#inter').checked });
    }
    function recalc() {
      const r = calc();
      $$('tr[data-i]', tbody).forEach((tr, i) => { $('[data-amt]', tr).textContent = money(r.lines[i].totalPaise); });
      const gst = $('#gst').checked, inter = $('#inter').checked;
      $$('.gstcol').forEach(el => el.style.display = gst ? '' : 'none');
      $('#totals').innerHTML = `<table>
        <tr><td>Parts</td><td class="r">${money(r.partsPaise)}</td></tr>
        <tr><td>Labour</td><td class="r">${money(r.labourPaise)}</td></tr>
        ${r.discountPaise ? `<tr><td>Discount</td><td class="r">-${money(r.discountPaise)}</td></tr>` : ''}
        <tr><td>Taxable value</td><td class="r">${money(r.taxablePaise)}</td></tr>
        ${gst ? (inter ? `<tr><td>IGST</td><td class="r">${money(r.igstPaise)}</td></tr>` : `<tr><td>CGST</td><td class="r">${money(r.cgstPaise)}</td></tr><tr><td>SGST</td><td class="r">${money(r.sgstPaise)}</td></tr>`) : ''}
        ${r.roundOffPaise ? `<tr><td>Round off</td><td class="r">${money(r.roundOffPaise)}</td></tr>` : ''}
        <tr class="grand"><td>Total</td><td class="r">${money(r.totalPaise)}</td></tr></table>`;
      return r;
    }
    tbody.addEventListener('input', (e) => {
      const tr = e.target.closest('tr[data-i]'); if (!tr) return;
      const it = items[+tr.dataset.i]; const k = e.target.dataset.k;
      it[k] = e.target.value;
      if (k === 'type') { if (it.type === 'labour' && !it.hsnSac) it.hsnSac = settings.labour_sac || ''; drawItems(); return; }
      recalc();
    });
    tbody.addEventListener('change', (e) => { if (e.target.dataset.k === 'gstRate' || e.target.dataset.k === 'type') { const tr = e.target.closest('tr[data-i]'); items[+tr.dataset.i][e.target.dataset.k] = e.target.value; if (e.target.dataset.k === 'type') drawItems(); else recalc(); } });
    tbody.addEventListener('click', (e) => {
      if (!e.target.matches('[data-del]')) return;
      items.splice(+e.target.closest('tr').dataset.i, 1);
      if (!items.length) items.push(blank('part'));
      drawItems();
    });
    const add = (type) => { items.push(blank(type)); drawItems(); $$('tr[data-i]', tbody).pop().querySelector('[data-k=description]').focus(); };
    $('#addPart').onclick = () => add('part');
    $('#addLabour').onclick = () => add('labour');
    $('#gst').onchange = recalc; $('#inter').onchange = recalc;
    $('#fullPay').onclick = () => { $('#paidNow').value = C.fromPaise(calc().totalPaise); };
    drawItems();
    const firstRate = $('[data-k=rate]', tbody); if (firstRate) firstRate.focus();

    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      const r = recalc();
      const real = items.filter(it => String(it.description).trim() && Number(it.qty) > 0);
      if (!real.length) { toast('Add at least one line with a description', true); return; }
      const zero = real.filter(it => !C.toPaise(it.rate || 0));
      const d = formData(e.target);
      if (d.customer_gstin && !C.isValidGSTIN(d.customer_gstin)) { toast('Customer GSTIN looks wrong — 15 characters, e.g. 23ABCDE1234F1Z5', true); return; }
      const paidNow = C.toPaise($('#paidNow').value || 0);
      if (paidNow > r.totalPaise) { toast('Payment is more than the bill total', true); return; }
      const ok = await confirmBox('Save this bill?', `Total <b>${money(r.totalPaise)}</b>${paidNow ? `, paid now ${money(paidNow)} (${esc($('#paidMode').value)})` : ', nothing paid yet'}.
        ${zero.length ? `<div class="warn" style="margin-top:8px">${zero.length} line(s) have no rate (₹0).</div>` : ''}
        <div class="muted small" style="margin-top:8px">After saving, the bill number is fixed. A wrong bill can be cancelled, not edited.</div>`, 'Save bill');
      if (!ok) return;
      try {
        const inv = await api.db('createInvoice', Object.assign(d, {
          job_card_id: job ? job.id : null, vehicle_id: job ? null : vd.vehicle.id,
          gst_enabled: $('#gst').checked ? 1 : 0, inter_state: $('#inter').checked ? 1 : 0,
          paid_now_paise: paidNow, paid_mode: $('#paidMode').value,
          mark_delivered: job ? $('#delivered').checked : false,
          items: real.map(it => ({ type: it.type, description: it.description, hsnSac: it.hsnSac, qty: Number(it.qty),
            ratePaise: C.toPaise(it.rate || 0), discountPaise: C.toPaise(it.disc || 0), gstRate: Number(it.gstRate) }))
        }));
        go('#/bill/' + inv.id + '?created=1');
      } catch (err) { fail(err); }
    };
  }

  // ================= PAYMENTS DUE =================
  async function pageDue() {
    const rows = await api.db('outstanding');
    const total = rows.reduce((a, r) => a + r.balance_paise, 0);
    view.innerHTML = `
      <div class="page-head"><h1>Payments due</h1><div style="font-size:18px">Total: <b class="err">${money(total)}</b></div></div>
      ${rows.length ? `<table class="t"><thead><tr><th>Customer</th><th>Mobile</th><th class="r">Bills</th><th>Oldest bill</th><th class="r">Due</th></tr></thead><tbody>
        ${rows.map(r => `<tr class="click" data-c="${r.customer_id}"><td>${esc(r.name || '—')}</td><td>${esc(r.mobile)}</td><td class="r">${r.bills}</td>
          <td>${D.dateIN(r.oldest)}</td><td class="r err"><b>${money(r.balance_paise)}</b></td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">Nothing due. 👍</div>'}`;
    $$('tr[data-c]').forEach(tr => tr.onclick = () => go('#/customer/' + tr.dataset.c));
  }

  // ================= CUSTOMERS =================
  async function pageCustomers(_p, query) {
    const rows = await api.db('listCustomers', query.q || '');
    view.innerHTML = `
      <div class="page-head"><h1>Customers</h1>
        <input id="q" placeholder="Search name / mobile / plate" value="${esc(query.q || '')}" style="width:300px"></div>
      ${rows.length ? `<table class="t"><thead><tr><th>Name</th><th>Mobile</th><th>Cars</th><th>Since</th></tr></thead><tbody>
        ${rows.map(r => `<tr class="click" data-c="${r.id}"><td>${esc(r.name || '—')}</td><td>${esc(r.mobile)}</td>
          <td>${(r.plates || '').split(', ').filter(Boolean).map(p => plateTag(p)).join(' ')}</td><td>${D.dateIN(r.created_at)}</td></tr>`).join('')}
        </tbody></table>` : '<div class="empty">No customers yet. They are added automatically when you open a job card.</div>'}`;
    $$('tr[data-c]').forEach(tr => tr.onclick = () => go('#/customer/' + tr.dataset.c));
    const q = $('#q');
    q.addEventListener('input', debounce(() => go('#/customers?q=' + encodeURIComponent(q.value)), 350));
    q.focus(); q.setSelectionRange(q.value.length, q.value.length);
  }

  // ================= SETTINGS =================
  async function pageSettings() {
    await refreshSettings();
    const s = settings;
    const info = await api.appInfo();
    const backups = await api.listBackups();
    const f = (name, label, extra) => `<label class="f grow">${label}<input name="${name}" value="${esc(s[name] || '')}" ${extra || ''}></label>`;
    const ta = (name, label, rows, hint) => `<label class="f grow">${label}${hint ? ` <span class="hint">${hint}</span>` : ''}<textarea name="${name}" rows="${rows || 3}">${esc(s[name] || '')}</textarea></label>`;
    view.innerHTML = `
      <h1>Settings &amp; backup</h1>
      <form id="f">
        <div class="card"><h2 style="margin-top:0">Garage details (printed on bills)</h2>
          <div class="row">${f('garage_name', 'Garage name')}${f('garage_phone', 'Phone')}${f('garage_email', 'Email')}</div>
          <div class="row" style="margin-top:10px">${ta('garage_address', 'Address', 2)}</div>
        </div>
        <div class="card"><h2 style="margin-top:0">GST</h2>
          <div class="row">
            <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="gst_enabled" ${s.gst_enabled === '1' ? 'checked' : ''} style="min-height:0"> Garage is GST-registered (make tax invoices)</label>
          </div>
          <div class="row" style="margin-top:10px">${f('gstin', 'GSTIN', 'style="text-transform:uppercase"')}${f('state_name', 'State')}${f('state_code', 'State code', 'style="width:90px"')}</div>
          <div class="row" style="margin-top:10px">
            ${f('invoice_prefix', 'Bill number prefix <span class="hint">(up to 3 letters; set once, before the first bill)</span>', 'maxlength="3" style="text-transform:uppercase"')}
            ${f('default_gst_rate', 'Default GST %')}${f('labour_sac', 'SAC code for labour')}
          </div>
          <p class="small muted">Since 22 Sep 2025 auto parts are taxed at a uniform 18%. Ask your CA to confirm HSN/SAC codes.</p>
        </div>
        <div class="card"><h2 style="margin-top:0">Payment details on bills</h2>
          <div class="row">${ta('bank_details', 'Bank details', 2)}${f('upi_id', 'UPI ID')}</div>
          <div class="row" style="margin-top:10px">${ta('invoice_terms', 'Terms printed at the bottom of bills', 2)}</div>
        </div>
        <div class="card"><h2 style="margin-top:0">Lists</h2>
          <div class="grid2">${ta('complaint_list', 'Common complaints / jobs', 8, 'one per line — shown as quick buttons')}${ta('mechanics', 'Mechanics', 8, 'one per line')}</div>
        </div>
        <div class="card"><h2 style="margin-top:0">WhatsApp messages</h2>
          <div class="row">${ta('whatsapp_invoice_msg', 'Bill message', 3)}${ta('whatsapp_ready_msg', '“Car ready” message', 3)}</div>
          <p class="small muted">You can use {name}, {plate}, {invoice_no}, {total}, {balance}, {garage}.</p>
        </div>
        <div class="btns" style="margin:16px 0"><button class="primary">Save settings</button></div>
      </form>
      <div class="card"><h2 style="margin-top:0">Backup</h2>
        <p>A backup is made automatically every 12 hours while the app is open, and every time it is closed. The last 30 copies are kept.</p>
        <div><b>Online backup folder:</b> ${s.backup_folder ? esc(s.backup_folder) : '<span class="err">Not set</span>'}</div>
        <p class="small muted">Install <b>Google Drive for desktop</b>, then choose a folder inside “My Drive”. Every backup is then copied to Google Drive automatically when the internet is on.</p>
        <div class="btns"><button id="chooseFolder">Choose backup folder</button><button class="primary" id="backupNow">Back up now</button>
          <button id="restoreFile">Restore from a file…</button><button id="openBackups">Open backups folder</button></div>
        <h2>Recent backups</h2>
        ${backups.length ? `<table class="t"><thead><tr><th>Backup</th><th>Where</th><th class="r">Size</th><th></th></tr></thead><tbody>
          ${backups.slice(0, 12).map(b => `<tr><td>${D.dateTimeIN(b.mtime)}<div class="muted small">${esc(b.name)}</div></td><td class="small">${esc(b.folder)}</td>
            <td class="r">${(b.size / 1024).toFixed(0)} KB</td><td><button data-restore="${esc(b.file)}">Restore</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No backups yet.</div>'}
      </div>
      <div class="card small"><b>Data file:</b> ${esc(info.dataFile)}<br><b>Saved bills (PDF):</b> ${esc(info.billsDir)} &nbsp; <button class="link" id="openBills">open</button><br>
        <span class="muted">Version ${esc(info.version)}</span></div>`;
    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      const d = formData(e.target);
      d.gstin = d.gstin.toUpperCase().trim();
      d.invoice_prefix = d.invoice_prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
      if (d.gst_enabled === '1' && d.gstin && !C.isValidGSTIN(d.gstin)) { toast('GSTIN looks wrong — 15 characters, e.g. 23ABCDE1234F1Z5', true); return; }
      try { await api.db('saveSettings', d); await refreshSettings(); toast('Settings saved'); } catch (err) { fail(err); }
    };
    $('#chooseFolder').onclick = async () => { try { const p = await api.chooseBackupFolder(); if (p) { toast('Backup folder set'); await api.backupNow(); router(); } } catch (e) { fail(e); } };
    $('#backupNow').onclick = async () => {
      try {
        const r = await api.backupNow();
        toast(r.externalError ? 'Saved locally. Online folder problem: ' + r.externalError : 'Backup done' + (r.external ? ' (also copied to your backup folder)' : ''), !!r.externalError);
        await refreshSettings(); router();
      } catch (e) { fail(e); }
    };
    const restore = async (file) => {
      try { const r = await api.restoreBackup(file); if (r.restored) { toast('Backup restored'); await refreshSettings(); go('#/home'); } } catch (e) { fail(e); }
    };
    $('#restoreFile').onclick = () => restore(null);
    $$('[data-restore]').forEach(b => b.onclick = () => restore(b.dataset.restore));
    $('#openBackups').onclick = () => api.openFolder('backups');
    $('#openBills').onclick = () => api.openFolder('bills');
  }

  // ---------------- start ----------------
  refreshSettings().then(() => {
    if (!location.hash) location.hash = '#/home';
    router();
    if (settings.garage_name === 'My Garage') toast('Welcome! Start in Settings: add your garage name, address and GSTIN.');
  }).catch(fail);
})();
