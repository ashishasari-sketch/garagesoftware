/*
 * Backups: a copy of the database file goes to
 *   1. the app's own backups folder (always), and
 *   2. the folder chosen in Settings (for example a Google Drive folder synced by
 *      Google Drive for desktop, or a pen drive) when it is set and reachable.
 * The newest KEEP copies are kept in each place.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const KEEP = 30;

function stamp(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function prune(dir) {
  const files = fs.readdirSync(dir).filter(f => /^garage-backup-.*\.db$/.test(f)).sort();
  while (files.length > KEEP) {
    const f = files.shift();
    try { fs.unlinkSync(path.join(dir, f)); } catch (e) { /* ignore */ }
  }
}

/**
 * Copy the database file. Returns { local, external, externalError }.
 */
function backupNow(dbFile, localDir, externalDir, label) {
  const name = 'garage-backup-' + stamp(new Date()) + (label ? '-' + label : '') + '.db';
  fs.mkdirSync(localDir, { recursive: true });
  const local = path.join(localDir, name);
  fs.copyFileSync(dbFile, local);
  prune(localDir);
  const result = { local, external: null, externalError: null };
  if (externalDir) {
    try {
      if (!fs.existsSync(externalDir)) throw new Error('Folder not found: ' + externalDir);
      const ext = path.join(externalDir, name);
      fs.copyFileSync(dbFile, ext);
      prune(externalDir);
      result.external = ext;
    } catch (e) {
      result.externalError = e.message;
    }
  }
  return result;
}

function listBackups(localDir, externalDir) {
  const out = [];
  [localDir, externalDir].filter(Boolean).forEach(dir => {
    try {
      fs.readdirSync(dir).filter(f => /^garage-backup-.*\.db$/.test(f)).forEach(f => {
        const full = path.join(dir, f);
        const st = fs.statSync(full);
        out.push({ file: full, name: f, folder: dir, size: st.size, mtime: st.mtime.toISOString() });
      });
    } catch (e) { /* folder missing */ }
  });
  return out.sort((a, b) => b.mtime.localeCompare(a.mtime));
}

module.exports = { backupNow, listBackups };
