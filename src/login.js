// Signing in with an email and password, so a new device doesn't have to be given
// the GitHub token. Firebase checks the password and keeps one small record: which
// repo, and the token. Only the person it belongs to can read it (the rules are in
// the README). Nothing from the planner itself is ever sent there.
import { store, loadSettings, saveSettings } from './store.js';
import { sync } from './github.js';
import { setGoogle } from './google.js';
import { dropKey } from './lock.js';
import { clearBank } from './bank.js';
import { LOGIN } from './config.js';

const PARTS = ['owner', 'repo', 'branch', 'dir', 'token'];
const WRONG = 'That email and password don’t match';
const AGAIN = 'Sign in again in Settings';
const REASONS = {
  INVALID_LOGIN_CREDENTIALS: WRONG,
  EMAIL_NOT_FOUND: WRONG,
  INVALID_PASSWORD: WRONG,
  INVALID_EMAIL: 'That doesn’t look like an email address',
  MISSING_EMAIL: 'Fill in your email first',
  MISSING_PASSWORD: 'Fill in your password too',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many tries. Wait a few minutes, then try again',
  USER_DISABLED: 'This login has been turned off',
  TOKEN_EXPIRED: AGAIN,
  USER_NOT_FOUND: AGAIN,
  INVALID_REFRESH_TOKEN: AGAIN,
};

let pass = null; // proof of being signed in, good for an hour: { id, until }

export const loginReady = () => Boolean(LOGIN.key && LOGIN.project);
export const signedIn = () => loadSettings().login?.email || '';

async function ask(url, options) {
  let res;
  try {
    res = await fetch(url, { cache: 'no-store', ...options });
  } catch {
    throw new Error('Couldn’t reach the login. Are you online?');
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  // Codes can come with a note after them: "TOO_MANY_ATTEMPTS_TRY_LATER : …"
  const code = String(body.error?.message || '').split(' ')[0];
  throw Object.assign(new Error(REASONS[code] || `The login answered with error ${res.status}`), { status: res.status });
}

const post = (action, body) => ask(`https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${LOGIN.key}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const keep = (id, seconds) => { pass = { id, until: Date.now() + (Number(seconds) - 60) * 1000 }; };

async function proof() {
  if (pass?.until > Date.now()) return pass.id;
  const { login } = loadSettings();
  if (!login?.refresh) throw new Error(AGAIN);
  const now = await ask(`https://securetoken.googleapis.com/v1/token?key=${LOGIN.key}`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: login.refresh }),
  });
  keep(now.id_token, now.expires_in);
  saveSettings({ login: { ...login, refresh: now.refresh_token } });
  return pass.id;
}

// ---- the record ----

async function record(uid, options = {}) {
  const headers = { Authorization: `Bearer ${await proof()}`, ...(options.body && { 'Content-Type': 'application/json' }) };
  return ask(`https://firestore.googleapis.com/v1/projects/${LOGIN.project}/databases/(default)/documents/connections/${encodeURIComponent(uid)}`, { ...options, headers });
}

async function readConnection(uid) {
  try {
    const { fields } = await record(uid);
    return fields?.token?.stringValue ? Object.fromEntries(PARTS.map((k) => [k, fields[k]?.stringValue || ''])) : null;
  } catch (err) {
    if (err.status === 404) return null; // nothing kept yet
    throw err;
  }
}

export async function saveConnection() {
  const now = sync.config();
  await record(loadSettings().login.uid, {
    method: 'PATCH',
    body: JSON.stringify({ fields: Object.fromEntries(PARTS.map((k) => [k, { stringValue: now[k] }])) }),
  });
}

// ---- in and out ----

// 'ready': this device now has the connection. 'kept': it had one, and other
// devices can use it from now on. 'empty': there's no connection anywhere yet.
export async function signIn(email, password) {
  const me = await post('signInWithPassword', { email, password, returnSecureToken: true });
  keep(me.idToken, me.expiresIn);
  const found = await readConnection(me.localId);
  saveSettings({ ...found, login: { email: me.email || email, uid: me.localId, refresh: me.refreshToken } });
  if (found) {
    sync.resetConnection();
    return 'ready';
  }
  if (!sync.configured()) return 'empty';
  await saveConnection();
  return 'kept';
}

export const sendReset = (email) => post('sendOobCode', { requestType: 'PASSWORD_RESET', email });

// Is everything on this device also on GitHub?
export async function allSaved() {
  if (!sync.configured()) return !store.entities.length;
  if (!(await sync.pull())) return false;
  if (sync.dirty) await sync.flush();
  return !sync.dirty;
}

// Takes the planner off this device too, as someone else may use it next.
export function signOut() {
  pass = null;
  saveSettings({ login: null, ...Object.fromEntries(PARTS.map((k) => [k, ''])) });
  sync.resetConnection();
  store.clearLocal();
  setGoogle(null);
  clearBank();
  dropKey({ all: true });
}

// GitHub turned the token down: it may have been replaced on another device.
sync.renew = async () => {
  if (!loginReady() || !signedIn()) return false;
  const found = await readConnection(loadSettings().login.uid);
  if (!found || found.token === sync.config().token) return false;
  saveSettings(found);
  return true;
};
