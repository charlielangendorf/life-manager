// The login against a pretend Firebase and GitHub. No network, no real password
// and no real token involved. Run: node test/login.mjs
import assert from 'node:assert/strict';
import './stubs.mjs';

const EMAIL = 'someone@example.com';
const PASSWORD = 'pretend password';
let kept = null;               // what the login remembers
let goodTokens = ['token-1'];  // the ones GitHub accepts
let down = false;
let broken = 0;                // answer the record with this error
let uses = 1;                  // each refresh hands out a new one
const files = new Map();
const calls = [];

const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body });
const refuse = (status, message) => reply(status, { error: { code: status, message } });

const PLACES = {
  'identitytoolkit.googleapis.com': ({ pathname }, body) => {
    if (pathname.endsWith(':sendOobCode')) return reply(200, { email: body.email });
    if (body.password === 'again and again') return refuse(400, 'TOO_MANY_ATTEMPTS_TRY_LATER : Access has been turned off for a while.');
    if (body.email !== EMAIL || body.password !== PASSWORD) return refuse(400, 'INVALID_LOGIN_CREDENTIALS');
    return reply(200, { idToken: 'id-1', refreshToken: `refresh-${uses}`, expiresIn: '3600', localId: 'me', email: EMAIL });
  },
  'securetoken.googleapis.com': (url, body) => {
    if (body.get('grant_type') !== 'refresh_token' || body.get('refresh_token') !== `refresh-${uses}`) return refuse(400, 'TOKEN_EXPIRED');
    uses += 1;
    return reply(200, { id_token: 'id-1', refresh_token: `refresh-${uses}`, expires_in: '3600', user_id: 'me' });
  },
  'firestore.googleapis.com': ({ pathname }, body, { method, headers }) => {
    assert.equal(pathname, '/v1/projects/pretend/databases/(default)/documents/connections/me');
    if (broken || headers.Authorization !== 'Bearer id-1') return refuse(broken || 403, 'Missing or insufficient permissions.');
    if (method === 'PATCH') kept = body.fields;
    return kept ? reply(200, { fields: kept }) : refuse(404, 'Document not found.');
  },
  'api.github.com': ({ pathname }, body, { method, headers }) => {
    if (!goodTokens.includes(headers.Authorization.slice(7))) return reply(401, { message: 'Bad credentials' });
    const name = pathname.split('/contents/')[1];
    if (!name) return reply(200);
    if (method === 'PUT') {
      files.set(name, { sha: `s${calls.length}`, content: body.content });
      return reply(200, { content: { sha: files.get(name).sha } });
    }
    return files.has(name) ? reply(200, files.get(name)) : reply(404);
  },
};

globalThis.fetch = async (address, options = {}) => {
  if (down) throw new TypeError('Failed to fetch');
  const url = new URL(address);
  calls.push(`${url.hostname} ${options.method || 'GET'}`);
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
  return PLACES[url.hostname](url, body, { headers: {}, ...options });
};

const { LOGIN } = await import('../src/config.js');
const { store, loadSettings, saveSettings } = await import('../src/store.js');
const { sync } = await import('../src/github.js');
const { loginReady, signedIn, signIn, signOut, saveConnection, allSaved, sendReset } = await import('../src/login.js');
store.subscribe((changes) => changes.forEach((c) => c.verb !== 'merge' && sync.noteChange(c)));

Object.assign(LOGIN, { key: '', project: '' });
assert.equal(loginReady(), false);
Object.assign(LOGIN, { key: 'pretend-key', project: 'pretend' });
assert.equal(loginReady(), true);

// ---- turned away, with nothing left behind ----
await assert.rejects(signIn(EMAIL, 'nope'), /don’t match/);
await assert.rejects(signIn(EMAIL, 'again and again'), /Too many tries/);
down = true;
await assert.rejects(signIn(EMAIL, PASSWORD), /online/);
down = false;
broken = 403;
await assert.rejects(signIn(EMAIL, PASSWORD), /error 403/);
broken = 0;
assert.deepEqual([signedIn(), sync.configured()], ['', false]);

// ---- the very first time: there's no connection to hand over yet ----
assert.equal(await signIn(EMAIL, PASSWORD), 'empty');
assert.deepEqual([signedIn(), sync.configured(), kept], [EMAIL, false, null]);
signOut();
assert.equal(signedIn(), '');

// ---- a device that's connected already passes its connection on ----
saveSettings({ owner: 'someone', repo: 'life-data', token: 'token-1' });
assert.equal(await signIn(EMAIL, PASSWORD), 'kept');
assert.equal(kept.token.stringValue, 'token-1');
assert.equal(await sync.pull(), true);
store.add({ title: 'Water the plants' });
await sync.flush();
assert.equal(sync.status, 'saved');
assert.equal(JSON.stringify(loadSettings()).includes(PASSWORD), false); // the password is never kept

// ---- signing out leaves nothing on the device, and loses nothing ----
assert.equal(await allSaved(), true);
signOut();
assert.deepEqual([store.entities.length, sync.configured(), loadSettings().token, loadSettings().login], [0, false, '', null]);

// ---- a new device needs only the email and password ----
assert.equal(await signIn(EMAIL, PASSWORD), 'ready');
assert.deepEqual([sync.config().owner, sync.config().repo], ['someone', 'life-data']);
assert.equal(await sync.pull(), true);
assert.deepEqual(store.entities.map((e) => e.title), ['Water the plants']);

// ---- unsaved work is noticed before signing out ----
down = true;
store.add({ title: 'Written on a train' });
assert.equal(await allSaved(), false);
down = false;
assert.equal(await allSaved(), true);

// ---- a token replaced on another device is picked up by itself, an hour later too ----
const later = Date.now;
Date.now = () => later() + 2 * 3600000;
goodTokens = ['token-2'];
kept.token.stringValue = 'token-2';
assert.equal(await sync.pull(), true);
assert.equal(sync.config().token, 'token-2');
assert.equal(loadSettings().login.refresh, 'refresh-2');
goodTokens = ['token-3'];
kept.token.stringValue = 'token-3';
store.add({ title: 'Saved with the new one' });
await sync.flush();
assert.deepEqual([sync.status, sync.config().token], ['saved', 'token-3']);

// ---- and if there's no newer one, it says so once instead of going round ----
goodTokens = [];
calls.length = 0;
assert.equal(await sync.pull(), false);
assert.equal(sync.statusDetail, 'GitHub didn’t accept the token');
assert.equal(calls.filter((c) => c.startsWith('firestore')).length, 1);

// ---- putting a new token in reaches the login ----
goodTokens = ['token-4'];
saveSettings({ token: 'token-4' });
sync.resetConnection();
assert.equal(await sync.pull(), true);
await saveConnection();
assert.equal(kept.token.stringValue, 'token-4');

// ---- an ended login doesn't get in the way of a working token ----
Date.now = () => later() + 9 * 3600000;
uses += 1; // this device's one no longer counts
await assert.rejects(saveConnection(), /Sign in again/);
assert.equal(await sync.pull(), true);

await sendReset(EMAIL);
console.log('All login tests passed.');
process.exit(0);
