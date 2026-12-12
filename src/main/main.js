'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { openDatabase, isGarageDatabase } = require('./db');
const { backupNow, listBackups } = require('./backup');
const C = require('../shared/core');

// Keep data in a predictable place: %APPDATA%\GarageSoftware on Windows.
// GARAGE_DATA_DIR overrides it (used for testing and portable installs).
const DATA_DIR = process.env.GARAGE_DATA_DIR || path.join(app.getPath('appData'), 'GarageSoftware');
const DB_FILE = path.join(DATA_DIR, 'garage.db');
const LOCAL_BACKUPS = path.join(DATA_DIR, 'backups');
const BILLS_DIR = path.join(app.getPath('documents'), 'Garage Bills');

let db = null;
let mainWindow = null;

function runBackup(label) {
  const s = db.getSettings();
  const r = backupNow(DB_FILE, LOCAL_BACKUPS, s.backup_folder || null, label);
  db.saveSettings({ last_backup_at: new Date().toISOString() });
  return r;
}

function autoBackupIfDue() {
  const last = db.getSettings().last_backup_at;
  const hours = last ? (Date.now() - new Date(last).getTime()) / 36e5 : Infinity;
  if (hours >= 12) {
    try { runBackup('auto'); } catch (e) { console.error('Auto backup failed', e); }
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'Garage Software',
    backgroundColor: '#f4f6f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // Open external links (WhatsApp) in the default browser / WhatsApp app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/wa\.me\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

/** Render a printable document (invoice / job card) in a hidden window. */
async function withPrintWindow(kind, id, fn) {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  try {
    await win.loadFile(path.join(__dirname, '..', 'renderer', 'print.html'), { query: { kind, id: String(id) } });
    // wait until print.js signals it has finished drawing
    await win.webContents.executeJavaScript('window.__ready || new Promise(r => window.addEventListener("print-ready", () => r(true), { once: true }))');
    return await fn(win);
  } finally {
    if (!win.isDestroyed()) win.close();
  }
}

function safeName(s) { return String(s).replace(/[^A-Za-z0-9-]+/g, '-'); }

async function savePdf(kind, id) {
  let name;
  if (kind === 'invoice') name = 'Bill-' + safeName(db.getInvoice(id).invoice_no) + '.pdf';
  else name = 'JobCard-' + db.getJobCard(id).job_no + '.pdf';
  fs.mkdirSync(BILLS_DIR, { recursive: true });
  const file = path.join(BILLS_DIR, name);
  await withPrintWindow(kind, id, async win => {
    const pdf = await win.webContents.printToPDF({ pageSize: kind === 'jobcard' ? 'A5' : 'A4', printBackground: true, margins: { marginType: 'none' } });
    fs.writeFileSync(file, pdf);
  });
  return file;
}

function fillTemplate(tpl, vals) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vals[k] != null ? vals[k] : ''));
}

function registerIpc() {
  // Database calls the screens are allowed to make
  const dbMethods = ['getSettings', 'saveSettings', 'search', 'findVehicleByPlate', 'findCustomerByMobile', 'getCustomer',
    'saveCustomer', 'updateCustomer', 'updateVehicle', 'transferVehicle', 'getVehicleDetail', 'getCustomerDetail', 'listCustomers',
    'createJobCard', 'getJobCard', 'updateJobCard', 'setJobStatus', 'listJobCards',
    'createInvoice', 'getInvoice', 'listInvoices', 'cancelInvoice',
    'addPayment', 'deletePayment', 'outstanding', 'dashboard'];
  ipcMain.handle('db', async (_e, method, args) => {
    if (!dbMethods.includes(method)) throw new Error('Not allowed: ' + method);
    return db[method].apply(db, args || []);
  });

  ipcMain.handle('print', async (_e, kind, id) => {
    await withPrintWindow(kind, id, win => new Promise((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (ok, reason) => resolve({ ok, reason }));
    }));
    return true;
  });

  ipcMain.handle('pdf', async (_e, kind, id) => {
    const file = await savePdf(kind, id);
    shell.showItemInFolder(file);
    return file;
  });

  ipcMain.handle('whatsapp', async (_e, kind, id) => {
    const s = db.getSettings();
    let mobile, text, file = null;
    if (kind === 'invoice') {
      const inv = db.getInvoice(id);
      file = await savePdf('invoice', id);
      mobile = inv.customer_mobile;
      text = fillTemplate(s.whatsapp_invoice_msg, {
        name: inv.customer_name || 'Sir/Madam', invoice_no: inv.invoice_no, plate: C.formatPlate(inv.plate || ''),
        total: C.formatINR(inv.total_paise), balance: C.formatINR(inv.balance_paise), garage: s.garage_name
      });
      shell.showItemInFolder(file); // so the PDF can be dragged into the chat
    } else if (kind === 'ready') {
      const j = db.getJobCard(id);
      mobile = j.customer_mobile;
      text = fillTemplate(s.whatsapp_ready_msg, { name: j.customer_name || 'Sir/Madam', plate: C.formatPlate(j.plate), garage: s.garage_name });
    } else throw new Error('Unknown message type');
    await shell.openExternal(C.whatsappLink(mobile, text));
    return { file };
  });

  ipcMain.handle('backup:now', async () => runBackup('manual'));
  ipcMain.handle('backup:list', async () => listBackups(LOCAL_BACKUPS, db.getSettings().backup_folder || null));
  ipcMain.handle('backup:chooseFolder', async () => {
    const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose backup folder (e.g. your Google Drive folder)', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    db.saveSettings({ backup_folder: r.filePaths[0] });
    return r.filePaths[0];
  });
  ipcMain.handle('backup:restore', async (_e, file) => {
    let chosen = file;
    if (!chosen) {
      const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose a backup to restore', filters: [{ name: 'Garage backup', extensions: ['db'] }], properties: ['openFile'] });
      if (r.canceled || !r.filePaths[0]) return { restored: false };
      chosen = r.filePaths[0];
    }
    if (!(await isGarageDatabase(chosen))) throw new Error('That file is not a Garage Software backup.');
    const confirm = await dialog.showMessageBox(mainWindow, {
      type: 'warning', buttons: ['Restore', 'Cancel'], defaultId: 1, cancelId: 1,
      message: 'Replace all current data with this backup?',
      detail: path.basename(chosen) + '\n\nA backup of the current data is made first, so this can be undone.'
    });
    if (confirm.response !== 0) return { restored: false };
    runBackup('before-restore');
    db.close();
    fs.copyFileSync(chosen, DB_FILE);
    db = await openDatabase(DB_FILE);
    return { restored: true };
  });

  ipcMain.handle('app:info', async () => ({
    version: app.getVersion(), dataFile: DB_FILE, backupsDir: LOCAL_BACKUPS, billsDir: BILLS_DIR
  }));
  ipcMain.handle('app:openFolder', async (_e, which) => {
    const dir = which === 'bills' ? BILLS_DIR : which === 'backups' ? LOCAL_BACKUPS : DATA_DIR;
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  });
}

// Only one copy of the app at a time (two copies could overwrite each other's data)
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });

  app.whenReady().then(async () => {
    db = await openDatabase(DB_FILE);
    registerIpc();
    autoBackupIfDue();
    setInterval(autoBackupIfDue, 60 * 60 * 1000);
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'File', submenu: [{ role: 'quit', label: 'Exit' }] },
      { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] }
    ]));
    createWindow();
  });

  let backedUpOnQuit = false;
  app.on('before-quit', () => {
    if (db && !backedUpOnQuit) {
      backedUpOnQuit = true;
      try { runBackup('exit'); } catch (e) { console.error('Exit backup failed', e); }
    }
  });
  app.on('window-all-closed', () => app.quit());
}

// Automated UI check (developers only): GARAGE_E2E=path/to/script.js npm start
if (process.env.GARAGE_E2E) {
  app.whenReady().then(() => setTimeout(() => {
    require(path.resolve(process.env.GARAGE_E2E))({ app, getWindow: () => mainWindow, getDb: () => db });
  }, 500));
}
