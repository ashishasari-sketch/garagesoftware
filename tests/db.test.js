const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase, isGarageDatabase } = require('../src/main/db');

function tmpFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'garage-')), 'garage.db');
}

test('job card with only plate + mobile creates customer and car', async () => {
  const db = await openDatabase(tmpFile());
  const j = db.createJobCard({ plate: 'mp 09 ab 1234', mobile: '+91 98260 12345', complaints: 'Brake noise', odometer: '42000' });
  assert.equal(j.plate, 'MP09AB1234');
  assert.equal(j.customer_mobile, '9826012345');
  assert.equal(j.job_no, 1);
  assert.equal(j.status, 'Open');

  // Second visit: plate alone is enough
  const j2 = db.createJobCard({ plate: 'MP09AB1234' });
  assert.equal(j2.customer_id, j.customer_id);
  assert.equal(j2.job_no, 2);

  // New plate for same mobile -> same customer, two cars
  const j3 = db.createJobCard({ plate: 'MP09XY9999', mobile: '9826012345' });
  assert.equal(j3.customer_id, j.customer_id);

  // New plate without mobile is refused
  assert.throws(() => db.createJobCard({ plate: 'MP04ZZ1111' }), /mobile/);
  // Bad mobile is refused
  assert.throws(() => db.createJobCard({ plate: 'MP04ZZ1111', mobile: '12345' }), /10-digit/);
});

test('search by plate, mobile and last 4 digits', async () => {
  const db = await openDatabase(tmpFile());
  db.createJobCard({ plate: 'MP09AB1234', mobile: '9826012345', name: 'Ramesh' });
  db.createJobCard({ plate: 'MP09CD5678', mobile: '9893000001', name: 'Suresh' });
  assert.equal(db.search('mp09ab1234')[0].name, 'Ramesh');
  assert.equal(db.search('98930 00001')[0].plate, 'MP09CD5678');
  assert.equal(db.search('5678')[0].name, 'Suresh');
  assert.equal(db.search('2345')[0].name, 'Ramesh'); // last 4 of mobile
  assert.equal(db.search('Sures')[0].plate, 'MP09CD5678');
  assert.equal(db.search('').length, 0);
});

test('invoices are numbered consecutively per financial year and cancelled, never deleted', async () => {
  const db = await openDatabase(tmpFile());
  db.saveSettings({ invoice_prefix: 'SG' });
  const j = db.createJobCard({ plate: 'MP09AB1234', mobile: '9826012345' });
  const items = [
    { type: 'part', description: 'Oil filter', hsnSac: '8421', qty: 1, ratePaise: 35000, gstRate: 18 },
    { type: 'labour', description: 'Service labour', hsnSac: '998714', qty: 1, ratePaise: 80000, gstRate: 18 }
  ];
  const a = db.createInvoice({ job_card_id: j.id, items, invoice_date: '2027-03-30' });
  const b = db.createInvoice({ job_card_id: j.id, items, invoice_date: '2027-03-31' });
  const c = db.createInvoice({ job_card_id: j.id, items, invoice_date: '2027-04-01' });
  assert.equal(a.invoice_no, 'SG/2026-27/0001');
  assert.equal(b.invoice_no, 'SG/2026-27/0002');
  assert.equal(c.invoice_no, 'SG/2027-28/0001');
  assert.equal(a.total_paise, 135700); // 1150 + 18% = 1357
  assert.equal(a.cgst_paise, a.sgst_paise);
  assert.equal(a.items.length, 2);

  db.cancelInvoice(b.id, 'Wrong customer');
  const d = db.createInvoice({ job_card_id: j.id, items, invoice_date: '2027-03-31' });
  assert.equal(d.invoice_no, 'SG/2026-27/0003', 'cancelled number is not reused');
  assert.equal(db.getInvoice(b.id).status, 'Cancelled');
  assert.throws(() => db.cancelInvoice(a.id, ''), /reason/);
});

test('payments, balance and outstanding list', async () => {
  const db = await openDatabase(tmpFile());
  const j = db.createJobCard({ plate: 'MP09AB1234', mobile: '9826012345', name: 'Ramesh' });
  const inv = db.createInvoice({ job_card_id: j.id, items: [{ type: 'labour', description: 'Clutch work', qty: 1, ratePaise: 100000, gstRate: 18 }],
    paid_now_paise: 50000, paid_mode: 'UPI' });
  assert.equal(inv.total_paise, 118000);
  assert.equal(inv.balance_paise, 68000);
  assert.throws(() => db.addPayment({ invoice_id: inv.id, amount_paise: 70000 }), /more than the balance/);
  const after = db.addPayment({ invoice_id: inv.id, amount_paise: 18000, mode: 'Cash' });
  assert.equal(after.balance_paise, 50000);
  const out = db.outstanding();
  assert.equal(out.length, 1);
  assert.equal(out[0].balance_paise, 50000);
  const dash = db.dashboard();
  assert.equal(dash.outstandingPaise, 50000);
  assert.equal(dash.collectedPaise, 68000);
  // Cancelled bills drop out of outstanding
  db.cancelInvoice(inv.id, 'Test');
  assert.equal(db.outstanding().length, 0);
});

test('vehicle transfer keeps history; data survives reopening', async () => {
  const file = tmpFile();
  let db = await openDatabase(file);
  const j = db.createJobCard({ plate: 'MP09AB1234', mobile: '9826012345' });
  db.createInvoice({ job_card_id: j.id, items: [{ type: 'part', description: 'Battery', qty: 1, ratePaise: 450000, gstRate: 18 }] });
  db.transferVehicle(j.vehicle_id, { mobile: '9893000001', name: 'New Owner' });
  let detail = db.getVehicleDetail(j.vehicle_id);
  assert.equal(detail.customer.name, 'New Owner');
  assert.equal(detail.jobCards.length, 1, 'history stays with the car');
  assert.equal(detail.ownerHistory.length, 1);
  db.close();

  db = await openDatabase(file);
  detail = db.getVehicleDetail(j.vehicle_id);
  assert.equal(detail.invoices.length, 1);
  assert.ok(await isGarageDatabase(file));
});

test('job status changes', async () => {
  const db = await openDatabase(tmpFile());
  const j = db.createJobCard({ plate: 'MP09AB1234', mobile: '9826012345' });
  assert.equal(db.setJobStatus(j.id, 'Ready').status, 'Ready');
  const d = db.setJobStatus(j.id, 'Delivered');
  assert.ok(d.delivered_at);
  assert.throws(() => db.setJobStatus(j.id, 'Flying'), /Unknown status/);
  assert.equal(db.listJobCards({ status: 'active' }).length, 0);
});
