'use strict';
// Local storage: settings, the watch-later / favourites library, and the
// Google credentials + tokens (encrypted with the macOS keychain when possible).
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const VIDEO_ID = /^[\w-]{11}$/;
const LISTS = ['favourites', 'watchLater'];

const file = (name) => path.join(app.getPath('userData'), name);
const ensureDir = () => fs.mkdirSync(app.getPath('userData'), { recursive: true });

function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeAtomic(name, data, mode) {
  ensureDir();
  const tmp = `${file(name)}.tmp`;
  fs.writeFileSync(tmp, data, mode ? { mode } : undefined);
  fs.renameSync(tmp, file(name));
}

/* ----------------------------------------------------------------- settings */

let settings = { dark: true, bounds: { width: 1280, height: 800 } };
let library = { favourites: [], watchLater: [] };
let secrets = null;

function cleanVideo(v) {
  if (!v || !VIDEO_ID.test(String(v.id))) return null;
  return {
    id: v.id,
    title: String(v.title || v.id).slice(0, 300),
    channel: String(v.channel || '').slice(0, 120),
    added: Number(v.added) || Date.now(),
  };
}

function load() {
  settings = { ...settings, ...readJson('settings.json', {}) };
  const raw = readJson('library.json', {});
  for (const list of LISTS) {
    library[list] = (Array.isArray(raw[list]) ? raw[list] : []).map(cleanVideo).filter(Boolean);
  }
}

const getSettings = () => settings;
const saveSettings = () => writeAtomic('settings.json', JSON.stringify(settings, null, 2));
const getLibrary = () => library;
const saveLibrary = () => writeAtomic('library.json', JSON.stringify(library, null, 2));

function toggle(list, video) {
  if (!LISTS.includes(list)) return library;
  const v = cleanVideo(video);
  if (!v) return library;
  const arr = library[list];
  const i = arr.findIndex((x) => x.id === v.id);
  if (i >= 0) arr.splice(i, 1);
  else arr.unshift({ ...v, added: Date.now() });
  saveLibrary();
  return library;
}

function remove(list, id) {
  if (!LISTS.includes(list)) return library;
  library[list] = library[list].filter((x) => x.id !== id);
  saveLibrary();
  return library;
}

/* ------------------------------------------------------------------ secrets */

function readSecretsFromDisk() {
  try {
    if (safeStorage.isEncryptionAvailable() && fs.existsSync(file('auth.bin'))) {
      return JSON.parse(safeStorage.decryptString(fs.readFileSync(file('auth.bin'))));
    }
  } catch {
    /* fall through to the plain file */
  }
  return readJson('auth.json', {});
}

function writeSecretsToDisk(obj) {
  if (safeStorage.isEncryptionAvailable()) {
    writeAtomic('auth.bin', safeStorage.encryptString(JSON.stringify(obj)), 0o600);
    fs.rmSync(file('auth.json'), { force: true });
  } else {
    writeAtomic('auth.json', JSON.stringify(obj), 0o600);
  }
}

function getSecrets() {
  if (!secrets) secrets = readSecretsFromDisk();
  return secrets;
}

function setSecrets(patch) {
  secrets = { ...getSecrets(), ...patch };
  writeSecretsToDisk(secrets);
}

function clearTokens() {
  setSecrets({ tokens: null });
}

function clearSecrets() {
  secrets = {};
  fs.rmSync(file('auth.bin'), { force: true });
  fs.rmSync(file('auth.json'), { force: true });
}

module.exports = {
  load,
  getSettings,
  saveSettings,
  getLibrary,
  toggle,
  remove,
  getSecrets,
  setSecrets,
  clearTokens,
  clearSecrets,
};
