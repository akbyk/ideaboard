'use strict';

/*
 * The only things the page can ask the desktop app to do. The page never gets
 * Node, the file system or Electron itself, just these four calls and one event.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ideaboardDesktop', Object.freeze({
  platform: process.platform,
  getSettings: () => ipcRenderer.invoke('ib:get-settings'),
  setShortcut: (accelerator) => ipcRenderer.invoke('ib:set-shortcut', String(accelerator)),
  resetShortcut: () => ipcRenderer.invoke('ib:reset-shortcut'),
  onQuickNote: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ib:quick-note', () => callback());
  },
}));
