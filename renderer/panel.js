'use strict';

const EMPTY = {
  watchLater: 'Nothing saved yet. Press the clock button while watching a video to queue it for later.',
  favourites: 'No favourites yet. Press the star button while watching a video to keep it here.',
};

let library = { favourites: [], watchLater: [] };
let profiles = { list: [], active: 'default' };
let tab = 'watchLater';
let renaming = null;

const listEl = document.getElementById('list');
const noteEl = document.getElementById('note');

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function btn(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function renderLibrary() {
  noteEl.hidden = true;
  const items = library[tab];
  if (!items.length) {
    listEl.append(el('li', 'empty', EMPTY[tab]));
    return;
  }
  for (const item of items) {
    const li = el('li');

    const open = el('button', 'open');
    open.type = 'button';
    open.addEventListener('click', () => window.tube.action('open', item.id));
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = `https://i.ytimg.com/vi/${encodeURIComponent(item.id)}/mqdefault.jpg`;
    open.append(img, el('span', 'name', item.title));

    const remove = el('button', 'remove');
    remove.type = 'button';
    remove.title = 'Remove';
    remove.setAttribute('aria-label', `Remove ${item.title}`);
    remove.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    remove.addEventListener('click', () => window.tube.action('remove', { list: tab, id: item.id }));

    li.append(open, remove);
    listEl.append(li);
  }
}

function renderProfiles() {
  noteEl.hidden = false;
  noteEl.textContent =
    'Each profile has its own YouTube cookies, so its account, watch history and settings stay separate, along with its own watch later and favourites.';

  for (const p of profiles.list) {
    const active = p.id === profiles.active;
    const li = el('li', `profile-row${active ? ' active' : ''}`);

    const top = el('div', 'row');
    if (renaming === p.id) {
      const input = el('input');
      input.type = 'text';
      input.maxLength = 30;
      input.value = p.name;
      input.setAttribute('aria-label', 'Profile name');
      const commit = () => {
        const v = input.value.trim();
        renaming = null;
        if (v && v !== p.name) window.tube.renameProfile(p.id, v);
        else render();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          e.stopPropagation();
          renaming = null;
          render();
        }
      });
      top.append(input, btn('Save', 'small', commit));
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
    } else {
      const name = btn(p.name, 'pname', () => !active && window.tube.switchProfile(p.id));
      name.title = active ? 'Current profile' : `Switch to ${p.name}`;
      top.append(name);
      if (active) top.append(el('span', 'badge', 'Active'));
    }
    li.append(top);

    if (renaming !== p.id) {
      const actions = el('div', 'row');
      if (!active) actions.append(btn('Switch', 'small', () => window.tube.switchProfile(p.id)));
      actions.append(
        btn('Rename', 'small', () => {
          renaming = p.id;
          render();
        }),
        btn('Sign in with Chrome', 'small', () => window.tube.openInChrome(p.id)),
      );
      if (p.id !== 'default') actions.append(btn('Delete', 'small danger', () => window.tube.deleteProfile(p.id)));
      li.append(actions);
    }
    listEl.append(li);
  }

  const add = el('li');
  add.style.display = 'block';
  const form = el('form', 'add');
  const input = el('input');
  input.type = 'text';
  input.maxLength = 30;
  input.placeholder = 'New profile name';
  input.setAttribute('aria-label', 'New profile name');
  const submit = el('button', 'small', 'Add profile');
  submit.type = 'submit';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (v) {
      window.tube.addProfile(v);
      input.value = '';
    }
  });
  form.append(input, submit);
  add.append(
    form,
    el(
      'p',
      'hint',
      'Google blocks sign-in inside apps like Tubeline. “Sign in with Chrome” opens this profile in Google Chrome instead, with its own separate account and history.',
    ),
  );
  listEl.append(add);
}

function render() {
  for (const t of document.querySelectorAll('.tab')) {
    const name = t.dataset.tab;
    t.setAttribute('aria-selected', String(name === tab));
    const count = t.querySelector('.count');
    if (count) count.textContent = library[name]?.length || '';
  }
  listEl.replaceChildren();
  if (tab === 'profiles') renderProfiles();
  else renderLibrary();
}

for (const t of document.querySelectorAll('.tab')) {
  t.addEventListener('click', () => {
    tab = t.dataset.tab;
    renaming = null;
    render();
  });
}

document.getElementById('close').addEventListener('click', () => window.tube.action('close-panel'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.tube.action('close-panel');
});

window.tube.onLibrary((l) => {
  library = l;
  render();
});
window.tube.onProfiles((p) => {
  profiles = p;
  if (renaming && !p.list.some((x) => x.id === renaming)) renaming = null;
  render();
});
window.tube.onTab((t) => {
  tab = t;
  renaming = null;
  render();
});

render();
window.tube.ready();
