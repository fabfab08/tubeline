'use strict';

const $ = (sel) => document.querySelector(sel);
const content = $('#content');
const playerEl = $('#player');
const VIDEO_ID = /^[\w-]{11}$/;
const API_VIEWS = new Set(['home', 'liked', 'playlists', 'playlist', 'search']);

const state = {
  cfg: { configured: false, signedIn: false, platform: '' },
  library: { favourites: [], watchLater: [] },
  view: { name: 'home' },
  cache: new Map(),
  token: 0,
  current: null, // the video loaded in the player
  pipActive: false,
  returnTo: null,
  account: null,
  ui: null,
};

/* ---------------------------------------------------------------- dom utils */

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

const ICONS = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  thumb: '<path d="M7 11v9H4v-9h3z"/><path d="M7 11l4-8c1.5 0 2.5 1 2.5 2.5V9h5.2a2 2 0 0 1 2 2.3l-1.1 7A2 2 0 0 1 17.6 20H7"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  moon: '<path d="M21 13a8 8 0 1 1-10-10 6.5 6.5 0 0 0 10 10z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};

function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICONS[name]; // static markup from the table above, never user data
  return s;
}

function button(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

function ext(label, url) {
  return button(label, 'link', () => window.tube.openExternal(url));
}

let toastTimer;
function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [name, size] of units) {
    if (s >= size) {
      const n = Math.floor(s / size);
      return `${n} ${name}${n > 1 ? 's' : ''} ago`;
    }
  }
  return 'just now';
}

/* -------------------------------------------------------------- sidebar/nav */

const NAV = [
  { id: 'home', label: 'Subscriptions', icon: 'home' },
  { id: 'liked', label: 'Liked videos', icon: 'thumb' },
  { id: 'playlists', label: 'Playlists', icon: 'list' },
  { id: 'later', label: 'Watch later', icon: 'clock' },
  { id: 'favs', label: 'Favourites', icon: 'star' },
];

function renderNav() {
  const active = state.view.name === 'playlist' ? 'playlists' : state.view.name;
  const nav = $('#nav');
  nav.replaceChildren();
  for (const item of NAV) {
    const b = button('', 'nav-btn', () => navigate({ name: item.id }));
    b.append(icon(item.icon), el('span', null, item.label));
    if (item.id === active) b.setAttribute('aria-current', 'page');
    nav.append(b);
  }
}

function renderAccount() {
  const box = $('#account');
  box.replaceChildren();
  const who = el('div', 'who');
  if (!state.cfg.configured) {
    who.append(el('strong', null, 'Not set up'), button('Set up Google', 'link', () => setupView()));
    box.append(who);
  } else if (!state.cfg.signedIn) {
    who.append(el('strong', null, 'Not signed in'), button('Sign in', 'link', () => signInView()));
    box.append(who);
  } else {
    const name = state.account?.name || 'Signed in';
    if (state.account?.avatar) {
      const img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = state.account.avatar;
      box.append(img);
    } else {
      box.append(el('div', 'avatar', name.slice(0, 1).toUpperCase()));
    }
    who.append(el('strong', null, name), button('Sign out', 'link', signOut));
    box.append(who);
  }
}

async function signOut() {
  state.cfg = { ...state.cfg, ...(await window.tube.signOut()) };
  state.account = null;
  state.cache.clear();
  renderAccount();
  signInView();
}

/* -------------------------------------------------------------------- views */

function heading(title, { onBack } = {}) {
  const root = el('div', 'head');
  if (onBack) {
    const b = button('', 'icon-btn', onBack);
    b.title = 'Back';
    b.setAttribute('aria-label', 'Back');
    b.append(icon('back'));
    root.append(b);
  }
  root.append(el('h1', null, title));
  const actions = el('div');
  root.append(actions);
  return { root, actions };
}

function card(v, onRemove) {
  const root = el('article', 'card');
  const main = button('', 'card-main', () => openPlayer(v));
  main.setAttribute('aria-label', `Play ${v.title}`);

  const thumb = el('div', 'thumb');
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.src = `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`;
  thumb.append(img);
  if (v.duration) thumb.append(el('span', 'badge', v.duration));

  const meta = [v.channel, ago(v.published)].filter(Boolean).join(' · ');
  main.append(thumb, el('h3', null, v.title), el('p', 'meta', meta));
  root.append(main);

  if (onRemove) {
    const r = button('', 'remove', (e) => {
      e.stopPropagation();
      onRemove(v, root);
    });
    r.title = 'Remove';
    r.setAttribute('aria-label', `Remove ${v.title}`);
    r.append(icon('close'));
    root.append(r);
  }
  return root;
}

function showError(box, res, retry) {
  if (res.code === 'auth') {
    state.cfg.signedIn = false;
    renderAccount();
    signInView(res.error);
    return;
  }
  box.replaceChildren(el('p', 'error', res.error || 'Something went wrong.'), button('Try again', 'btn', retry));
}

function listView({ key, title, load, refreshable, emptyText, onBack }) {
  const token = ++state.token;
  const head = heading(title, { onBack });
  const grid = el('div', 'grid');
  const foot = el('div', 'foot');
  content.replaceChildren(head.root, grid, foot);

  let entry = state.cache.get(key);
  if (!entry) {
    entry = { videos: [], next: null, loaded: false };
    state.cache.set(key, entry);
  }

  function drawFoot() {
    foot.replaceChildren();
    if (!entry.videos.length) foot.append(el('p', 'muted', emptyText));
    else if (entry.next) foot.append(button('Load more', 'btn', () => fetchPage(false)));
  }

  async function fetchPage(refresh) {
    foot.replaceChildren(el('p', 'muted', 'Loading…'));
    const res = await load(refresh ? undefined : entry.next, refresh);
    if (token !== state.token) return;
    if (!res.ok) {
      showError(foot, res, () => fetchPage(refresh));
      return;
    }
    if (refresh) {
      entry.videos = [];
      grid.replaceChildren();
    }
    const { videos, next } = res.data;
    entry.videos.push(...videos);
    entry.next = next || null;
    entry.loaded = true;
    for (const v of videos) grid.append(card(v));
    drawFoot();
  }

  if (refreshable) {
    const r = button('', 'icon-btn', () => fetchPage(true));
    r.title = 'Refresh';
    r.setAttribute('aria-label', 'Refresh');
    r.append(icon('refresh'));
    head.actions.append(r);
  }

  if (entry.loaded) {
    for (const v of entry.videos) grid.append(card(v));
    drawFoot();
  } else {
    fetchPage(false);
  }
}

function localView(list, title, emptyText) {
  state.token++;
  const head = heading(title);
  content.replaceChildren(head.root);
  const items = state.library[list];
  if (!items.length) {
    content.append(el('p', 'foot muted', emptyText));
    return;
  }
  const grid = el('div', 'grid');
  for (const v of items) {
    grid.append(
      card(v, async (video, node) => {
        state.library = await window.tube.removeItem(list, video.id);
        updateActions();
        node.remove();
        if (!state.library[list].length) localView(list, title, emptyText);
      }),
    );
  }
  content.append(grid);
}

async function playlistsView() {
  const token = ++state.token;
  const head = heading('Playlists');
  const box = el('div', 'foot');
  box.append(el('p', 'muted', 'Loading…'));
  content.replaceChildren(head.root, box);
  const res = await window.tube.api('playlists');
  if (token !== state.token) return;
  if (!res.ok) {
    showError(box, res, playlistsView);
    return;
  }
  const lists = res.data.playlists;
  if (!lists.length) {
    box.replaceChildren(el('p', 'muted', 'You have no playlists yet.'));
    return;
  }
  const tiles = el('div', 'tiles');
  for (const p of lists) {
    const t = button('', 'tile', () => navigate({ name: 'playlist', id: p.id, title: p.title }));
    t.append(el('strong', null, p.title), el('span', null, `${p.count} video${p.count === 1 ? '' : 's'}`));
    tiles.append(t);
  }
  content.replaceChildren(head.root, tiles);
}

const views = {
  home: () =>
    listView({
      key: 'home',
      title: 'Subscriptions',
      refreshable: true,
      load: (_page, refresh) => window.tube.api('feed', { refresh }),
      emptyText: 'No recent videos from your subscriptions.',
    }),
  liked: () =>
    listView({
      key: 'liked',
      title: 'Liked videos',
      load: (page) => window.tube.api('liked', { page }),
      emptyText: 'You have not liked any videos yet.',
    }),
  search: (v) =>
    listView({
      key: `search:${v.q}`,
      title: `Results for “${v.q}”`,
      load: (page) => window.tube.api('search', { q: v.q, page }),
      emptyText: 'No videos found.',
    }),
  playlists: () => playlistsView(),
  playlist: (v) =>
    listView({
      key: `playlist:${v.id}`,
      title: v.title,
      onBack: () => navigate({ name: 'playlists' }),
      load: (page) => window.tube.api('playlistItems', { id: v.id, page }),
      emptyText: 'This playlist has no playable videos.',
    }),
  later: () => localView('watchLater', 'Watch later', 'Nothing saved yet. Open a video and press Watch later.'),
  favs: () => localView('favourites', 'Favourites', 'No favourites yet. Open a video and press Favourite.'),
};

function ensureReady() {
  if (!state.cfg.configured) {
    setupView();
    return false;
  }
  if (!state.cfg.signedIn) {
    signInView();
    return false;
  }
  return true;
}

function navigate(view) {
  if (API_VIEWS.has(view.name) && !ensureReady()) return;
  state.view = view;
  leavePlayer();
  renderNav();
  content.scrollTop = 0;
  (views[view.name] || views.home)(view);
}

/* ------------------------------------------------------- setup and sign-in */

function li(...nodes) {
  const n = el('li');
  n.append(...nodes);
  return n;
}
const t = (s) => document.createTextNode(s);

function setupView() {
  state.token++;
  state.view = { name: 'setup' };
  leavePlayer();
  renderNav();
  const p = el('div', 'panel');
  p.append(
    el('h1', null, 'Connect your Google account'),
    el(
      'p',
      null,
      "Google doesn't allow signing in inside apps like this one, so Tubeline uses Google's official YouTube API and opens the sign-in in your normal browser. Setting it up takes about five minutes, once, and it's free.",
    ),
  );

  const steps = el('ol');
  steps.append(
    li(ext('Create a Google Cloud project', 'https://console.cloud.google.com/projectcreate'), t(' and name it Tubeline.')),
    li(ext('Open the YouTube Data API v3 page', 'https://console.cloud.google.com/apis/library/youtube.googleapis.com'), t(' and press Enable.')),
    li(
      ext('Open Google Auth Platform', 'https://console.cloud.google.com/auth/overview'),
      t(' and press Get started. Use the app name Tubeline and your email, choose '),
      el('strong', null, 'External'),
      t(' as the audience, and finish. Then open '),
      el('strong', null, 'Audience'),
      t(' and add your own Google email under Test users. Then open '),
      el('strong', null, 'Data access'),
      t(', press Add or remove scopes, add '),
      el('code', null, 'https://www.googleapis.com/auth/youtube.readonly'),
      t(' and save.'),
    ),
    li(
      ext('Open Clients', 'https://console.cloud.google.com/auth/clients'),
      t(', press Create client, choose '),
      el('strong', null, 'Desktop app'),
      t(' as the type and name it Tubeline. Copy the Client ID and the Client secret it shows.'),
    ),
    li(t('Paste them below.')),
  );
  p.append(steps, el('p', 'muted', "Google changes these pages now and then. If a name differs a little, pick the closest match."));

  const idLabel = el('label', null, 'Client ID');
  idLabel.htmlFor = 'cid';
  const id = el('input');
  id.id = 'cid';
  id.type = 'text';
  id.placeholder = '123456789-abc.apps.googleusercontent.com';
  id.autocomplete = 'off';
  id.spellcheck = false;

  const secLabel = el('label', null, 'Client secret');
  secLabel.htmlFor = 'csec';
  const secret = el('input');
  secret.id = 'csec';
  secret.type = 'password';
  secret.placeholder = 'GOCSPX-…';
  secret.autocomplete = 'off';
  secret.spellcheck = false;

  const msg = el('p', 'error');
  msg.hidden = true;

  const save = button('Save and continue', 'btn primary', async () => {
    msg.hidden = true;
    const res = await window.tube.saveCredentials({ clientId: id.value, clientSecret: secret.value });
    if (!res.ok) {
      msg.textContent = res.error;
      msg.hidden = false;
      return;
    }
    state.cfg = { ...state.cfg, ...res.snapshot };
    renderAccount();
    signInView();
  });

  const row = el('div', 'row');
  row.append(save);
  p.append(idLabel, id, secLabel, secret, msg, row, el('p', 'muted', 'These stay on this Mac, encrypted with your keychain. They are never uploaded anywhere.'));
  content.replaceChildren(p);
  content.scrollTop = 0;
}

function signInView(message) {
  state.token++;
  state.view = { name: 'signin' };
  leavePlayer();
  renderNav();
  const p = el('div', 'panel');
  p.append(
    el('h1', null, 'Sign in with Google'),
    el('p', null, "Tubeline opens Google's sign-in page in your normal browser. Approve it there, then come back to this window."),
  );
  const err = el('p', 'error', message || '');
  err.hidden = !message;
  const status = el('p', 'muted');
  status.hidden = true;

  const go = button('Sign in with Google', 'btn primary', async () => {
    go.disabled = true;
    err.hidden = true;
    status.textContent = 'Waiting for your browser. Finish signing in there.';
    status.hidden = false;
    cancel.hidden = false;
    const res = await window.tube.signIn();
    if (!res.ok) {
      signInView(res.error === 'Sign-in cancelled.' ? '' : res.error);
      return;
    }
    state.cfg = { ...state.cfg, ...res.snapshot };
    state.cache.clear();
    renderAccount();
    loadAccount();
    navigate({ name: 'home' });
  });
  const cancel = button('Cancel', 'link', () => window.tube.cancelSignIn());
  cancel.hidden = true;
  const row = el('div', 'row');
  row.append(go, cancel);

  p.append(
    err,
    row,
    status,
    el(
      'p',
      'muted',
      'Google may say it has not verified this app. That is normal for an app you made yourself: press Advanced, then Go to Tubeline.',
    ),
  );
  const reset = button('Change Client ID or secret', 'link', async () => {
    if (!window.confirm('Remove the saved Client ID and secret? You will need to paste them again.')) return;
    state.cfg = { ...state.cfg, ...(await window.tube.clearCredentials()) };
    state.account = null;
    renderAccount();
    setupView();
  });
  p.append(reset);
  content.replaceChildren(p);
  content.scrollTop = 0;
}

async function loadAccount() {
  const res = await window.tube.api('me');
  if (res.ok) {
    state.account = res.data;
    renderAccount();
  }
}

/* ------------------------------------------------------------------- player */

const inList = (list) => !!state.current && state.library[list].some((x) => x.id === state.current.id);
const playerVisible = () => !playerEl.hidden && !playerEl.classList.contains('parked');

function actionButton(iconName, label, onClick) {
  const b = button('', 'act', onClick);
  const text = el('span', null, label);
  b.append(icon(iconName), text);
  return { btn: b, text };
}

function buildPlayer(v) {
  const inner = el('div', 'player-inner');

  const backRow = el('div', 'back-row');
  const back = button('', 'act', goBack);
  back.append(icon('back'), el('span', null, 'Back'));
  backRow.append(back);

  const frame = el('div', 'frame');
  const f = document.createElement('iframe');
  f.src = `https://www.youtube.com/embed/${v.id}?autoplay=1&rel=0&playsinline=1`;
  f.title = v.title;
  f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  f.allowFullscreen = true;
  f.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.append(f);

  const fav = actionButton('star', 'Favourite', () => toggleCurrent('favourites'));
  const later = actionButton('clock', 'Watch later', () => toggleCurrent('watchLater'));
  const pip = actionButton('pip', 'Picture in picture', togglePip);
  const yt = actionButton('external', 'Open on YouTube', () =>
    window.tube.openExternal(`https://www.youtube.com/watch?v=${v.id}`),
  );
  const actions = el('div', 'actions');
  actions.append(fav.btn, later.btn, pip.btn, yt.btn);

  state.ui = { fav, later, pip };
  inner.append(backRow, frame, el('h1', null, v.title), el('p', 'channel', v.channel), actions);
  return inner;
}

function updateActions() {
  const ui = state.ui;
  if (!ui || !state.current) return;
  const fav = inList('favourites');
  const later = inList('watchLater');
  ui.fav.btn.classList.toggle('on', fav);
  ui.fav.text.textContent = fav ? 'Favourited' : 'Favourite';
  ui.later.btn.classList.toggle('on', later);
  ui.later.text.textContent = later ? 'In watch later' : 'Watch later';
  ui.pip.btn.classList.toggle('on', state.pipActive);
}

function updateChip() {
  $('#pipchip').hidden = !(state.current && state.pipActive && !playerVisible());
}

function showPlayer() {
  content.hidden = true;
  playerEl.hidden = false;
  playerEl.classList.remove('parked');
  playerEl.inert = false;
  updateActions();
  updateChip();
}

function stopPlayer() {
  playerEl.hidden = true;
  playerEl.classList.remove('parked');
  playerEl.replaceChildren();
  state.current = null;
  state.pipActive = false;
  state.ui = null;
  updateChip();
}

/** Called whenever the user leaves the player. Keeps a picture-in-picture video alive off-screen. */
function leavePlayer() {
  content.hidden = false;
  if (state.current && state.pipActive) {
    playerEl.hidden = false;
    playerEl.classList.add('parked');
    playerEl.inert = true;
  } else {
    stopPlayer();
  }
  updateChip();
}

function openPlayer(v) {
  if (!VIDEO_ID.test(v.id)) return;
  if (!playerVisible()) state.returnTo = { view: state.view, scroll: content.scrollTop };
  state.current = { id: v.id, title: v.title || v.id, channel: v.channel || '' };
  state.pipActive = false;
  playerEl.replaceChildren(buildPlayer(state.current));
  showPlayer();
}

function goBack() {
  if (playerVisible()) {
    const r = state.returnTo || { view: { name: 'home' }, scroll: 0 };
    navigate(r.view);
    requestAnimationFrame(() => {
      content.scrollTop = r.scroll;
    });
  } else if (state.view.name === 'playlist') {
    navigate({ name: 'playlists' });
  }
}

async function toggleCurrent(list) {
  if (!state.current) {
    toast('Open a video first.');
    return;
  }
  const had = inList(list);
  state.library = await window.tube.toggleItem(list, state.current);
  updateActions();
  const name = list === 'favourites' ? 'favourites' : 'watch later';
  toast(had ? `Removed from ${name}` : `Added to ${name}`);
}

async function togglePip() {
  if (!state.current) {
    toast('Open a video first.');
    return;
  }
  const r = await window.tube.pip();
  if (r === 'entered') {
    state.pipActive = true;
    toast('Picture-in-picture is on. You can keep browsing.');
  } else if (r === 'exited') {
    state.pipActive = false;
  } else if (r === 'not-ready') {
    toast('Press play first, then try again.');
  } else {
    toast("Picture-in-picture isn't available for this video.");
  }
  updateActions();
  updateChip();
}

$('#chipOpen').addEventListener('click', showPlayer);
$('#chipStop').addEventListener('click', stopPlayer);

/* ------------------------------------------------------------ app plumbing */

$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#q').value.trim();
  if (q) navigate({ name: 'search', q });
});

function renderTheme() {
  const b = $('#themeBtn');
  b.replaceChildren(icon('moon'), el('span', null, 'Switch theme'));
}
$('#themeBtn').addEventListener('click', () => window.tube.toggleTheme());

window.tube.onCommand((name) => {
  switch (name) {
    case 'search':
      $('#q').focus();
      $('#q').select();
      break;
    case 'home':
      navigate({ name: 'home' });
      break;
    case 'library':
      navigate({ name: 'later' });
      break;
    case 'back':
      goBack();
      break;
    case 'pip':
      togglePip();
      break;
    case 'fav':
      toggleCurrent('favourites');
      break;
    case 'later':
      toggleCurrent('watchLater');
      break;
    default:
      break;
  }
});

async function start() {
  state.cfg = await window.tube.init();
  state.library = state.cfg.library;
  document.body.classList.add(state.cfg.platform);
  renderTheme();
  renderNav();
  renderAccount();
  if (!state.cfg.configured) setupView();
  else if (!state.cfg.signedIn) signInView();
  else {
    navigate({ name: 'home' });
    loadAccount();
  }
}

start();
