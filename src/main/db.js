/*
 * Database layer. Uses sql.js (SQLite compiled to WebAssembly), so there are no
 * native modules to compile for Windows. The whole database lives in one file;
 * every change is written to disk straight away (temp file + rename, so a power
 * cut cannot leave a half-written file).
 *
 * This file does not depend on Electron, so it can be tested with plain Node.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const C = require('../shared/core');

const SCHEMA_VERSION = 1;

const SCHEMA_V1 = `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mobile TEXT NOT NULL UNIQUE,
  alt_mobile TEXT,
  name TEXT,
  address TEXT,
  gstin TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plate TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  make TEXT, model TEXT, fuel TEXT, year INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_vehicles_customer ON vehicles(customer_id);

CREATE TABLE vehicle_owner_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  from_customer_id INTEGER, to_customer_id INTEGER,
  changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE job_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_no INTEGER NOT NULL UNIQUE,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  odometer INTEGER,
  fuel_level TEXT,
  complaints TEXT,
  items_in_car TEXT,
  mechanic TEXT,
  promised_at TEXT,
  status TEXT NOT NULL DEFAULT 'Open',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  delivered_at TEXT
);
CREATE INDEX idx_jobs_vehicle ON job_cards(vehicle_id);
CREATE INDEX idx_jobs_status ON job_cards(status);

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  fy TEXT NOT NULL,
  seq INTEGER NOT NULL,
  invoice_date TEXT NOT NULL,
  job_card_id INTEGER REFERENCES job_cards(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  vehicle_id INTEGER REFERENCES vehicles(id),
  customer_name TEXT, customer_mobile TEXT, customer_address TEXT, customer_gstin TEXT,
  plate TEXT, odometer INTEGER,
  gst_enabled INTEGER NOT NULL,
  inter_state INTEGER NOT NULL DEFAULT 0,
  gross_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL,
  taxable_paise INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL,
  sgst_paise INTEGER NOT NULL,
  igst_paise INTEGER NOT NULL,
  round_off_paise INTEGER NOT NULL,
  total_paise INTEGER NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'Active',
  cancel_reason TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (fy, seq)
);
CREATE INDEX idx_invoices_customer ON invoices(customer_id);
CREATE INDEX idx_invoices_vehicle ON invoices(vehicle_id);
CREATE INDEX idx_invoices_date ON invoices(invoice_date);

CREATE TABLE invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  line_no INTEGER NOT NULL,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  hsn_sac TEXT,
  qty REAL NOT NULL,
  rate_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL,
  sgst_paise INTEGER NOT NULL,
  igst_paise INTEGER NOT NULL,
  total_paise INTEGER NOT NULL
);
CREATE INDEX idx_items_invoice ON invoice_items(invoice_id);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  paid_on TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  mode TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_payments_invoice ON payments(invoice_id);
`;

const DEFAULT_SETTINGS = {
  garage_name: 'My Garage',
  garage_address: '',
  garage_phone: '',
  garage_email: '',
  gstin: '',
  state_name: 'Madhya Pradesh',
  state_code: '23',
  gst_enabled: '1',
  invoice_prefix: '',
  default_gst_rate: '18',
  labour_sac: '998714',
  bank_details: '',
  upi_id: '',
  invoice_terms: 'Goods once sold will not be taken back. Subject to local jurisdiction.',
  mechanics: '',
  complaint_list: 'General service\nEngine oil change\nBrake noise\nAC not cooling\nClutch hard\nSuspension noise\nBattery weak\nWheel alignment & balancing\nWashing\nCheck engine light',
  backup_folder: '',
  last_backup_at: '',
  whatsapp_invoice_msg: 'Namaste {name}, your bill {invoice_no} for {plate} is {total}. Thank you for visiting {garage}!',
  whatsapp_ready_msg: 'Namaste {name}, your car {plate} is ready for pickup at {garage}.'
};

function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

class GarageDB {
  constructor(SQL, filePath) {
    this.SQL = SQL;
    this.filePath = filePath;
    if (fs.existsSync(filePath)) {
      this.db = new SQL.Database(fs.readFileSync(filePath));
    } else {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      this.db = new SQL.Database();
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  // ---------- low-level helpers ----------
  all(sql, params) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params || []);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally { stmt.free(); }
  }
  get(sql, params) { return this.all(sql, params)[0] || null; }
  run(sql, params) {
    this.db.run(sql, params || []);
    return { lastId: this.get('SELECT last_insert_rowid() AS id').id, changes: this.db.getRowsModified() };
  }
  tx(fn) {
    this.db.exec('BEGIN');
    try { const r = fn(); this.db.exec('COMMIT'); this.persist(); return r; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  persist() {
    const data = this.db.export();
    // export() resets this pragma in sql.js, so turn it back on
    this.db.exec('PRAGMA foreign_keys = ON;');
    const tmp = this.filePath + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, this.filePath);
  }
  close() { this.db.close(); }

  migrate() {
    const v = this.get('PRAGMA user_version').user_version;
    if (v < 1) {
      this.db.exec('BEGIN');
      this.db.exec(SCHEMA_V1);
      const ins = this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
      Object.entries(DEFAULT_SETTINGS).forEach(([k, val]) => ins.run([k, val]));
      ins.free();
      this.db.exec('PRAGMA user_version = ' + SCHEMA_VERSION);
      this.db.exec('COMMIT');
      this.persist();
    }
    // Future versions: if (v < 2) { ... ALTER TABLE ... ; PRAGMA user_version = 2 }
  }

  // ---------- settings ----------
  getSettings() {
    const s = Object.assign({}, DEFAULT_SETTINGS);
    this.all('SELECT key, value FROM settings').forEach(r => { s[r.key] = r.value; });
    return s;
  }
  saveSettings(obj) {
    return this.tx(() => {
      Object.entries(obj || {}).forEach(([k, v]) => {
        this.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, v == null ? '' : String(v)]);
      });
      return this.getSettings();
    });
  }

  // ---------- customers & vehicles ----------
  findVehicleByPlate(plate) {
    const p = C.normalizePlate(plate);
    if (!p) return null;
    return this.get(`SELECT v.*, c.name AS customer_name, c.mobile AS customer_mobile
                     FROM vehicles v JOIN customers c ON c.id = v.customer_id WHERE v.plate = ?`, [p]);
  }
  findCustomerByMobile(mobile) {
    const m = C.normalizeMobile(mobile);
    if (!m) return null;
    return this.get('SELECT * FROM customers WHERE mobile = ? OR alt_mobile = ?', [m, m]);
  }
  getCustomer(id) { return this.get('SELECT * FROM customers WHERE id = ?', [id]); }

  search(text) {
    const q = C.classifySearch(text);
    const base = `SELECT v.id AS vehicle_id, v.plate, v.make, v.model, v.fuel, c.id AS customer_id, c.name, c.mobile,
                    (SELECT MAX(created_at) FROM job_cards j WHERE j.vehicle_id = v.id) AS last_visit
                  FROM vehicles v JOIN customers c ON c.id = v.customer_id`;
    let rows = [];
    if (q.kind === 'empty') return [];
    if (q.kind === 'mobile') rows = this.all(base + ' WHERE c.mobile = ? OR c.alt_mobile = ?', [q.value, q.value]);
    else if (q.kind === 'plate') rows = this.all(base + ' WHERE v.plate LIKE ? ORDER BY v.plate = ? DESC LIMIT 50', ['%' + q.value + '%', q.value]);
    else if (q.kind === 'last4') rows = this.all(base + ' WHERE v.plate LIKE ? OR c.mobile LIKE ? OR c.alt_mobile LIKE ? LIMIT 50', ['%' + q.value, '%' + q.value, '%' + q.value]);
    else rows = this.all(base + ' WHERE c.name LIKE ? OR v.model LIKE ? OR v.make LIKE ? LIMIT 50', ['%' + q.value + '%', '%' + q.value + '%', '%' + q.value + '%']);
    // Customers with a mobile match but no vehicle yet
    if (q.kind === 'mobile' && rows.length === 0) {
      const c = this.findCustomerByMobile(q.value);
      if (c) rows = [{ vehicle_id: null, plate: null, customer_id: c.id, name: c.name, mobile: c.mobile }];
    }
    return rows;
  }

  /** Create or update a customer by mobile number. Returns the customer row. */
  upsertCustomer(data) {
    const mobile = C.normalizeMobile(data.mobile);
    if (!C.isValidMobile(mobile)) throw new Error('Please enter a valid 10-digit mobile number.');
    const existing = data.id ? this.getCustomer(data.id) : this.findCustomerByMobile(mobile);
    const alt = data.alt_mobile ? C.normalizeMobile(data.alt_mobile) : '';
    if (existing) {
      if (existing.mobile !== mobile) {
        const clash = this.get('SELECT id FROM customers WHERE mobile = ? AND id <> ?', [mobile, existing.id]);
        if (clash) throw new Error('Another customer already has this mobile number.');
      }
      this.run(`UPDATE customers SET mobile = ?, alt_mobile = COALESCE(NULLIF(?, ''), alt_mobile),
                name = COALESCE(NULLIF(?, ''), name), address = COALESCE(NULLIF(?, ''), address),
                gstin = COALESCE(NULLIF(?, ''), gstin), notes = COALESCE(NULLIF(?, ''), notes) WHERE id = ?`,
        [mobile, alt, data.name || '', data.address || '', (data.gstin || '').toUpperCase(), data.notes || '', existing.id]);
      return this.getCustomer(existing.id);
    }
    const r = this.run('INSERT INTO customers (mobile, alt_mobile, name, address, gstin, notes) VALUES (?, ?, ?, ?, ?, ?)',
      [mobile, alt || null, data.name || null, data.address || null, (data.gstin || '').toUpperCase() || null, data.notes || null]);
    return this.getCustomer(r.lastId);
  }

  saveCustomer(data) { return this.tx(() => this.upsertCustomer(data)); }

  /** Edit customer fields directly (blank values clear the field). */
  updateCustomer(id, data) {
    return this.tx(() => {
      const mobile = C.normalizeMobile(data.mobile);
      if (!C.isValidMobile(mobile)) throw new Error('Please enter a valid 10-digit mobile number.');
      const clash = this.get('SELECT id FROM customers WHERE mobile = ? AND id <> ?', [mobile, id]);
      if (clash) throw new Error('Another customer already has this mobile number.');
      const alt = data.alt_mobile ? C.normalizeMobile(data.alt_mobile) : null;
      this.run('UPDATE customers SET mobile = ?, alt_mobile = ?, name = ?, address = ?, gstin = ?, notes = ? WHERE id = ?',
        [mobile, alt || null, data.name || null, data.address || null, (data.gstin || '').toUpperCase() || null, data.notes || null, id]);
      return this.getCustomer(id);
    });
  }

  upsertVehicle(data, customerId) {
    const plate = C.normalizePlate(data.plate);
    if (!plate || plate.length < 4) throw new Error('Please enter the number plate.');
    const existing = this.get('SELECT * FROM vehicles WHERE plate = ?', [plate]);
    const year = data.year ? parseInt(data.year, 10) || null : null;
    if (existing) {
      this.run(`UPDATE vehicles SET make = COALESCE(NULLIF(?, ''), make), model = COALESCE(NULLIF(?, ''), model),
                fuel = COALESCE(NULLIF(?, ''), fuel), year = COALESCE(?, year) WHERE id = ?`,
        [data.make || '', data.model || '', data.fuel || '', year, existing.id]);
      if (customerId && existing.customer_id !== customerId) this._transfer(existing.id, existing.customer_id, customerId);
      return this.get('SELECT * FROM vehicles WHERE id = ?', [existing.id]);
    }
    const r = this.run('INSERT INTO vehicles (plate, customer_id, make, model, fuel, year) VALUES (?, ?, ?, ?, ?, ?)',
      [plate, customerId, data.make || null, data.model || null, data.fuel || null, year]);
    return this.get('SELECT * FROM vehicles WHERE id = ?', [r.lastId]);
  }

  updateVehicle(id, data) {
    return this.tx(() => {
      const plate = C.normalizePlate(data.plate);
      if (!plate || plate.length < 4) throw new Error('Please enter the number plate.');
      const clash = this.get('SELECT id FROM vehicles WHERE plate = ? AND id <> ?', [plate, id]);
      if (clash) throw new Error('Another vehicle already has this number plate.');
      this.run('UPDATE vehicles SET plate = ?, make = ?, model = ?, fuel = ?, year = ?, notes = ? WHERE id = ?',
        [plate, data.make || null, data.model || null, data.fuel || null, data.year ? parseInt(data.year, 10) || null : null, data.notes || null, id]);
      return this.get('SELECT * FROM vehicles WHERE id = ?', [id]);
    });
  }

  _transfer(vehicleId, fromId, toId) {
    this.run('UPDATE vehicles SET customer_id = ? WHERE id = ?', [toId, vehicleId]);
    this.run('INSERT INTO vehicle_owner_history (vehicle_id, from_customer_id, to_customer_id) VALUES (?, ?, ?)', [vehicleId, fromId, toId]);
  }

  /** Car sold: move it to another customer (found or created by mobile). History stays with the car. */
  transferVehicle(vehicleId, newOwner) {
    return this.tx(() => {
      const v = this.get('SELECT * FROM vehicles WHERE id = ?', [vehicleId]);
      if (!v) throw new Error('Vehicle not found.');
      const c = this.upsertCustomer(newOwner);
      if (c.id !== v.customer_id) this._transfer(v.id, v.customer_id, c.id);
      return this.get('SELECT * FROM vehicles WHERE id = ?', [vehicleId]);
    });
  }

  /** Everything about one car: owner, other cars of the owner, job cards, bills and balance. */
  getVehicleDetail(vehicleId) {
    const vehicle = this.get('SELECT * FROM vehicles WHERE id = ?', [vehicleId]);
    if (!vehicle) return null;
    const customer = this.getCustomer(vehicle.customer_id);
    return {
      vehicle,
      customer,
      otherVehicles: this.all('SELECT * FROM vehicles WHERE customer_id = ? AND id <> ? ORDER BY plate', [customer.id, vehicleId]),
      jobCards: this.all('SELECT * FROM job_cards WHERE vehicle_id = ? ORDER BY id DESC', [vehicleId]),
      invoices: this.all(`SELECT i.*, (SELECT COALESCE(SUM(amount_paise),0) FROM payments p WHERE p.invoice_id = i.id) AS paid_paise
                          FROM invoices i WHERE i.vehicle_id = ? ORDER BY i.id DESC`, [vehicleId]),
      customerBalancePaise: this.customerBalance(customer.id),
      ownerHistory: this.all(`SELECT h.*, f.name AS from_name, f.mobile AS from_mobile FROM vehicle_owner_history h
                              LEFT JOIN customers f ON f.id = h.from_customer_id WHERE h.vehicle_id = ? ORDER BY h.id DESC`, [vehicleId])
    };
  }

  getCustomerDetail(customerId) {
    const customer = this.getCustomer(customerId);
    if (!customer) return null;
    return {
      customer,
      vehicles: this.all('SELECT * FROM vehicles WHERE customer_id = ? ORDER BY plate', [customerId]),
      balancePaise: this.customerBalance(customerId)
    };
  }

  listCustomers(q) {
    const like = '%' + (q || '') + '%';
    return this.all(`SELECT c.*, (SELECT COUNT(*) FROM vehicles v WHERE v.customer_id = c.id) AS vehicle_count,
                       (SELECT GROUP_CONCAT(plate, ', ') FROM vehicles v WHERE v.customer_id = c.id) AS plates
                     FROM customers c WHERE c.name LIKE ? OR c.mobile LIKE ? OR EXISTS
                       (SELECT 1 FROM vehicles v WHERE v.customer_id = c.id AND v.plate LIKE ?)
                     ORDER BY c.id DESC LIMIT 500`, [like, like, '%' + C.normalizePlate(q || '') + '%']);
  }

  customerBalance(customerId) {
    const r = this.get(`SELECT COALESCE(SUM(i.total_paise - (SELECT COALESCE(SUM(amount_paise),0) FROM payments p WHERE p.invoice_id = i.id)),0) AS bal
                        FROM invoices i WHERE i.customer_id = ? AND i.status = 'Active'`, [customerId]);
    return r ? r.bal : 0;
  }

  // ---------- job cards ----------
  /**
   * Open a job card from the counter. Only plate and mobile are required.
   * Known plate -> uses its owner (mobile can update/transfer). New plate -> creates the car,
   * attaching it to the customer with that mobile (or a new customer).
   */
  createJobCard(data) {
    return this.tx(() => {
      const plate = C.normalizePlate(data.plate);
      if (!plate || plate.length < 4) throw new Error('Please enter the number plate.');
      let vehicle = this.get('SELECT * FROM vehicles WHERE plate = ?', [plate]);
      let customer;
      if (data.mobile) customer = this.upsertCustomer({ mobile: data.mobile, name: data.name, address: data.address, gstin: data.gstin });
      else if (vehicle) customer = this.getCustomer(vehicle.customer_id);
      else throw new Error('New car: please enter the customer’s mobile number.');
      vehicle = this.upsertVehicle({ plate, make: data.make, model: data.model, fuel: data.fuel, year: data.year }, customer.id);

      const next = (this.get('SELECT MAX(job_no) AS m FROM job_cards').m || 0) + 1;
      const r = this.run(`INSERT INTO job_cards (job_no, vehicle_id, customer_id, odometer, fuel_level, complaints, items_in_car, mechanic, promised_at, notes)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [next, vehicle.id, customer.id, data.odometer ? parseInt(data.odometer, 10) || null : null, data.fuel_level || null,
          data.complaints || null, data.items_in_car || null, data.mechanic || null, data.promised_at || null, data.notes || null]);
      return this.getJobCard(r.lastId);
    });
  }

  getJobCard(id) {
    const j = this.get(`SELECT j.*, v.plate, v.make, v.model, v.fuel, v.year, c.name AS customer_name, c.mobile AS customer_mobile,
                          c.address AS customer_address, c.gstin AS customer_gstin,
                          (SELECT id FROM invoices i WHERE i.job_card_id = j.id AND i.status = 'Active' ORDER BY id DESC LIMIT 1) AS invoice_id
                        FROM job_cards j JOIN vehicles v ON v.id = j.vehicle_id JOIN customers c ON c.id = j.customer_id WHERE j.id = ?`, [id]);
    return j;
  }

  updateJobCard(id, data) {
    return this.tx(() => {
      this.run(`UPDATE job_cards SET odometer = ?, fuel_level = ?, complaints = ?, items_in_car = ?, mechanic = ?, promised_at = ?, notes = ? WHERE id = ?`,
        [data.odometer ? parseInt(data.odometer, 10) || null : null, data.fuel_level || null, data.complaints || null,
          data.items_in_car || null, data.mechanic || null, data.promised_at || null, data.notes || null, id]);
      return this.getJobCard(id);
    });
  }

  setJobStatus(id, status) {
    if (!C.JOB_STATUSES.includes(status)) throw new Error('Unknown status: ' + status);
    return this.tx(() => {
      this.run(`UPDATE job_cards SET status = ?, delivered_at = CASE WHEN ? = 'Delivered' THEN datetime('now','localtime') ELSE delivered_at END WHERE id = ?`,
        [status, status, id]);
      return this.getJobCard(id);
    });
  }

  listJobCards(filter) {
    const f = filter || {};
    const where = [];
    const params = [];
    if (f.status === 'active') where.push("j.status NOT IN ('Delivered','Cancelled')");
    else if (f.status) { where.push('j.status = ?'); params.push(f.status); }
    if (f.q) {
      where.push('(v.plate LIKE ? OR c.mobile LIKE ? OR c.name LIKE ?)');
      params.push('%' + C.normalizePlate(f.q) + '%', '%' + f.q + '%', '%' + f.q + '%');
    }
    return this.all(`SELECT j.*, v.plate, v.make, v.model, c.name AS customer_name, c.mobile AS customer_mobile,
                       (SELECT id FROM invoices i WHERE i.job_card_id = j.id AND i.status = 'Active' ORDER BY id DESC LIMIT 1) AS invoice_id
                     FROM job_cards j JOIN vehicles v ON v.id = j.vehicle_id JOIN customers c ON c.id = j.customer_id
                     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY j.id DESC LIMIT ${f.limit ? parseInt(f.limit, 10) : 300}`, params);
  }

  // ---------- invoices ----------
  /**
   * Save a bill. Numbers are consecutive within each financial year and never reused:
   * a wrong bill is cancelled (kept, marked Cancelled), not deleted.
   */
  createInvoice(data) {
    return this.tx(() => {
      const settings = this.getSettings();
      const items = (data.items || []).filter(it => String(it.description || '').trim() && Number(it.qty) > 0);
      if (!items.length) throw new Error('Add at least one part or labour line.');
      let customer, vehicle = null, job = null;
      if (data.job_card_id) {
        job = this.get('SELECT * FROM job_cards WHERE id = ?', [data.job_card_id]);
        if (!job) throw new Error('Job card not found.');
        customer = this.getCustomer(job.customer_id);
        vehicle = this.get('SELECT * FROM vehicles WHERE id = ?', [job.vehicle_id]);
      } else if (data.vehicle_id) {
        vehicle = this.get('SELECT * FROM vehicles WHERE id = ?', [data.vehicle_id]);
        customer = this.getCustomer(vehicle.customer_id);
      } else if (data.customer_id) {
        customer = this.getCustomer(data.customer_id);
      } else if (data.mobile) {
        customer = this.upsertCustomer({ mobile: data.mobile, name: data.customer_name });
      } else throw new Error('Choose a customer for this bill.');

      // Allow name/address/GSTIN to be completed at billing time
      if (data.customer_name || data.customer_address || data.customer_gstin) {
        customer = this.upsertCustomer({ id: customer.id, mobile: customer.mobile, name: data.customer_name,
          address: data.customer_address, gstin: data.customer_gstin });
      }

      const gstEnabled = data.gst_enabled != null ? !!Number(data.gst_enabled) : settings.gst_enabled === '1';
      const interState = !!Number(data.inter_state || 0);
      const calc = C.calcInvoice(items.map(it => ({
        type: it.type === 'labour' ? 'labour' : 'part',
        description: String(it.description).trim(),
        hsnSac: it.hsnSac || it.hsn_sac || '',
        qty: Number(it.qty),
        ratePaise: Math.round(Number(it.ratePaise)),
        discountPaise: Math.round(Number(it.discountPaise || 0)),
        gstRate: Number(it.gstRate || 0)
      })), { gstEnabled, interState });

      const date = data.invoice_date || todayISO();
      const fy = C.financialYear(new Date(date + 'T12:00:00'));
      const seq = (this.get('SELECT MAX(seq) AS m FROM invoices WHERE fy = ?', [fy]).m || 0) + 1;
      const invoiceNo = C.formatInvoiceNo(settings.invoice_prefix, fy, seq);

      const r = this.run(`INSERT INTO invoices (invoice_no, fy, seq, invoice_date, job_card_id, customer_id, vehicle_id,
          customer_name, customer_mobile, customer_address, customer_gstin, plate, odometer, gst_enabled, inter_state,
          gross_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, notes)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [invoiceNo, fy, seq, date, job ? job.id : null, customer.id, vehicle ? vehicle.id : null,
          customer.name || null, customer.mobile, customer.address || null, customer.gstin || null,
          vehicle ? vehicle.plate : null, job ? job.odometer : null, gstEnabled ? 1 : 0, interState ? 1 : 0,
          calc.grossPaise, calc.discountPaise, calc.taxablePaise, calc.cgstPaise, calc.sgstPaise, calc.igstPaise,
          calc.roundOffPaise, calc.totalPaise, data.notes || null]);
      const invoiceId = r.lastId;
      calc.lines.forEach((l, i) => {
        this.run(`INSERT INTO invoice_items (invoice_id, line_no, type, description, hsn_sac, qty, rate_paise, discount_paise, gst_rate,
                    taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [invoiceId, i + 1, l.type, l.description, l.hsnSac || null, l.qty, l.ratePaise, l.discountPaise, l.gstRate,
            l.taxablePaise, l.cgstPaise, l.sgstPaise, l.igstPaise, l.totalPaise]);
      });

      // Payment taken at the counter together with the bill
      const paid = Math.round(Number(data.paid_now_paise || 0));
      if (paid > 0) {
        this.run('INSERT INTO payments (invoice_id, customer_id, paid_on, amount_paise, mode, note) VALUES (?,?,?,?,?,?)',
          [invoiceId, customer.id, date, Math.min(paid, calc.totalPaise), data.paid_mode || 'Cash', null]);
      }
      if (job && !['Delivered', 'Cancelled'].includes(job.status) && data.mark_delivered) {
        this.run("UPDATE job_cards SET status = 'Delivered', delivered_at = datetime('now','localtime') WHERE id = ?", [job.id]);
      }
      return this.getInvoice(invoiceId);
    });
  }

  getInvoice(id) {
    const inv = this.get('SELECT * FROM invoices WHERE id = ?', [id]);
    if (!inv) return null;
    inv.items = this.all('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY line_no', [id]);
    inv.payments = this.all('SELECT * FROM payments WHERE invoice_id = ? ORDER BY id', [id]);
    inv.paid_paise = inv.payments.reduce((a, p) => a + p.amount_paise, 0);
    inv.balance_paise = inv.status === 'Active' ? inv.total_paise - inv.paid_paise : 0;
    if (inv.job_card_id) inv.job_no = (this.get('SELECT job_no FROM job_cards WHERE id = ?', [inv.job_card_id]) || {}).job_no;
    return inv;
  }

  listInvoices(filter) {
    const f = filter || {};
    const where = [], params = [];
    if (f.from) { where.push('i.invoice_date >= ?'); params.push(f.from); }
    if (f.to) { where.push('i.invoice_date <= ?'); params.push(f.to); }
    if (f.q) {
      where.push('(i.invoice_no LIKE ? OR i.plate LIKE ? OR i.customer_mobile LIKE ? OR i.customer_name LIKE ?)');
      params.push('%' + f.q + '%', '%' + C.normalizePlate(f.q) + '%', '%' + f.q + '%', '%' + f.q + '%');
    }
    if (f.customer_id) { where.push('i.customer_id = ?'); params.push(f.customer_id); }
    if (f.unpaid) where.push("i.status = 'Active' AND i.total_paise > (SELECT COALESCE(SUM(amount_paise),0) FROM payments p WHERE p.invoice_id = i.id)");
    return this.all(`SELECT i.*, (SELECT COALESCE(SUM(amount_paise),0) FROM payments p WHERE p.invoice_id = i.id) AS paid_paise
                     FROM invoices i ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                     ORDER BY i.invoice_date DESC, i.id DESC LIMIT 1000`, params);
  }

  cancelInvoice(id, reason) {
    return this.tx(() => {
      const inv = this.get('SELECT * FROM invoices WHERE id = ?', [id]);
      if (!inv) throw new Error('Bill not found.');
      if (inv.status === 'Cancelled') throw new Error('This bill is already cancelled.');
      if (!String(reason || '').trim()) throw new Error('Please give a reason for cancelling.');
      this.run("UPDATE invoices SET status = 'Cancelled', cancel_reason = ?, cancelled_at = datetime('now','localtime') WHERE id = ?", [reason, id]);
      return this.getInvoice(id);
    });
  }

  // ---------- payments ----------
  addPayment(data) {
    return this.tx(() => {
      const inv = this.getInvoice(data.invoice_id);
      if (!inv) throw new Error('Bill not found.');
      if (inv.status !== 'Active') throw new Error('Cannot take payment on a cancelled bill.');
      const amt = Math.round(Number(data.amount_paise));
      if (!(amt > 0)) throw new Error('Enter an amount.');
      if (amt > inv.balance_paise) throw new Error('Amount is more than the balance due (' + C.formatINR(inv.balance_paise) + ').');
      this.run('INSERT INTO payments (invoice_id, customer_id, paid_on, amount_paise, mode, note) VALUES (?,?,?,?,?,?)',
        [inv.id, inv.customer_id, data.paid_on || todayISO(), amt, data.mode || 'Cash', data.note || null]);
      return this.getInvoice(inv.id);
    });
  }

  deletePayment(paymentId) {
    return this.tx(() => {
      const p = this.get('SELECT * FROM payments WHERE id = ?', [paymentId]);
      if (!p) throw new Error('Payment not found.');
      this.run('DELETE FROM payments WHERE id = ?', [paymentId]);
      return this.getInvoice(p.invoice_id);
    });
  }

  outstanding() {
    return this.all(`SELECT c.id AS customer_id, c.name, c.mobile, COUNT(i.id) AS bills,
                       SUM(i.total_paise - (SELECT COALESCE(SUM(amount_paise),0) FROM payments p WHERE p.invoice_id = i.id)) AS balance_paise,
                       MIN(i.invoice_date) AS oldest
                     FROM invoices i JOIN customers c ON c.id = i.customer_id
                     WHERE i.status = 'Active' AND i.total_paise > (SELECT COALESCE(SUM(amount_paise),0) FROM payments p WHERE p.invoice_id = i.id)
                     GROUP BY c.id ORDER BY balance_paise DESC`);
  }

  // ---------- home screen numbers ----------
  dashboard(date) {
    const d = date || todayISO();
    const jobs = this.all("SELECT status, COUNT(*) AS n FROM job_cards WHERE status NOT IN ('Delivered','Cancelled') GROUP BY status");
    const billed = this.get("SELECT COUNT(*) AS n, COALESCE(SUM(total_paise),0) AS t FROM invoices WHERE invoice_date = ? AND status = 'Active'", [d]);
    const collected = this.all(`SELECT p.mode, COALESCE(SUM(p.amount_paise),0) AS t FROM payments p JOIN invoices i ON i.id = p.invoice_id
                                WHERE p.paid_on = ? AND i.status = 'Active' GROUP BY p.mode`, [d]);
    const out = this.get(`SELECT COALESCE(SUM(i.total_paise - (SELECT COALESCE(SUM(amount_paise),0) FROM payments p WHERE p.invoice_id = i.id)),0) AS t
                          FROM invoices i WHERE i.status = 'Active'`);
    const month = d.slice(0, 7);
    const monthBilled = this.get("SELECT COALESCE(SUM(total_paise),0) AS t FROM invoices WHERE substr(invoice_date,1,7) = ? AND status = 'Active'", [month]);
    return {
      date: d,
      jobsByStatus: jobs,
      openJobs: jobs.reduce((a, r) => a + r.n, 0),
      billedCount: billed.n,
      billedPaise: billed.t,
      collected,
      collectedPaise: collected.reduce((a, r) => a + r.t, 0),
      outstandingPaise: out.t,
      monthBilledPaise: monthBilled.t
    };
  }
}

let SQLPromise = null;
function loadSQL() {
  if (!SQLPromise) {
    const wasmDir = path.dirname(require.resolve('sql.js/dist/sql-wasm.wasm'));
    SQLPromise = initSqlJs({ locateFile: f => path.join(wasmDir, f) });
  }
  return SQLPromise;
}

async function openDatabase(filePath) {
  const SQL = await loadSQL();
  return new GarageDB(SQL, filePath);
}

/** Check a file is a garage database before restoring it. */
async function isGarageDatabase(filePath) {
  try {
    const SQL = await loadSQL();
    const db = new SQL.Database(fs.readFileSync(filePath));
    const t = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('customers','vehicles','invoices')");
    db.close();
    return t.length && t[0].values.length === 3;
  } catch (e) { return false; }
}

module.exports = { openDatabase, isGarageDatabase, todayISO, DEFAULT_SETTINGS };
