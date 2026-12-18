'use strict';
// Local storage: settings, the list of profiles, and each profile's own
// watch-later / favourites library. Everything lives in the app's user data folder.
const { app } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VIDEO_ID = /^[\w-]{11}$/;
const PROFILE_ID = /^[a-z0-9]{1,16}$/;
const LISTS = ['favourites', 'watchLater'];

const file = (name) => path.join(app.getPath('userData'), name);

function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeAtomic(name, data) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const tmp = `${file(name)}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file(name));
}

let settings = {
  dark: true,
  zoom: 0,
  bounds: { width: 1280, height: 800 },
  profiles: [{ id: 'default', name: 'Default' }],
  activeProfile: 'default',
};
const libraries = new Map();

// The Default profile keeps using the original file names so earlier versions' data carries over.
const libFile = (id) => (id === 'default' ? 'library.json' : `library-${id}.json`);

function cleanName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);
}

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
  const seen = new Set();
  const profiles = [];
  for (const p of Array.isArray(settings.profiles) ? settings.profiles : []) {
    const name = cleanName(p?.name);
    if (!p || !PROFILE_ID.test(String(p.id)) || !name || seen.has(p.id)) continue;
    seen.add(p.id);
    profiles.push({ id: p.id, name });
  }
  if (!seen.has('default')) profiles.unshift({ id: 'default', name: 'Default' });
  settings.profiles = profiles;
  if (!profiles.some((p) => p.id === settings.activeProfile)) settings.activeProfile = 'default';
}

const getSettings = () => settings;
const saveSettings = () => writeAtomic('settings.json', JSON.stringify(settings, null, 2));

/* ----------------------------------------------------------------- profiles */

const getProfiles = () => settings.profiles;
const getProfile = (id) => settings.profiles.find((p) => p.id === id);

function addProfile(name) {
  const clean = cleanName(name);
  if (!clean) return null;
  const profile = { id: `p${crypto.randomBytes(4).toString('hex')}`, name: clean };
  settings.profiles.push(profile);
  saveSettings();
  return profile;
}

function renameProfile(id, name) {
  const p = getProfile(id);
  const clean = cleanName(name);
  if (!p || !clean) return false;
  p.name = clean;
  saveSettings();
  return true;
}

function removeProfile(id) {
  if (id === 'default' || !getProfile(id)) return false;
  settings.profiles = settings.profiles.filter((p) => p.id !== id);
  if (settings.activeProfile === id) settings.activeProfile = 'default';
  libraries.delete(id);
  fs.rmSync(file(libFile(id)), { force: true });
  saveSettings();
  return true;
}

function setActive(id) {
  if (!getProfile(id)) return false;
  settings.activeProfile = id;
  saveSettings();
  return true;
}

/* ------------------------------------------------------------------ library */

function getLibrary(profileId) {
  if (!libraries.has(profileId)) {
    const raw = readJson(libFile(profileId), {});
    const lib = {};
    for (const list of LISTS) {
      lib[list] = (Array.isArray(raw[list]) ? raw[list] : []).map(cleanVideo).filter(Boolean);
    }
    libraries.set(profileId, lib);
  }
  return libraries.get(profileId);
}

const saveLibrary = (profileId) =>
  writeAtomic(libFile(profileId), JSON.stringify(getLibrary(profileId), null, 2));

const has = (profileId, list, id) => LISTS.includes(list) && getLibrary(profileId)[list].some((x) => x.id === id);

function toggle(profileId, list, video) {
  const lib = getLibrary(profileId);
  const v = cleanVideo(video);
  if (!LISTS.includes(list) || !v) return lib;
  const arr = lib[list];
  const i = arr.findIndex((x) => x.id === v.id);
  if (i >= 0) arr.splice(i, 1);
  else arr.unshift({ ...v, added: Date.now() });
  saveLibrary(profileId);
  return lib;
}

function remove(profileId, list, id) {
  const lib = getLibrary(profileId);
  if (!LISTS.includes(list)) return lib;
  lib[list] = lib[list].filter((x) => x.id !== id);
  saveLibrary(profileId);
  return lib;
}

module.exports = {
  VIDEO_ID,
  load,
  getSettings,
  saveSettings,
  getProfiles,
  getProfile,
  addProfile,
  renameProfile,
  removeProfile,
  setActive,
  getLibrary,
  has,
  toggle,
  remove,
};
