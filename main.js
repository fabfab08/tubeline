'use strict';
const { app, BrowserWindow, Menu, ipcMain, shell, session, nativeTheme } = require('electron');
const http = require('http');
const path = require('path');
const fs = require('fs');
const store = require('./lib/store');

const MOCK = !!process.env.TUBELINE_MOCK;
const oauth = MOCK ? require('./lib/mock').oauth : require('./lib/oauth');
const yt = MOCK ? require('./lib/mock').youtube : require('./lib/youtube');

app.setName('Tubeline');

const isMac = process.platform === 'darwin';
const OPEN_HOSTS = new Set(['console.cloud.google.com', 'www.youtube.com', 'accounts.google.com', 'myaccount.google.com']);
const EMBED = /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//;

let win = null;
let server = null;
let origin = '';

/* ------------------------------------------------------- local page server */
// The interface is served from a private http://127.0.0.1 address (not file://)
// because YouTube's embedded player needs a real web address as its referrer.

function startServer() {
  const root = path.join(__dirname, 'renderer');
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
  };
  const srv = http.createServer((req, res) => {
    if (req.method !== 'GET' || !/^127\.0\.0\.1:\d+$/.test(req.headers.host || '')) {
      res.writeHead(403).end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    const full = path.join(root, pathname);
    if (!full.startsWith(root + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(full, (err, buf) => {
      if (err) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': types[path.extname(full)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(buf);
    });
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

/* ------------------------------------------------------------------ helpers */

function openSafe(u) {
  let x;
  try {
    x = new URL(u);
  } catch {
    return false;
  }
  if (x.protocol !== 'https:' || !OPEN_HOSTS.has(x.hostname)) return false;
  shell.openExternal(x.toString());
  return true;
}

const str = (v, n) => String(v ?? '').slice(0, n);
const tok = (v) => (typeof v === 'string' && /^[\w-]{1,200}$/.test(v) ? v : undefined);
const send = (name) => {
  if (win && !win.isDestroyed()) win.webContents.send('command', name);
};

function friendlyError(err) {
  if (err.oauth === 'invalid_client') {
    return 'Google did not accept your Client ID or secret. Check that you copied both exactly, then try again.';
  }
  if (err.oauth === 'access_denied') {
    return 'Sign-in was cancelled, or this Google account is not on your app\'s test-user list (Google Cloud > Google Auth Platform > Audience > Test users).';
  }
  if (err.message === 'fetch failed') return "Can't reach Google. Check your internet connection.";
  return err.message || 'Something went wrong.';
}

function applyTheme() {
  nativeTheme.themeSource = store.getSettings().dark ? 'dark' : 'light';
}

function snapshot() {
  const s = store.getSecrets();
  return {
    mock: MOCK,
    platform: process.platform,
    configured: MOCK || !!(s.clientId && s.clientSecret),
    signedIn: MOCK || oauth.isSignedIn(),
    library: store.getLibrary(),
  };
}

const PIP_CODE = `(async () => {
  const v = document.querySelector('video.html5-main-video') || document.querySelector('video');
  if (!v) return 'no-video';
  if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'exited'; }
  if (v.readyState === 0) return 'not-ready';
  v.disablePictureInPicture = false;
  await v.requestPictureInPicture();
  return 'entered';
})()`;

/* --------------------------------------------------------------------- IPC */

function guard(e) {
  const f = e.senderFrame;
  if (!win || e.sender !== win.webContents || !f || f.parent || !f.url.startsWith(origin)) {
    throw new Error('Not allowed');
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    guard(e);
    return fn(...args);
  });
}

function registerIpc() {
  handle('init', () => snapshot());

  handle('creds:save', (c) => {
    const id = str(c?.clientId, 200).trim();
    const secret = str(c?.clientSecret, 200).trim();
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) {
      return { ok: false, error: 'That does not look like a Client ID. It should end in .apps.googleusercontent.com.' };
    }
    if (secret.length < 10 || /\s/.test(secret)) {
      return { ok: false, error: 'That does not look like a Client secret. Copy it again from the Google Cloud page.' };
    }
    const same = store.getSecrets().clientId === id;
    store.setSecrets(same ? { clientId: id, clientSecret: secret } : { clientId: id, clientSecret: secret, tokens: null });
    yt.clearCache();
    return { ok: true, snapshot: snapshot() };
  });

  handle('creds:clear', async () => {
    await oauth.signOut();
    store.clearSecrets();
    yt.clearCache();
    return snapshot();
  });

  handle('auth:signin', async () => {
    try {
      await oauth.signIn();
      yt.clearCache();
      if (win && !win.isDestroyed()) {
        win.show();
        win.focus();
      }
      return { ok: true, snapshot: snapshot() };
    } catch (err) {
      return { ok: false, error: friendlyError(err) };
    }
  });

  handle('auth:cancel', () => oauth.cancelSignIn());

  handle('auth:signout', async () => {
    await oauth.signOut();
    yt.clearCache();
    return snapshot();
  });

  handle('api', async (name, args = {}) => {
    const calls = {
      feed: () => yt.feed(!!args.refresh),
      search: () => yt.search(str(args.q, 200), tok(args.page)),
      liked: () => yt.liked(tok(args.page)),
      playlists: async () => ({ playlists: await yt.playlists() }),
      playlistItems: () => yt.playlistItems(str(args.id, 64), tok(args.page)),
      me: () => yt.me(),
    };
    if (!Object.hasOwn(calls, name)) return { ok: false, error: 'Unknown request.' };
    try {
      return { ok: true, data: await calls[name]() };
    } catch (err) {
      return { ok: false, error: friendlyError(err), code: err.code };
    }
  });

  handle('lib:toggle', (list, video) => store.toggle(list, video));
  handle('lib:remove', (list, id) => store.remove(list, str(id, 20)));

  handle('theme:toggle', () => {
    const s = store.getSettings();
    s.dark = !s.dark;
    store.saveSettings();
    applyTheme();
    buildMenu();
    return s.dark;
  });

  handle('external', (url) => openSafe(String(url)));

  handle('pip', async () => {
    if (!win || win.isDestroyed()) return 'none';
    const frame = win.webContents.mainFrame.framesInSubtree.find((f) => EMBED.test(f.url));
    if (!frame) return 'no-video';
    try {
      return await frame.executeJavaScript(PIP_CODE, true);
    } catch (err) {
      console.warn('Picture-in-picture failed:', err.message);
      return 'failed';
    }
  });
}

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
        item('Subscriptions', 'CmdOrCtrl+Shift+H', () => send('home')),
        item('Watch Later and Favourites', 'CmdOrCtrl+Shift+B', () => send('library')),
        item('Back', 'CmdOrCtrl+[', () => send('back')),
        { type: 'separator' },
        item('Search YouTube', 'CmdOrCtrl+K', () => send('search')),
      ],
    },
    {
      label: 'Video',
      submenu: [
        item('Picture in Picture', 'CmdOrCtrl+Shift+P', () => send('pip')),
        item('Add to / Remove from Favourites', 'CmdOrCtrl+D', () => send('fav')),
        item('Add to / Remove from Watch Later', 'CmdOrCtrl+Shift+L', () => send('later')),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        item(
          'Dark Theme',
          'CmdOrCtrl+Shift+D',
          () => {
            const s = store.getSettings();
            s.dark = !s.dark;
            store.saveSettings();
            applyTheme();
            buildMenu();
          },
          { type: 'checkbox', checked: store.getSettings().dark },
        ),
        { type: 'separator' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools' }]),
      ],
    },
    { role: 'windowMenu' },
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ------------------------------------------------------------------- window */

function createWindow() {
  const b = store.getSettings().bounds || {};
  win = new BrowserWindow({
    width: b.width || 1280,
    height: b.height || 800,
    x: b.x,
    y: b.y,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: store.getSettings().dark ? '#0f0f0f' : '#ffffff',
    title: 'Tubeline',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  const wc = win.webContents;
  wc.on('will-navigate', (e, url) => {
    if (!url.startsWith(origin)) {
      e.preventDefault();
      openSafe(url);
    }
  });
  wc.setWindowOpenHandler(({ url }) => {
    openSafe(url);
    return { action: 'deny' };
  });
  win.on('close', () => {
    if (!win.isFullScreen() && !win.isMaximized()) {
      store.getSettings().bounds = win.getBounds();
      store.saveSettings();
    }
  });
  win.on('closed', () => {
    win = null;
  });

  return win.loadURL(`${origin}/index.html`);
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

  app.whenReady().then(async () => {
    store.load();
    applyTheme();
    server = await startServer();
    origin = `http://127.0.0.1:${server.address().port}`;

    const allowed = ['fullscreen'];
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.includes(permission)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.includes(permission));

    registerIpc();
    buildMenu();
    await createWindow();
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0 && origin) await createWindow();
  });

  app.on('before-quit', () => {
    if (server) server.close();
  });
}
