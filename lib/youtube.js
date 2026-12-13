'use strict';
// Thin wrapper over the YouTube Data API v3 (read-only).
// Quota costs: search = 100 units, everything else = 1 unit. Default quota is 10,000 a day.
const oauth = require('./oauth');

const BASE = 'https://www.googleapis.com/youtube/v3/';
const PAGE = 24;
const FEED_TTL = 10 * 60 * 1000;

class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

async function call(endpoint, params, retried = false) {
  const token = await oauth.getAccessToken();
  const url = new URL(endpoint, BASE);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401 && !retried) {
    oauth.invalidateAccessToken();
    return call(endpoint, params, true);
  }
  const json = await res.json().catch(() => ({}));
  if (res.ok) return json;

  const reason = json.error?.errors?.[0]?.reason || json.error?.status || String(res.status);
  switch (reason) {
    case 'quotaExceeded':
    case 'rateLimitExceeded':
    case 'dailyLimitExceeded':
      throw new ApiError("Your app's daily YouTube limit is used up (searches use the most). It resets at midnight Pacific time.", 'quota');
    case 'accessNotConfigured':
    case 'SERVICE_DISABLED':
      throw new ApiError('The YouTube Data API v3 is not switched on for your Google Cloud project. Enable it, wait a minute, then try again.', 'api-disabled');
    case 'insufficientPermissions':
    case 'UNAUTHENTICATED':
      throw new oauth.AuthError('Tubeline needs permission to read your YouTube data. Please sign in again.');
    default:
      throw new ApiError(json.error?.message || `YouTube returned an error (${res.status}).`, reason);
  }
}

/* ------------------------------------------------------------------ helpers */

function duration(iso) {
  if (iso === 'P0D') return 'LIVE';
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso || '');
  if (!m) return '';
  const [d, h, mi, s] = [m[1], m[2], m[3], m[4]].map((x) => Number(x || 0));
  const hours = d * 24 + h;
  const two = (n) => String(n).padStart(2, '0');
  return hours ? `${hours}:${two(mi)}:${two(s)}` : `${mi}:${two(s)}`;
}

function normalize(v) {
  return {
    id: v.id,
    title: v.snippet?.title || '',
    channel: v.snippet?.channelTitle || '',
    published: v.snippet?.publishedAt || '',
    duration: duration(v.contentDetails?.duration),
  };
}

/** Turn a list of video ids into full video objects (drops private and deleted ones). */
async function hydrate(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const json = await call('videos', { part: 'snippet,contentDetails', id: chunk.join(',') });
    const byId = new Map((json.items || []).map((v) => [v.id, normalize(v)]));
    for (const id of chunk) if (byId.has(id)) out.push(byId.get(id));
  }
  return out;
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

/* ---------------------------------------------------------------- endpoints */

async function search(q, pageToken) {
  const query = String(q || '').trim();
  if (!query) return { videos: [], next: null };
  const json = await call('search', { part: 'snippet', type: 'video', maxResults: PAGE, q: query, pageToken });
  const ids = (json.items || []).map((it) => it.id?.videoId).filter(Boolean);
  return { videos: await hydrate(ids), next: json.nextPageToken || null };
}

async function liked(pageToken) {
  const json = await call('videos', { part: 'snippet,contentDetails', myRating: 'like', maxResults: PAGE, pageToken });
  return { videos: (json.items || []).map(normalize), next: json.nextPageToken || null };
}

async function playlists() {
  const out = [];
  let page;
  do {
    const json = await call('playlists', { part: 'snippet,contentDetails', mine: 'true', maxResults: 50, pageToken: page });
    for (const p of json.items || []) {
      out.push({ id: p.id, title: p.snippet?.title || 'Untitled', count: p.contentDetails?.itemCount ?? 0 });
    }
    page = json.nextPageToken;
  } while (page && out.length < 200);
  return out;
}

async function playlistItems(playlistId, pageToken) {
  if (!/^[\w-]{10,64}$/.test(playlistId)) throw new ApiError('That playlist id is not valid.', 'bad-request');
  const json = await call('playlistItems', { part: 'contentDetails', playlistId, maxResults: PAGE, pageToken });
  const ids = (json.items || []).map((it) => it.contentDetails?.videoId).filter(Boolean);
  return { videos: await hydrate(ids), next: json.nextPageToken || null };
}

let feedCache = null;

async function feed(force) {
  if (!force && feedCache && Date.now() - feedCache.at < FEED_TTL) return { videos: feedCache.videos, next: null };

  const channels = [];
  let page;
  do {
    const json = await call('subscriptions', { part: 'snippet', mine: 'true', maxResults: 50, pageToken: page });
    for (const it of json.items || []) {
      const id = it.snippet?.resourceId?.channelId;
      if (id) channels.push(id);
    }
    page = json.nextPageToken;
  } while (page && channels.length < 100);

  const entries = [];
  await pool(channels, 6, async (channelId) => {
    if (!/^UC[\w-]{22}$/.test(channelId)) return;
    try {
      // A channel's uploads playlist id is its channel id with "UC" swapped for "UU".
      const json = await call('playlistItems', { part: 'contentDetails', playlistId: `UU${channelId.slice(2)}`, maxResults: 4 });
      for (const it of json.items || []) {
        if (it.contentDetails?.videoId) {
          entries.push({ id: it.contentDetails.videoId, at: it.contentDetails.videoPublishedAt || '' });
        }
      }
    } catch (err) {
      if (err.code === 'quota' || err.code === 'auth' || err.code === 'api-disabled') throw err;
      // A single unavailable channel should not break the whole feed.
    }
  });

  entries.sort((a, b) => b.at.localeCompare(a.at));
  const ids = [...new Set(entries.map((e) => e.id))].slice(0, 48);
  const videos = await hydrate(ids);
  feedCache = { at: Date.now(), videos };
  return { videos, next: null };
}

async function me() {
  const json = await call('channels', { part: 'snippet', mine: 'true' });
  const c = json.items?.[0];
  return { name: c?.snippet?.title || 'Signed in', avatar: c?.snippet?.thumbnails?.default?.url || '' };
}

const clearCache = () => {
  feedCache = null;
};

module.exports = { search, liked, playlists, playlistItems, feed, me, clearCache };
