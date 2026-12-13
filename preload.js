'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('tube', {
  init: () => call('init'),
  saveCredentials: (c) => call('creds:save', c),
  clearCredentials: () => call('creds:clear'),
  signIn: () => call('auth:signin'),
  cancelSignIn: () => call('auth:cancel'),
  signOut: () => call('auth:signout'),
  api: (name, args) => call('api', name, args),
  toggleItem: (list, video) => call('lib:toggle', list, video),
  removeItem: (list, id) => call('lib:remove', list, id),
  pip: () => call('pip'),
  openExternal: (url) => call('external', url),
  toggleTheme: () => call('theme:toggle'),
  onCommand: (cb) => ipcRenderer.on('command', (_e, name) => cb(name)),
});
