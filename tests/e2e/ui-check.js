/*
 * Developer UI check: seeds sample data, opens each screen and saves screenshots.
 * Run (Linux, headless):
 *   GARAGE_DATA_DIR=/tmp/garage-e2e GARAGE_E2E=tests/e2e/ui-check.js xvfb-run -a npx electron .
 * Never point GARAGE_DATA_DIR at real garage data — this script adds test records.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const OUT = path.resolve(__dirname, '..', '..', 'screenshots');
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = async function ({ app, getWindow, getDb }) {
  const errors = [];
  try {
    fs.mkdirSync(OUT, { recursive: true });
    const win = getWindow();
    const db = getDb();
    win.setSize(1366, 860);
    win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) errors.push(message); });

    // ---- seed ----
    db.saveSettings({
      garage_name: 'Sharma Auto Care', garage_address: '12, Ring Road, Near Bus Stand\nIndore, Madhya Pradesh 452001',
      garage_phone: '98260 00000', gstin: '23ABCDE1234F1Z5', invoice_prefix: 'SAC', mechanics: 'Raju\nSalim\nVikram',
      upi_id: 'sharmaauto@upi'
    });
    const j1 = db.createJobCard({ plate: 'MP09AB1234', mobile: '9826012345', name: 'Ramesh Verma', make: 'Maruti Suzuki', model: 'Swift', fuel: 'Petrol',
      odometer: '42150', fuel_level: '1/2', complaints: 'General service\nBrake noise', mechanic: 'Raju' });
    const inv = db.createInvoice({ job_card_id: j1.id, mark_delivered: true, paid_now_paise: 300000, paid_mode: 'UPI', items: [
      { type: 'part', description: 'Engine oil 5W-30 (3.5 L)', hsnSac: '2710', qty: 1, ratePaise: 245000, gstRate: 18 },
      { type: 'part', description: 'Oil filter', hsnSac: '8421', qty: 1, ratePaise: 32000, gstRate: 18 },
      { type: 'part', description: 'Brake pads (front)', hsnSac: '8708', qty: 1, ratePaise: 185000, gstRate: 18 },
      { type: 'labour', description: 'Periodic service labour', hsnSac: '998714', qty: 1, ratePaise: 90000, discountPaise: 10000, gstRate: 18 },
      { type: 'labour', description: 'Brake pad fitting', hsnSac: '998714', qty: 1, ratePaise: 35000, gstRate: 18 }
    ] });
    db.createJobCard({ plate: 'MP09CD5678', mobile: '9893000001', name: 'Suresh Patel', make: 'Hyundai', model: 'Creta', fuel: 'Diesel',
      odometer: '68000', complaints: 'AC not cooling\nSuspension noise', mechanic: 'Salim' });
    const j3 = db.createJobCard({ plate: 'MP04XY4321', mobile: '9926011111', name: 'Anita Joshi', make: 'Tata', model: 'Nexon', fuel: 'Petrol', complaints: 'Clutch hard', mechanic: 'Vikram' });
    db.setJobStatus(j3.id, 'Ready');

    const nav = async (hash, wait) => { await win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`); await sleep(wait || 700); };
    const shot = async (name) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG()); };
    const js = (code) => win.webContents.executeJavaScript(code);

    await js('location.reload()'); await sleep(1200);
    await nav('#/home'); await shot('01-home');
    await js(`(() => { const s = document.getElementById('search'); s.value = '1234'; s.dispatchEvent(new Event('input')); })()`); await sleep(600);
    await shot('02-search');
    await nav('#/job/new?plate=MP09ZZ9999');
    await js(`(() => { const m = document.getElementById('mobile'); m.value = '9000012345'; document.querySelector('[data-chip="Engine oil change"]').click(); })()`); await sleep(400);
    await shot('03-new-job-new-car');
    await js(`document.querySelector('button[name=save][value=open]').click()`); await sleep(900);
    const afterJob = await js('location.hash');
    if (!/^#\/job\/\d+\?created=1$/.test(afterJob)) throw new Error('Job card form did not save, hash=' + afterJob);
    if (!db.findVehicleByPlate('MP09ZZ9999')) throw new Error('New car not stored');
    await nav('#/job/new?plate=MP09AB1234'); await sleep(400); await shot('04-new-job-known-car');
    await nav('#/job/' + j3.id); await shot('05-job-view');
    await nav('#/bill/new?job=' + j3.id); await sleep(300);
    await js(`(() => { const r = document.querySelector('[data-k=rate]'); r.value = '1500'; r.dispatchEvent(new Event('input', {bubbles:true}));
      document.getElementById('addPart').click(); const rows = document.querySelectorAll('#items tr');
      const last = rows[rows.length-1]; const set=(k,v)=>{const el=last.querySelector('[data-k='+k+']'); el.value=v; el.dispatchEvent(new Event('input',{bubbles:true}));};
      set('description','Clutch plate set'); set('hsnSac','8708'); set('rate','4200.50'); })()`); await sleep(300);
    await shot('06-new-bill');
    await js(`document.querySelector('#f button.primary').click()`); await sleep(500);
    await js(`document.querySelector('[data-yes]').click()`); await sleep(900);
    const afterBill = await js('location.hash');
    const m = afterBill.match(/^#\/bill\/(\d+)\?created=1$/);
    if (!m) throw new Error('Bill form did not save, hash=' + afterBill);
    const saved = db.getInvoice(+m[1]);
    // 1500 + 4200.50 = 5700.50 taxable; 18% = 1026.09 (513.045 -> 513.05 x2 = 1026.10); total 6726.60 -> 6727
    if (saved.total_paise !== 672700 || !saved.invoice_no.endsWith('/0002')) throw new Error('Unexpected bill: ' + saved.invoice_no + ' ' + saved.total_paise);
    if (db.getJobCard(j3.id).status !== 'Delivered') throw new Error('Job not marked delivered');
    await nav('#/bill/' + inv.id); await shot('07-bill-view');
    await nav('#/vehicle/' + j1.vehicle_id); await shot('08-vehicle-history');
    await nav('#/jobs'); await shot('09-jobs');
    await nav('#/due'); await shot('10-payments-due');
    await nav('#/settings', 900); await shot('11-settings');

    // PDF output of the bill and job card
    const pdfFile = await js(`api.pdf('invoice', ${inv.id})`);
    const jcFile = await js(`api.pdf('jobcard', ${j1.id})`);
    fs.copyFileSync(pdfFile, path.join(OUT, 'bill-sample.pdf'));
    fs.copyFileSync(jcFile, path.join(OUT, 'jobcard-sample.pdf'));
    const b = await js('api.backupNow()');
    console.log('E2E backup:', b.local);
  } catch (e) {
    errors.push('E2E failure: ' + (e && e.stack || e));
  }
  console.log('E2E console errors:', errors.length ? errors.join('\n') : 'none');
  app.exit(errors.length ? 1 : 0);
};
