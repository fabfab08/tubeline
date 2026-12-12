'use strict';
// Preload for the two local UI views (toolbar and library panel).
// The YouTube view itself has no preload and no Node access.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tube', {
  platform: process.platform,
  ready: () => ipcRenderer.send('ready'),
  action: (name, arg) => ipcRenderer.send('action', name, arg),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  onLibrary: (cb) => ipcRenderer.on('library', (_e, l) => cb(l)),
  onFullscreen: (cb) => ipcRenderer.on('fullscreen', (_e, f) => cb(f)),
});
