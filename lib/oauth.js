'use strict';
// Google sign-in for desktop apps: the sign-in page opens in the user's normal
// browser, Google sends the browser back to a one-off local address, and the
// app swaps the returned code for tokens (PKCE, no password ever seen here).
const http = require('http');
const crypto = require('crypto');
const { shell } = require('electron');
const store = require('./store');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';

class AuthError extends Error {
  constructor(message) {
    super(message);
    this.code = 'auth';
  }
}

const b64url = (buf) => buf.toString('base64url');

async function tokenRequest(params) {
  const s = store.getSecrets();
  const body = new URLSearchParams({ client_id: s.clientId, client_secret: s.clientSecret, ...params });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error_description || json.error || `Google returned ${res.status}`);
    err.oauth = json.error;
    throw err;
  }
  return json;
}

function saveTokens(t) {
  const previous = store.getSecrets().tokens || {};
  store.setSecrets({
    tokens: {
      access_token: t.access_token,
      expiry: Date.now() + (Number(t.expires_in) || 3600) * 1000,
      refresh_token: t.refresh_token || previous.refresh_token,
    },
  });
}

const resultPage = (ok) =>
  `<!doctype html><meta charset="utf-8"><title>Tubeline</title>` +
  `<body style="font:16px system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#0f0f0f;color:#f1f1f1">` +
  `<div style="text-align:center"><h1>${ok ? 'You are signed in' : 'Sign-in did not finish'}</h1>` +
  `<p>${ok ? 'You can close this tab and go back to Tubeline.' : 'Go back to Tubeline and try again.'}</p></div></body>`;

function waitForCode(server, state, timeoutMs) {
  let timer;
  let rejectPending;
  const promise = new Promise((resolve, reject) => {
    rejectPending = reject;
    timer = setTimeout(() => reject(new Error('Sign-in timed out. Please try again.')), timeoutMs);
    server.on('request', (req, res) => {
      if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host || '')) {
        res.writeHead(403).end();
        return;
      }
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const googleError = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const ok = !googleError && !!code && url.searchParams.get('state') === state;
      res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(resultPage(ok));
      clearTimeout(timer);
      if (ok) resolve(code);
      else {
        const err = new Error(googleError ? `Google said: ${googleError}` : 'The sign-in response was not valid.');
        err.oauth = googleError || undefined;
        reject(err);
      }
    });
  });
  return {
    promise,
    cancel: (message) => {
      clearTimeout(timer);
      rejectPending(new Error(message));
    },
  };
}

let active = null;

async function signIn() {
  if (active) throw new Error('A sign-in is already open in your browser.');
  const s = store.getSecrets();
  if (!s.clientId || !s.clientSecret) throw new Error('Add your Google Client ID and secret first.');

  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const redirect = `http://127.0.0.1:${server.address().port}/callback`;
  const waiter = waitForCode(server, state, 5 * 60 * 1000);
  waiter.promise.catch(() => {});
  active = waiter;

  try {
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: s.clientId,
      redirect_uri: redirect,
      response_type: 'code',
      scope: SCOPE,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      access_type: 'offline',
      prompt: 'consent',
    }).toString();
    await shell.openExternal(url.toString());
    const code = await waiter.promise;
    const tokens = await tokenRequest({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
    });
    saveTokens(tokens);
  } finally {
    active = null;
    waiter.cancel('closed');
    waiter.promise.catch(() => {});
    server.close();
    server.closeAllConnections?.();
  }
}

function cancelSignIn() {
  if (active) active.cancel('Sign-in cancelled.');
}

const isSignedIn = () => !!store.getSecrets().tokens?.refresh_token;

let refreshing = null;

function refresh() {
  if (!refreshing) {
    refreshing = (async () => {
      const tokens = store.getSecrets().tokens;
      if (!tokens?.refresh_token) throw new AuthError('Please sign in to continue.');
      try {
        const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
        saveTokens(t);
        return t.access_token;
      } catch (err) {
        if (err.oauth === 'invalid_grant') {
          store.clearTokens();
          throw new AuthError('Your Google sign-in expired, which Google does for apps in testing mode about every 7 days. Please sign in again.');
        }
        throw err;
      }
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

async function getAccessToken() {
  const tokens = store.getSecrets().tokens;
  if (!tokens?.refresh_token) throw new AuthError('Please sign in to continue.');
  if (tokens.access_token && tokens.expiry - 60_000 > Date.now()) return tokens.access_token;
  return refresh();
}

function invalidateAccessToken() {
  const tokens = store.getSecrets().tokens;
  if (tokens) store.setSecrets({ tokens: { ...tokens, expiry: 0 } });
}

async function signOut() {
  const tokens = store.getSecrets().tokens;
  store.clearTokens();
  const token = tokens?.refresh_token || tokens?.access_token;
  if (token) {
    try {
      await fetch(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST' });
    } catch {
      /* revoking is best effort */
    }
  }
}

module.exports = {
  AuthError,
  signIn,
  cancelSignIn,
  signOut,
  isSignedIn,
  getAccessToken,
  invalidateAccessToken,
};
