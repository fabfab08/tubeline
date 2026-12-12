'use strict';

const EMPTY = {
  watchLater: 'Nothing saved yet. Press the clock button while watching a video to queue it for later.',
  favourites: 'No favourites yet. Press the star button while watching a video to keep it here.',
};

let library = { favourites: [], watchLater: [] };
let current = 'watchLater';

const listEl = document.getElementById('list');

function render() {
  for (const tab of document.querySelectorAll('.tab')) {
    const name = tab.dataset.list;
    tab.setAttribute('aria-selected', String(name === current));
    tab.querySelector('.count').textContent = library[name].length || '';
  }

  listEl.replaceChildren();
  const items = library[current];
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = EMPTY[current];
    listEl.append(li);
    return;
  }

  for (const item of items) {
    const li = document.createElement('li');

    const open = document.createElement('button');
    open.className = 'open';
    open.addEventListener('click', () => window.tube.action('open', item.id));

    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = `https://i.ytimg.com/vi/${encodeURIComponent(item.id)}/mqdefault.jpg`;

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = item.title;

    open.append(img, name);

    const remove = document.createElement('button');
    remove.className = 'remove';
    remove.title = 'Remove';
    remove.setAttribute('aria-label', `Remove ${item.title}`);
    remove.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    remove.addEventListener('click', () => window.tube.action('remove', { list: current, id: item.id }));

    li.append(open, remove);
    listEl.append(li);
  }
}

for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => {
    current = tab.dataset.list;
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

render();
window.tube.ready();
