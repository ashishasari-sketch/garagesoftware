'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Turn "Error invoking remote method 'db': Error: Please enter..." into "Please enter..."
function clean(p) {
  return p.catch(e => {
    const msg = String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    throw new Error(msg);
  });
}

contextBridge.exposeInMainWorld('api', {
  db: (method, ...args) => clean(ipcRenderer.invoke('db', method, args)),
  print: (kind, id) => clean(ipcRenderer.invoke('print', kind, id)),
  pdf: (kind, id) => clean(ipcRenderer.invoke('pdf', kind, id)),
  whatsapp: (kind, id) => clean(ipcRenderer.invoke('whatsapp', kind, id)),
  backupNow: () => clean(ipcRenderer.invoke('backup:now')),
  listBackups: () => clean(ipcRenderer.invoke('backup:list')),
  chooseBackupFolder: () => clean(ipcRenderer.invoke('backup:chooseFolder')),
  restoreBackup: (file) => clean(ipcRenderer.invoke('backup:restore', file)),
  appInfo: () => clean(ipcRenderer.invoke('app:info')),
  openFolder: (which) => clean(ipcRenderer.invoke('app:openFolder', which))
});
