'use strict';

const $ = (id) => document.getElementById(id);

document.body.classList.add(window.tube.platform);

for (const b of document.querySelectorAll('[data-action]')) {
  b.addEventListener('click', () => window.tube.action(b.dataset.action));
}

window.tube.onFullscreen((fs) => document.body.classList.toggle('fs', !!fs));

window.tube.onState((s) => {
  $('back').disabled = !s.canBack;
  $('forward').disabled = !s.canForward;
  $('reload').classList.toggle('loading', !!s.loading);

  $('fav').disabled = !s.isVideo;
  $('later').disabled = !s.isVideo;
  $('fav').classList.toggle('on', s.inFav);
  $('later').classList.toggle('on', s.inLater);
  $('fav').title = s.inFav ? 'Remove from favourites' : 'Favourite this video';
  $('later').title = s.inLater ? 'Remove from watch later' : 'Watch later';
  $('library').classList.toggle('on', s.panelOpen);

  $('title').textContent = s.title || 'YouTube';
  $('profileName').textContent = s.profileName || 'Default';
  $('profile').title = `Profile: ${s.profileName || 'Default'}. Click to switch or manage.`;
});

window.tube.ready();
