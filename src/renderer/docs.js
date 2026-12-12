/*
 * Printable documents: GST invoice (A4) and job card (A5).
 * Used both for printing/PDF (print.html) and for showing a bill on screen.
 */
(function () {
  'use strict';
  const C = window.GarageCore;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function nl2br(s) { return esc(s).replace(/\n/g, '<br>'); }
  function money(p) { return C.formatINR(p).replace('₹', ''); }
  function dateIN(iso) {
    if (!iso) return '';
    const d = new Date(String(iso).length <= 10 ? iso + 'T12:00:00' : iso.replace(' ', 'T'));
    if (isNaN(d)) return esc(iso);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function dateTimeIN(iso) {
    if (!iso) return '';
    const d = new Date(String(iso).replace(' ', 'T'));
    if (isNaN(d)) return esc(iso);
    return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function garageHeader(s, title, sub) {
    return `
      <div class="doc-head">
        <div>
          <div class="doc-garage">${esc(s.garage_name)}</div>
          <div class="doc-addr">${nl2br(s.garage_address)}</div>
          <div class="doc-addr">${s.garage_phone ? 'Phone: ' + esc(s.garage_phone) : ''}${s.garage_email ? ' · ' + esc(s.garage_email) : ''}</div>
          ${s.gstin ? `<div class="doc-addr"><b>GSTIN:</b> ${esc(s.gstin)} · <b>State:</b> ${esc(s.state_name)} (${esc(s.state_code)})</div>` : ''}
        </div>
        <div class="doc-title">
          <div class="doc-title-main">${esc(title)}</div>
          ${sub ? `<div class="doc-title-sub">${sub}</div>` : ''}
        </div>
      </div>`;
  }

  function renderInvoice(inv, s) {
    const gst = !!inv.gst_enabled;
    const inter = !!inv.inter_state;
    const title = gst ? 'TAX INVOICE' : 'BILL OF SUPPLY';
    const cancelled = inv.status === 'Cancelled';
    const rows = inv.items.map((it, i) => `
      <tr>
        <td class="c">${i + 1}</td>
        <td>${esc(it.description)}<div class="muted small">${it.type === 'labour' ? 'Labour' : 'Part'}</div></td>
        <td class="c">${esc(it.hsn_sac || '')}</td>
        <td class="r">${+it.qty}</td>
        <td class="r">${money(it.rate_paise)}</td>
        <td class="r">${it.discount_paise ? money(it.discount_paise) : '-'}</td>
        <td class="r">${money(it.taxable_paise)}</td>
        ${gst ? `<td class="r">${+it.gst_rate}%</td>` : ''}
        ${gst ? (inter ? `<td class="r">${money(it.igst_paise)}</td>` : `<td class="r">${money(it.cgst_paise)}</td><td class="r">${money(it.sgst_paise)}</td>`) : ''}
        <td class="r">${money(it.total_paise)}</td>
      </tr>`).join('');

    // tax summary by rate
    const lines = inv.items.map(it => ({ gstRate: it.gst_rate, taxablePaise: it.taxable_paise, cgstPaise: it.cgst_paise, sgstPaise: it.sgst_paise, igstPaise: it.igst_paise }));
    const summary = gst ? C.taxSummary(lines).filter(r => r.gstRate > 0) : [];
    const summaryHtml = summary.length ? `
      <table class="doc-table tax-sum">
        <thead><tr><th>GST rate</th><th class="r">Taxable value</th>${inter ? '<th class="r">IGST</th>' : '<th class="r">CGST</th><th class="r">SGST</th>'}</tr></thead>
        <tbody>${summary.map(r => `<tr><td>${r.gstRate}%</td><td class="r">${money(r.taxablePaise)}</td>${inter ? `<td class="r">${money(r.igstPaise)}</td>` : `<td class="r">${money(r.cgstPaise)}</td><td class="r">${money(r.sgstPaise)}</td>`}</tr>`).join('')}</tbody>
      </table>` : '';

    const partsTotal = inv.items.filter(i => i.type === 'part').reduce((a, i) => a + i.total_paise, 0);
    const labourTotal = inv.items.filter(i => i.type === 'labour').reduce((a, i) => a + i.total_paise, 0);

    return `
    <div class="doc a4 ${cancelled ? 'is-cancelled' : ''}">
      ${cancelled ? `<div class="stamp">CANCELLED</div>` : ''}
      ${garageHeader(s, title, `<b>${esc(inv.invoice_no)}</b><br>Date: ${dateIN(inv.invoice_date)}${inv.job_no ? '<br>Job card: ' + inv.job_no : ''}`)}
      <div class="doc-parties">
        <div>
          <div class="label">Bill to</div>
          <div><b>${esc(inv.customer_name || 'Customer')}</b></div>
          <div>Mobile: ${esc(inv.customer_mobile)}</div>
          ${inv.customer_address ? `<div>${nl2br(inv.customer_address)}</div>` : ''}
          ${inv.customer_gstin ? `<div>GSTIN: ${esc(inv.customer_gstin)}</div>` : ''}
        </div>
        <div>
          <div class="label">Vehicle</div>
          <div><b>${esc(C.formatPlate(inv.plate || ''))}</b></div>
          ${inv.odometer ? `<div>Odometer: ${Number(inv.odometer).toLocaleString('en-IN')} km</div>` : ''}
          ${gst ? `<div>Place of supply: ${esc(s.state_name)} (${esc(s.state_code)})${inter ? ' — inter-state' : ''}</div>` : ''}
        </div>
      </div>
      <table class="doc-table items">
        <thead><tr>
          <th class="c">#</th><th>Description</th><th class="c">HSN/SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Disc.</th><th class="r">Taxable</th>
          ${gst ? '<th class="r">GST</th>' : ''}
          ${gst ? (inter ? '<th class="r">IGST</th>' : '<th class="r">CGST</th><th class="r">SGST</th>') : ''}
          <th class="r">Amount</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="doc-bottom">
        <div class="doc-bottom-left">
          ${summaryHtml}
          <div class="small"><b>Parts:</b> ₹${money(partsTotal)} &nbsp; <b>Labour:</b> ₹${money(labourTotal)}</div>
          <div class="words"><b>Amount in words:</b> ${esc(C.amountInWords(inv.total_paise))}</div>
          ${s.bank_details ? `<div class="small"><b>Bank:</b> ${nl2br(s.bank_details)}</div>` : ''}
          ${s.upi_id ? `<div class="small"><b>UPI:</b> ${esc(s.upi_id)}</div>` : ''}
          ${inv.notes ? `<div class="small"><b>Note:</b> ${nl2br(inv.notes)}</div>` : ''}
        </div>
        <table class="totals">
          <tr><td>Taxable value</td><td class="r">${money(inv.taxable_paise)}</td></tr>
          ${gst ? (inter ? `<tr><td>IGST</td><td class="r">${money(inv.igst_paise)}</td></tr>`
                         : `<tr><td>CGST</td><td class="r">${money(inv.cgst_paise)}</td></tr><tr><td>SGST</td><td class="r">${money(inv.sgst_paise)}</td></tr>`) : ''}
          ${inv.round_off_paise ? `<tr><td>Round off</td><td class="r">${money(inv.round_off_paise)}</td></tr>` : ''}
          <tr class="grand"><td>Total</td><td class="r">₹${money(inv.total_paise)}</td></tr>
          ${inv.paid_paise ? `<tr><td>Paid</td><td class="r">${money(inv.paid_paise)}</td></tr>` : ''}
          ${inv.status === 'Active' && inv.balance_paise > 0 ? `<tr class="due"><td>Balance due</td><td class="r">₹${money(inv.balance_paise)}</td></tr>` : ''}
        </table>
      </div>
      ${cancelled ? `<div class="small cancel-note">Cancelled on ${dateTimeIN(inv.cancelled_at)}: ${esc(inv.cancel_reason)}</div>` : ''}
      <div class="doc-foot">
        <div class="small muted">${nl2br(s.invoice_terms)}</div>
        <div class="sign">For ${esc(s.garage_name)}<br><br><br>Authorised signatory</div>
      </div>
    </div>`;
  }

  function renderJobCard(j, s) {
    const complaints = String(j.complaints || '').split('\n').filter(Boolean);
    return `
    <div class="doc a5">
      ${garageHeader(s, 'JOB CARD', `<b>No. ${j.job_no}</b><br>${dateTimeIN(j.created_at)}`)}
      <div class="doc-parties">
        <div>
          <div class="label">Customer</div>
          <div><b>${esc(j.customer_name || '—')}</b></div>
          <div>Mobile: ${esc(j.customer_mobile)}</div>
        </div>
        <div>
          <div class="label">Vehicle</div>
          <div class="plate-big">${esc(C.formatPlate(j.plate))}</div>
          <div>${esc([j.make, j.model, j.fuel].filter(Boolean).join(' · '))}</div>
        </div>
      </div>
      <table class="doc-table kv">
        <tr><th>Odometer</th><td>${j.odometer ? Number(j.odometer).toLocaleString('en-IN') + ' km' : ''}</td><th>Fuel level</th><td>${esc(j.fuel_level || '')}</td></tr>
        <tr><th>Mechanic</th><td>${esc(j.mechanic || '')}</td><th>Promised</th><td>${j.promised_at ? dateTimeIN(j.promised_at) : ''}</td></tr>
      </table>
      <div class="label">Complaints / work requested</div>
      <ol class="complaints">${complaints.map(c => `<li>${esc(c)}</li>`).join('') || '<li>&nbsp;</li>'}<li class="blank">&nbsp;</li><li class="blank">&nbsp;</li></ol>
      ${j.items_in_car ? `<div class="label">Items left in car</div><div>${nl2br(j.items_in_car)}</div>` : ''}
      ${j.notes ? `<div class="label">Notes</div><div>${nl2br(j.notes)}</div>` : ''}
      <div class="small muted terms">Estimate will be shared before any extra work. The garage is not responsible for valuables left in the vehicle.</div>
      <div class="sign-row">
        <div>Customer signature</div>
        <div>For ${esc(s.garage_name)}</div>
      </div>
    </div>`;
  }

  window.GarageDocs = { renderInvoice, renderJobCard, esc, dateIN, dateTimeIN, nl2br };
})();
