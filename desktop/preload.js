'use strict';

/*
 * The only things the page can ask the desktop app to do. The page never gets
 * Node, the file system or Electron itself, just these calls and one event.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ideaboardDesktop', Object.freeze({
  platform: process.platform,
  getSettings: () => ipcRenderer.invoke('ib:get-settings'),
  setShortcut: (accelerator) => ipcRenderer.invoke('ib:set-shortcut', String(accelerator)),
  resetShortcut: () => ipcRenderer.invoke('ib:reset-shortcut'),
  setCloseToTray: (on) => ipcRenderer.invoke('ib:set-close-to-tray', on === true),
  checkUpdates: (force) => ipcRenderer.invoke('ib:check-updates', force === true),
  setUpdateCheck: (on) => ipcRenderer.invoke('ib:set-update-check', on === true),
  setOpenAtLogin: (on) => ipcRenderer.invoke('ib:set-open-at-login', on === true),
  notify: (title, body) => ipcRenderer.invoke('ib:notify', String(title), String(body)),
  backupDue: () => ipcRenderer.invoke('ib:backup-due'),
  saveBackup: (text) => ipcRenderer.invoke('ib:save-backup', String(text)),
  openBackups: () => ipcRenderer.invoke('ib:open-backups'),
  onQuickNote: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ib:quick-note', () => callback());
  },
}));
