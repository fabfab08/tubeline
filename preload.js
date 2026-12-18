'use strict';
// Preload for the two local UI views (toolbar and library panel).
// The YouTube view itself has no preload and no Node access.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tube', {
  platform: process.platform,
  ready: () => ipcRenderer.send('ready'),
  action: (name, arg) => ipcRenderer.send('action', name, arg),
  switchProfile: (id) => ipcRenderer.send('profile:switch', id),
  addProfile: (name) => ipcRenderer.send('profile:add', name),
  renameProfile: (id, name) => ipcRenderer.send('profile:rename', id, name),
  deleteProfile: (id) => ipcRenderer.send('profile:delete', id),
  openInChrome: (id) => ipcRenderer.send('profile:chrome', id),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  onLibrary: (cb) => ipcRenderer.on('library', (_e, l) => cb(l)),
  onProfiles: (cb) => ipcRenderer.on('profiles', (_e, p) => cb(p)),
  onTab: (cb) => ipcRenderer.on('tab', (_e, t) => cb(t)),
  onFullscreen: (cb) => ipcRenderer.on('fullscreen', (_e, f) => cb(f)),
});
