'use strict';
const {
  app, BrowserWindow, WebContentsView, Menu, ipcMain, shell, session, nativeTheme,
} = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('Tubeline');

const HOME_URL = 'https://www.youtube.com/';
const TOOLBAR_H = 48;
const PANEL_W = 380;
const PARTITION = 'persist:youtube';
const isMac = process.platform === 'darwin';

const YT_HOST = /(^|\.)(youtube\.com|youtu\.be)$/;
// Hosts YouTube may redirect to for the cookie consent page and Google sign-in.
const AUTH_HOST = /(^|\.)(google\.[a-z]{2,3}(\.[a-z]{2})?|youtube-nocookie\.com)$/;
const SIGN_IN_URL =
  'https://accounts.google.com/ServiceLogin?service=youtube&continue=' +
  encodeURIComponent('https://www.youtube.com/');
const VIDEO_ID = /^[\w-]{11}$/;
const LISTS = ['favourites', 'watchLater'];

let win = null;
let toolbar = null;
let panel = null;
let yt = null;
let panelOpen = false;
let htmlFullscreen = false;
let windowWasFullscreen = false;

/* ------------------------------------------------------------------ storage */

const filePath = (name) => path.join(app.getPath('userData'), name);

function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath(name), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(name, data) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const tmp = `${filePath(name)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath(name));
}

let settings = { dark: true, zoom: 0, bounds: { width: 1280, height: 800 } };
let library = { favourites: [], watchLater: [] };

function loadStores() {
  settings = { ...settings, ...readJson('settings.json', {}) };
  const raw = readJson('library.json', {});
  for (const list of LISTS) {
    library[list] = (Array.isArray(raw[list]) ? raw[list] : [])
      .filter((x) => x && VIDEO_ID.test(x.id))
      .map((x) => ({ id: x.id, title: String(x.title || x.id).slice(0, 300), added: Number(x.added) || 0 }));
  }
}

const saveSettings = () => writeJson('settings.json', settings);
const saveLibrary = () => writeJson('library.json', library);

/* ------------------------------------------------------------------ helpers */

function parseUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' || x.protocol === 'http:' ? x : null;
  } catch {
    return null;
  }
}

function videoId(u) {
  const x = parseUrl(u);
  if (!x) return null;
  const host = x.hostname.replace(/^(www|m)\./, '');
  let id = null;
  if (host === 'youtube.com') {
    if (x.pathname === '/watch') id = x.searchParams.get('v');
    else {
      const m = x.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/);
      if (m) id = m[1];
    }
  } else if (host === 'youtu.be') {
    id = x.pathname.slice(1, 12);
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

const cleanTitle = (t) =>
  String(t || '').replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '').trim();

function allowedInView(u) {
  const x = parseUrl(u);
  return !!x && x.protocol === 'https:' && (YT_HOST.test(x.hostname) || AUTH_HOST.test(x.hostname));
}

function openExternal(u) {
  const x = parseUrl(u);
  if (x) shell.openExternal(x.toString());
}

const alive = () => win && !win.isDestroyed() && yt && !yt.webContents.isDestroyed();

/* -------------------------------------------------------------------- theme */

async function applyTheme() {
  nativeTheme.themeSource = settings.dark ? 'dark' : 'light';
  // YouTube stores its theme in the PREF cookie (f6=400 is dark).
  const ses = session.fromPartition(PARTITION);
  const url = 'https://www.youtube.com';
  const [existing] = await ses.cookies.get({ url, name: 'PREF' });
  const params = new URLSearchParams(existing ? existing.value : '');
  if (settings.dark) params.set('f6', '400');
  else params.delete('f6');
  await ses.cookies.set({
    url,
    domain: '.youtube.com',
    path: '/',
    name: 'PREF',
    value: params.toString(),
    secure: true,
    expirationDate: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365 * 2,
  });
}

async function toggleDark() {
  settings.dark = !settings.dark;
  saveSettings();
  await applyTheme();
  if (alive()) yt.webContents.reload();
}

/* ------------------------------------------------------------------- layout */

function layout() {
  if (!alive()) return;
  const [w, h] = win.getContentSize();
  if (htmlFullscreen) {
    toolbar.setVisible(false);
    panel.setVisible(false);
    yt.setBounds({ x: 0, y: 0, width: w, height: h });
    return;
  }
  const pw = panelOpen ? PANEL_W : 0;
  toolbar.setVisible(true);
  toolbar.setBounds({ x: 0, y: 0, width: w, height: TOOLBAR_H });
  yt.setBounds({ x: 0, y: TOOLBAR_H, width: Math.max(0, w - pw), height: Math.max(0, h - TOOLBAR_H) });
  panel.setBounds({ x: w - PANEL_W, y: TOOLBAR_H, width: PANEL_W, height: Math.max(0, h - TOOLBAR_H) });
  panel.setVisible(panelOpen);
}

function setPanel(open) {
  if (!alive()) return;
  panelOpen = open;
  layout();
  if (open) panel.webContents.focus();
  else yt.webContents.focus();
  sendState();
}

/* -------------------------------------------------------------------- state */

function sendState() {
  if (!alive()) return;
  const wc = yt.webContents;
  const id = videoId(wc.getURL());
  const state = {
    canBack: wc.navigationHistory.canGoBack(),
    canForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    isVideo: !!id,
    inFav: !!id && library.favourites.some((x) => x.id === id),
    inLater: !!id && library.watchLater.some((x) => x.id === id),
    panelOpen,
    title: cleanTitle(wc.getTitle()),
  };
  if (!toolbar.webContents.isDestroyed()) toolbar.webContents.send('state', state);
}

function sendLibrary() {
  for (const v of [toolbar, panel]) {
    if (v && !v.webContents.isDestroyed()) v.webContents.send('library', library);
  }
}

/* ------------------------------------------------------------------ actions */

function toggleItem(list) {
  if (!alive() || !LISTS.includes(list)) return;
  const id = videoId(yt.webContents.getURL());
  if (!id) return;
  const arr = library[list];
  const i = arr.findIndex((x) => x.id === id);
  if (i >= 0) arr.splice(i, 1);
  else arr.unshift({ id, title: cleanTitle(yt.webContents.getTitle()) || id, added: Date.now() });
  saveLibrary();
  sendLibrary();
  sendState();
}

function removeItem(list, id) {
  if (!LISTS.includes(list) || !VIDEO_ID.test(String(id))) return;
  library[list] = library[list].filter((x) => x.id !== id);
  saveLibrary();
  sendLibrary();
  sendState();
}

function openVideo(id) {
  if (!alive() || !VIDEO_ID.test(String(id))) return;
  yt.webContents.loadURL(`https://www.youtube.com/watch?v=${id}`);
  setPanel(false);
}

async function togglePip() {
  if (!alive()) return;
  const code = `(async () => {
    const v = document.querySelector('video.html5-main-video') || document.querySelector('video');
    if (!v) return 'no-video';
    if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'exited'; }
    if (v.readyState === 0) return 'not-ready';
    v.disablePictureInPicture = false;
    await v.requestPictureInPicture();
    return 'entered';
  })()`;
  try {
    await yt.webContents.executeJavaScript(code, true);
  } catch (err) {
    console.warn('Picture-in-picture failed:', err.message);
  }
}

function focusSearch() {
  if (!alive()) return;
  yt.webContents.focus();
  yt.webContents
    .executeJavaScript(
      `(() => { const i = document.querySelector('input[name="search_query"]') || document.querySelector('input#search'); if (i) { i.focus(); i.select(); } })()`,
      true,
    )
    .catch(() => {});
}

function setZoom(level) {
  settings.zoom = Math.max(-3, Math.min(5, level));
  if (alive()) yt.webContents.setZoomLevel(settings.zoom);
  saveSettings();
}

function run(name, arg) {
  if (!alive()) return;
  const wc = yt.webContents;
  switch (name) {
    case 'back': if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); break;
    case 'forward': if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); break;
    case 'reload': wc.reload(); break;
    case 'home': wc.loadURL(HOME_URL); break;
    case 'signin': wc.loadURL(SIGN_IN_URL); break;
    case 'pip': togglePip(); break;
    case 'fav': toggleItem('favourites'); break;
    case 'later': toggleItem('watchLater'); break;
    case 'library': setPanel(!panelOpen); break;
    case 'close-panel': setPanel(false); break;
    case 'search': focusSearch(); break;
    case 'open': openVideo(arg); break;
    case 'remove': if (arg) removeItem(arg.list, arg.id); break;
    default: break;
  }
}

ipcMain.on('action', (e, name, arg) => {
  if (!alive()) return;
  if (e.sender !== toolbar.webContents && e.sender !== panel.webContents) return;
  run(String(name), arg);
});

ipcMain.on('ready', (e) => {
  if (!alive()) return;
  if (e.sender !== toolbar.webContents && e.sender !== panel.webContents) return;
  e.sender.send('library', library);
  e.sender.send('fullscreen', win.isFullScreen());
  sendState();
});

/* --------------------------------------------------------------------- menu */

function buildMenu() {
  const item = (label, accelerator, click, extra = {}) => ({ label, accelerator, click, ...extra });
  const template = [];
  if (isMac) template.push({ role: 'appMenu' });
  else template.push({ role: 'fileMenu' });
  template.push(
    {
      label: 'Navigate',
      submenu: [
        item('Home', 'CmdOrCtrl+Shift+H', () => run('home')),
        item('Back', 'CmdOrCtrl+[', () => run('back')),
        item('Forward', 'CmdOrCtrl+]', () => run('forward')),
        item('Reload', 'CmdOrCtrl+R', () => run('reload')),
        { type: 'separator' },
        item('Sign in with Google', undefined,() => run('signin')),
        item('Search YouTube', 'CmdOrCtrl+K', () => run('search')),
      ],
    },
    {
      label: 'Video',
      submenu: [
        item('Picture in Picture', 'CmdOrCtrl+Shift+P', () => run('pip')),
        item('Add to / Remove from Favourites', 'CmdOrCtrl+D', () => run('fav')),
        item('Add to / Remove from Watch Later', 'CmdOrCtrl+Shift+L', () => run('later')),
        { type: 'separator' },
        item('Show Library', 'CmdOrCtrl+Shift+B', () => run('library')),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        item('Dark Theme', 'CmdOrCtrl+Shift+D', () => toggleDark(), { type: 'checkbox', checked: settings.dark }),
        { type: 'separator' },
        item('Zoom In', 'CmdOrCtrl+Plus', () => setZoom(settings.zoom + 0.5)),
        item('Zoom In', 'CmdOrCtrl+=', () => setZoom(settings.zoom + 0.5), { visible: false }),
        item('Zoom Out', 'CmdOrCtrl+-', () => setZoom(settings.zoom - 0.5)),
        item('Actual Size', 'CmdOrCtrl+0', () => setZoom(0)),
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ------------------------------------------------------------------- window */

function userAgent() {
  const name = app.getName().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return app.userAgentFallback
    .replace(/\sElectron\/\S+/, '')
    .replace(new RegExp(`\\s${name}\\/\\S+`, 'i'), '');
}

function uiView() {
  const v = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  v.setBackgroundColor('#0f0f0f');
  // UI views only ever show local files.
  v.webContents.on('will-navigate', (e) => e.preventDefault());
  v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return v;
}

async function createWindow() {
  const b = settings.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1280,
    height: b.height || 800,
    x: b.x,
    y: b.y,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: '#0f0f0f',
    title: 'Tubeline',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
  });

  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(userAgent());
  const permitted = ['fullscreen', 'clipboard-sanitized-write'];
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permitted.includes(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => permitted.includes(permission));

  yt = new WebContentsView({
    webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  yt.setBackgroundColor('#0f0f0f');
  toolbar = uiView();
  panel = uiView();
  panel.setVisible(false);

  win.contentView.addChildView(yt);
  win.contentView.addChildView(toolbar);
  win.contentView.addChildView(panel);

  const wc = yt.webContents;
  wc.on('will-navigate', (e, url) => {
    if (!allowedInView(url)) {
      e.preventDefault();
      openExternal(url);
    }
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (allowedInView(url)) wc.loadURL(url);
    else openExternal(url);
    return { action: 'deny' };
  });
  for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) {
    wc.on(ev, sendState);
  }
  wc.on('dom-ready', () => wc.setZoomLevel(settings.zoom));

  wc.on('enter-html-full-screen', () => {
    htmlFullscreen = true;
    windowWasFullscreen = win.isFullScreen();
    if (!windowWasFullscreen) win.setFullScreen(true);
    layout();
  });
  wc.on('leave-html-full-screen', () => {
    htmlFullscreen = false;
    if (!windowWasFullscreen && win.isFullScreen()) win.setFullScreen(false);
    layout();
  });

  win.on('resize', layout);
  win.on('enter-full-screen', () => {
    toolbar.webContents.send('fullscreen', true);
    layout();
  });
  win.on('leave-full-screen', () => {
    toolbar.webContents.send('fullscreen', false);
    layout();
  });
  win.on('close', () => {
    if (!win.isFullScreen() && !win.isMaximized()) settings.bounds = win.getBounds();
    saveSettings();
  });
  win.on('closed', () => {
    win = toolbar = panel = yt = null;
    panelOpen = false;
    htmlFullscreen = false;
  });

  layout();
  toolbar.webContents.loadFile(path.join(__dirname, 'renderer', 'toolbar.html'));
  panel.webContents.loadFile(path.join(__dirname, 'renderer', 'panel.html'));
  await applyTheme();
  wc.loadURL(HOME_URL);
}

/* ---------------------------------------------------------------- lifecycle */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    loadStores();
    buildMenu();
    return createWindow();
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
