'use strict';
const {
  app, BrowserWindow, WebContentsView, Menu, ipcMain, shell, session, nativeTheme, dialog,
} = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');

app.setName('Tubeline');

const HOME_URL = 'https://www.youtube.com/';
// Development hook: point the app at a stand-in page instead of YouTube.
const START_URL = process.env.TUBELINE_START_URL || HOME_URL;
const TEST_ORIGIN = START_URL === HOME_URL ? null : new URL(START_URL).origin;
const DEBUG = !!process.env.TUBELINE_DEBUG;

const TOOLBAR_H = 48;
const PANEL_W = 380;
const isMac = process.platform === 'darwin';

const YT_HOST = /(^|\.)(youtube\.com|youtu\.be)$/;
const CONSENT_HOST = /^consent\.google\./;
const SIGN_IN_HOST = /^accounts\.google\./;
const VIDEO_ID = store.VIDEO_ID;
const LISTS = ['favourites', 'watchLater'];

let win = null;
let toolbar = null;
let panel = null;
let yt = null;
let panelOpen = false;
let htmlFullscreen = false;
let weEnteredFullscreen = false;
let fitTimers = [];
const configuredSessions = new WeakSet();

const log = (...a) => DEBUG && console.log('[tubeline]', ...a);

/* ------------------------------------------------------------------ helpers */

const activeId = () => store.getSettings().activeProfile;
const partitionOf = (id) => (id === 'default' ? 'persist:youtube' : `persist:profile-${id}`);
const alive = () => win && !win.isDestroyed() && yt && !yt.webContents.isDestroyed();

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
  if (host === 'youtube.com' || x.origin === TEST_ORIGIN) {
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

/** Decide what to do with a navigation: stay in the app, explain the sign-in block, or hand to the browser. */
function route(url) {
  const x = parseUrl(url);
  if (!x) return 'ignore';
  if (SIGN_IN_HOST.test(x.hostname)) return 'signin';
  if (x.origin === TEST_ORIGIN) return 'allow';
  if (x.protocol === 'https:' && (YT_HOST.test(x.hostname) || CONSENT_HOST.test(x.hostname))) return 'allow';
  return 'external';
}

function openExternal(u) {
  const x = parseUrl(u);
  if (x) shell.openExternal(x.toString());
}

function userAgent() {
  const name = app.getName().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return app.userAgentFallback
    .replace(/\sElectron\/\S+/, '')
    .replace(new RegExp(`\\s${name}\\/\\S+`, 'i'), '');
}

/* -------------------------------------------------------------------- theme */

async function applyYoutubeTheme(ses) {
  // YouTube stores its theme in the PREF cookie (f6=400 is dark).
  const url = 'https://www.youtube.com';
  const dark = store.getSettings().dark;
  const [existing] = await ses.cookies.get({ url, name: 'PREF' });
  const params = new URLSearchParams(existing ? existing.value : '');
  if (dark) params.set('f6', '400');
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

function applyNativeTheme() {
  nativeTheme.themeSource = store.getSettings().dark ? 'dark' : 'light';
}

async function toggleDark() {
  const s = store.getSettings();
  s.dark = !s.dark;
  store.saveSettings();
  applyNativeTheme();
  buildMenu();
  if (!alive()) return;
  await applyYoutubeTheme(yt.webContents.session);
  yt.webContents.reload();
}

/* ------------------------------------------------------------------- layout */

function layout() {
  if (!alive()) return;
  const [w, h] = win.getContentSize();
  log('layout', { w, h, htmlFullscreen, fullscreen: win.isFullScreen() });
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

/** The window takes a moment to finish resizing when it enters or leaves fullscreen, so fit again a few times. */
function layoutSoon() {
  fitTimers.forEach(clearTimeout);
  layout();
  fitTimers = [60, 200, 500, 1000].map((ms) => setTimeout(layout, ms));
}

function setPanel(open, tab) {
  if (!alive()) return;
  panelOpen = open;
  if (tab) panel.webContents.send('tab', tab);
  layout();
  if (open) panel.webContents.focus();
  else yt.webContents.focus();
  sendState();
}

/* -------------------------------------------------------------------- state */

const profileName = () => store.getProfile(activeId())?.name || 'Default';

function sendState() {
  if (!alive() || toolbar.webContents.isDestroyed()) return;
  const wc = yt.webContents;
  const id = videoId(wc.getURL());
  const pid = activeId();
  toolbar.webContents.send('state', {
    canBack: wc.navigationHistory.canGoBack(),
    canForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    isVideo: !!id,
    inFav: !!id && store.has(pid, 'favourites', id),
    inLater: !!id && store.has(pid, 'watchLater', id),
    panelOpen,
    title: cleanTitle(wc.getTitle()),
    profileName: profileName(),
  });
}

function sendLibrary() {
  const lib = store.getLibrary(activeId());
  for (const v of [toolbar, panel]) {
    if (v && !v.webContents.isDestroyed()) v.webContents.send('library', lib);
  }
}

function sendProfiles() {
  const data = { list: store.getProfiles(), active: activeId() };
  for (const v of [toolbar, panel]) {
    if (v && !v.webContents.isDestroyed()) v.webContents.send('profiles', data);
  }
}

/* ------------------------------------------------------------------ actions */

function toast(message) {
  if (!alive()) return;
  const code = `(() => {
    const id = '__tubeline_toast';
    let t = document.getElementById(id);
    if (!t) {
      t = document.createElement('div');
      t.id = id;
      t.style.cssText = 'position:fixed;left:50%;bottom:72px;transform:translateX(-50%);z-index:2147483647;padding:10px 16px;border-radius:10px;background:#f1f1f1;color:#0f0f0f;font:14px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.4);pointer-events:none;transition:opacity .2s';
      document.body.appendChild(t);
    }
    t.textContent = ${JSON.stringify(String(message))};
    t.style.opacity = '1';
    clearTimeout(window.__tubelineToast);
    window.__tubelineToast = setTimeout(() => { t.style.opacity = '0'; }, 2200);
  })()`;
  yt.webContents.executeJavaScript(code, false).catch(() => {});
}

function toggleItem(list) {
  if (!alive() || !LISTS.includes(list)) return;
  const id = videoId(yt.webContents.getURL());
  if (!id) {
    toast('Open a video first');
    return;
  }
  const pid = activeId();
  const had = store.has(pid, list, id);
  store.toggle(pid, list, { id, title: cleanTitle(yt.webContents.getTitle()) || id });
  sendLibrary();
  sendState();
  buildMenu();
  const label = list === 'favourites' ? 'favourites' : 'watch later';
  toast(had ? `Removed from ${label}` : `Added to ${label}`);
}

function removeItem(list, id) {
  if (!LISTS.includes(list) || !VIDEO_ID.test(String(id))) return;
  store.remove(activeId(), list, id);
  sendLibrary();
  sendState();
  buildMenu();
}

function openVideo(id) {
  if (!alive() || !VIDEO_ID.test(String(id))) return;
  const base = TEST_ORIGIN || 'https://www.youtube.com';
  yt.webContents.loadURL(`${base}/watch?v=${id}`);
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
    const result = await yt.webContents.executeJavaScript(code, true);
    if (result === 'no-video') toast('Open a video first');
    else if (result === 'not-ready') toast('Press play first, then try again');
    return result;
  } catch (err) {
    console.warn('Picture-in-picture failed:', err.message);
    toast("Picture-in-picture isn't available here");
    return 'failed';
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
  const s = store.getSettings();
  s.zoom = Math.max(-3, Math.min(5, level));
  store.saveSettings();
  if (alive()) yt.webContents.setZoomLevel(s.zoom);
}

function run(name, arg) {
  if (!alive()) return;
  const wc = yt.webContents;
  switch (name) {
    case 'back': if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); break;
    case 'forward': if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); break;
    case 'reload': wc.reload(); break;
    case 'home': wc.loadURL(START_URL); break;
    case 'pip': togglePip(); break;
    case 'fav': toggleItem('favourites'); break;
    case 'later': toggleItem('watchLater'); break;
    case 'library': setPanel(!panelOpen, 'watchLater'); break;
    case 'profiles': setPanel(true, 'profiles'); break;
    case 'close-panel': setPanel(false); break;
    case 'search': focusSearch(); break;
    case 'open': openVideo(arg); break;
    case 'remove': if (arg) removeItem(arg.list, arg.id); break;
    case 'browser': if (wc.getURL()) openExternal(wc.getURL()); break;
    default: break;
  }
}

/* ----------------------------------------------------------------- profiles */

async function switchProfile(id) {
  if (!win || id === activeId() || !store.getProfile(id)) return;
  store.setActive(id);
  await createYoutubeView();
  sendLibrary();
  sendProfiles();
  sendState();
  buildMenu();
}

async function deleteProfile(id) {
  const p = store.getProfile(id);
  if (!p || id === 'default' || !win) return;
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    message: `Delete the profile "${p.name}"?`,
    detail: 'Its saved videos, YouTube cookies and watch history on this Mac will be removed. Your Google account itself is not affected.',
    buttons: ['Delete', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  if (r.response !== 0) return;
  if (activeId() === id) await switchProfile('default');
  const ses = session.fromPartition(partitionOf(id));
  await ses.clearStorageData().catch(() => {});
  await ses.clearCache().catch(() => {});
  fs.rmSync(chromeDir(id), { recursive: true, force: true });
  store.removeProfile(id);
  sendProfiles();
  buildMenu();
}

const chromeDir = (id) => path.join(app.getPath('userData'), 'chrome-profiles', id);

function chromeFailed() {
  if (!win || win.isDestroyed()) return;
  dialog.showMessageBox(win, {
    type: 'info',
    message: "Couldn't open Google Chrome",
    detail: 'Install Google Chrome from google.com/chrome, then try again.',
    buttons: ['OK'],
  });
}

/** Opens this profile's own YouTube window in real Chrome, where Google allows signing in. */
function openInChrome(id) {
  if (!store.getProfile(id)) return;
  const args = [`--user-data-dir=${chromeDir(id)}`, `--app=${HOME_URL}`];
  let cmd;
  let full;
  if (process.platform === 'darwin') {
    cmd = 'open';
    full = ['-na', 'Google Chrome', '--args', ...args];
  } else if (process.platform === 'win32') {
    cmd = 'cmd';
    full = ['/c', 'start', '', 'chrome', ...args];
  } else {
    cmd = 'google-chrome';
    full = args;
  }
  try {
    const child = spawn(cmd, full, { stdio: 'ignore', detached: true });
    child.on('error', chromeFailed);
    child.on('exit', (code) => {
      if (code) chromeFailed();
    });
    child.unref();
  } catch {
    chromeFailed();
  }
}

let noticeOpen = false;
async function showSignInNotice() {
  if (noticeOpen || !win || win.isDestroyed()) return;
  noticeOpen = true;
  try {
    const r = await dialog.showMessageBox(win, {
      type: 'info',
      message: 'Google blocks sign-in inside Tubeline',
      detail:
        'Google does not allow signing in within apps like this one, so this window stays signed out. ' +
        'To use your account, open this profile in Google Chrome, where sign-in is allowed. ' +
        'It keeps its own account and history, separate from your other profiles.',
      buttons: ['Open in Chrome', 'Not now'],
      defaultId: 0,
      cancelId: 1,
    });
    if (r.response === 0) openInChrome(activeId());
  } finally {
    noticeOpen = false;
  }
}

/* --------------------------------------------------------------------- IPC */

const fromUi = (e) => !!win && (e.sender === toolbar?.webContents || e.sender === panel?.webContents);

ipcMain.on('action', (e, name, arg) => {
  if (fromUi(e)) run(String(name), arg);
});

ipcMain.on('ready', (e) => {
  if (!alive() || !fromUi(e)) return;
  e.sender.send('library', store.getLibrary(activeId()));
  e.sender.send('profiles', { list: store.getProfiles(), active: activeId() });
  e.sender.send('fullscreen', win.isFullScreen());
  sendState();
});

ipcMain.on('profile:switch', (e, id) => fromUi(e) && switchProfile(String(id)));
ipcMain.on('profile:add', (e, name) => {
  if (!fromUi(e)) return;
  if (store.addProfile(name)) {
    sendProfiles();
    buildMenu();
  }
});
ipcMain.on('profile:rename', (e, id, name) => {
  if (!fromUi(e)) return;
  if (store.renameProfile(String(id), name)) {
    sendProfiles();
    sendState();
    buildMenu();
  }
});
ipcMain.on('profile:delete', (e, id) => fromUi(e) && deleteProfile(String(id)));
ipcMain.on('profile:chrome', (e, id) => fromUi(e) && openInChrome(String(id)));

/* --------------------------------------------------------------------- menu */

function buildMenu() {
  const item = (label, accelerator, click, extra = {}) => ({ label, accelerator, click, ...extra });
  const s = store.getSettings();
  const pid = s.activeProfile;
  const id = alive() ? videoId(yt.webContents.getURL()) : null;
  const inFav = !!id && store.has(pid, 'favourites', id);
  const inLater = !!id && store.has(pid, 'watchLater', id);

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
        item('Search YouTube', 'CmdOrCtrl+K', () => run('search')),
        item('Open Page in Browser', undefined, () => run('browser')),
      ],
    },
    {
      label: 'Video',
      submenu: [
        item('Picture in Picture', 'CmdOrCtrl+Shift+P', () => run('pip')),
        item(inFav ? 'Remove from Favourites' : 'Add to Favourites', 'CmdOrCtrl+D', () => run('fav'), { enabled: !!id }),
        item(inLater ? 'Remove from Watch Later' : 'Add to Watch Later', 'CmdOrCtrl+Shift+L', () => run('later'), { enabled: !!id }),
        { type: 'separator' },
        item('Show Library', 'CmdOrCtrl+Shift+B', () => run('library')),
      ],
    },
    {
      label: 'Profile',
      submenu: [
        ...store.getProfiles().map((p) =>
          item(p.name, undefined, () => switchProfile(p.id), { type: 'radio', checked: p.id === pid }),
        ),
        { type: 'separator' },
        item('Manage Profiles…', 'CmdOrCtrl+Shift+U', () => run('profiles')),
        item('Open This Profile in Chrome to Sign In…', undefined, () => openInChrome(pid)),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        item('Dark Theme', 'CmdOrCtrl+Shift+D', () => toggleDark(), { type: 'checkbox', checked: s.dark }),
        { type: 'separator' },
        item('Zoom In', 'CmdOrCtrl+Plus', () => setZoom(s.zoom + 0.5)),
        item('Zoom In', 'CmdOrCtrl+=', () => setZoom(s.zoom + 0.5), { visible: false }),
        item('Zoom Out', 'CmdOrCtrl+-', () => setZoom(s.zoom - 0.5)),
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

function uiView() {
  const v = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  v.setBackgroundColor(store.getSettings().dark ? '#0f0f0f' : '#ffffff');
  // The UI views only ever show local files.
  v.webContents.on('will-navigate', (e) => e.preventDefault());
  v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return v;
}

function configureSession(ses) {
  if (configuredSessions.has(ses)) return;
  configuredSessions.add(ses);
  ses.setUserAgent(userAgent());
  const permitted = ['fullscreen', 'clipboard-sanitized-write'];
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permitted.includes(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => permitted.includes(permission));
}

function guardNavigation(e) {
  const r = route(e.url);
  if (r === 'allow') return;
  e.preventDefault();
  if (r === 'signin') showSignInNotice();
  else if (r === 'external') openExternal(e.url);
}

function attachYoutube(wc) {
  wc.on('will-navigate', guardNavigation);
  wc.on('will-redirect', guardNavigation);
  wc.setWindowOpenHandler(({ url }) => {
    const r = route(url);
    if (r === 'allow') wc.loadURL(url);
    else if (r === 'signin') showSignInNotice();
    else if (r === 'external') openExternal(url);
    return { action: 'deny' };
  });
  for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) {
    wc.on(ev, sendState);
  }
  wc.on('did-navigate', buildMenu);
  wc.on('did-navigate-in-page', buildMenu);
  wc.on('dom-ready', () => wc.setZoomLevel(store.getSettings().zoom));

  // Electron already takes the window fullscreen when a page asks for it, and
  // calling setFullScreen again mid-transition can flip it straight back out on
  // macOS. So only fit the video to the window, and step in later only if the
  // window still has not gone fullscreen on its own.
  wc.on('enter-html-full-screen', () => {
    log('enter-html-full-screen');
    htmlFullscreen = true;
    weEnteredFullscreen = false;
    layoutSoon();
    setTimeout(() => {
      if (htmlFullscreen && win && !win.isDestroyed() && !win.isFullScreen()) {
        log('window did not go fullscreen by itself, doing it now');
        weEnteredFullscreen = true;
        win.setFullScreen(true);
      }
    }, 1200);
  });
  wc.on('leave-html-full-screen', () => {
    log('leave-html-full-screen');
    htmlFullscreen = false;
    layoutSoon();
    if (weEnteredFullscreen && win && !win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false);
    weEnteredFullscreen = false;
  });
}

/** (Re)creates the YouTube view for the active profile. Each profile has its own session, so its own account and history. */
async function createYoutubeView() {
  const id = activeId();
  const partition = partitionOf(id);
  const ses = session.fromPartition(partition);
  configureSession(ses);

  if (yt) {
    win.contentView.removeChildView(yt);
    if (!yt.webContents.isDestroyed()) yt.webContents.close();
    yt = null;
  }
  htmlFullscreen = false;
  const view = new WebContentsView({
    webPreferences: {
      partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  view.setBackgroundColor(store.getSettings().dark ? '#0f0f0f' : '#ffffff');
  yt = view;
  win.contentView.addChildView(view);
  // Keep the toolbar and panel above the video view.
  win.contentView.addChildView(toolbar);
  win.contentView.addChildView(panel);
  attachYoutube(view.webContents);
  layout();
  await applyYoutubeTheme(ses);
  if (yt === view) view.webContents.loadURL(START_URL);
}

async function createWindow() {
  const b = store.getSettings().bounds || {};
  win = new BrowserWindow({
    width: b.width || 1280,
    height: b.height || 800,
    x: b.x,
    y: b.y,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: store.getSettings().dark ? '#0f0f0f' : '#ffffff',
    title: 'Tubeline',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
  });

  toolbar = uiView();
  panel = uiView();
  panel.setVisible(false);
  win.contentView.addChildView(toolbar);
  win.contentView.addChildView(panel);
  toolbar.webContents.loadFile(path.join(__dirname, 'renderer', 'toolbar.html'));
  panel.webContents.loadFile(path.join(__dirname, 'renderer', 'panel.html'));

  win.on('resize', layoutSoon);
  win.on('enter-full-screen', () => {
    log('window enter-full-screen');
    if (!toolbar.webContents.isDestroyed()) toolbar.webContents.send('fullscreen', true);
    layoutSoon();
  });
  win.on('leave-full-screen', () => {
    log('window leave-full-screen');
    if (!toolbar.webContents.isDestroyed()) toolbar.webContents.send('fullscreen', false);
    layoutSoon();
  });
  win.on('close', () => {
    if (!win.isFullScreen() && !win.isMaximized()) store.getSettings().bounds = win.getBounds();
    store.saveSettings();
  });
  win.on('closed', () => {
    fitTimers.forEach(clearTimeout);
    win = toolbar = panel = yt = null;
    panelOpen = false;
    htmlFullscreen = false;
  });

  await createYoutubeView();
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

  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (e) => e.preventDefault());
  });

  app.whenReady().then(() => {
    store.load();
    applyNativeTheme();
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
