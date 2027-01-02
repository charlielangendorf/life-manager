// The passphrase on Money. Anything about money is scrambled before it leaves
// this device, so the files on GitHub can't be read by anyone who opens them.
//
// There are two keys. The open half only scrambles, and sits in money-lock.json
// where the bank job can use it. The other half unscrambles. It's in the same
// file, itself scrambled with the passphrase. A device that was given the
// passphrase keeps that half, in a form the browser will use but not hand out.
// The passphrase isn't kept anywhere.
import { loadSettings, saveSettings } from './store.js';

const EC = { name: 'ECDH', namedCurve: 'P-256' };
const ROUNDS = 600000; // makes guessing passphrases slow
export const SHORTEST = 12;

const { subtle } = globalThis.crypto;
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const toBytes = (text) => new TextEncoder().encode(text);
const toText = (bytes) => new TextDecoder().decode(bytes);
const unpack = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function pack(buffer) {
  let bin = '';
  for (const b of new Uint8Array(buffer)) bin += String.fromCharCode(b);
  return btoa(bin);
}

// ---- scrambling ----

// Both sides arrive at the same key for one message: one from a throwaway key
// and the open half, the other from the secret half and what was thrown away.
async function messageKey(priv, pub, once, label) {
  const bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const base = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: once, info: toBytes(`life-manager ${label}`) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// `to` is { id, pub }. The bank job has the same few lines (bank-job/bank.mjs).
export async function seal(to, label, value) {
  const pair = await subtle.generateKey(EC, false, ['deriveBits']);
  const once = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const pub = await subtle.importKey('raw', unpack(to.pub), EC, false, []);
  const iv = random(12);
  const data = await subtle.encrypt({ name: 'AES-GCM', iv }, await messageKey(pair.privateKey, pub, once, label), toBytes(JSON.stringify(value)));
  return { to: to.id, once: pack(once), iv: pack(iv), data: pack(data) };
}

export async function open(key, label, box) {
  const once = unpack(box.once);
  const pub = await subtle.importKey('raw', once, EC, false, []);
  const data = await subtle.decrypt({ name: 'AES-GCM', iv: unpack(box.iv) }, await messageKey(key.priv, pub, once, label), unpack(box.data));
  return JSON.parse(toText(data));
}

// ---- the passphrase ----

async function phraseKey(phrase, salt, rounds) {
  const base = await subtle.importKey('raw', toBytes(phrase.normalize('NFKC').trim()), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// What a device keeps. `false`: the browser never gives this half out again.
const deviceKey = async (id, pub, jwk) => ({ id, pub, priv: await subtle.importKey('jwk', jwk, EC, false, ['deriveBits']) });

export async function makeLock(phrase) {
  const pair = await subtle.generateKey(EC, true, ['deriveBits']);
  const raw = await subtle.exportKey('raw', pair.publicKey);
  const jwk = await subtle.exportKey('jwk', pair.privateKey);
  const id = pack(await subtle.digest('SHA-256', raw)).slice(0, 16);
  const [salt, iv] = [random(16), random(12)];
  const data = await subtle.encrypt({ name: 'AES-GCM', iv }, await phraseKey(phrase, salt, ROUNDS), toBytes(JSON.stringify(jwk)));
  const pub = pack(raw);
  return {
    lock: { v: 1, id, pub, salt: pack(salt), rounds: ROUNDS, iv: pack(iv), data: pack(data) },
    key: await deviceKey(id, pub, jwk),
  };
}

export async function useLock(lock, phrase) {
  let jwk;
  try {
    const key = await phraseKey(phrase, unpack(lock.salt), lock.rounds);
    jwk = JSON.parse(toText(await subtle.decrypt({ name: 'AES-GCM', iv: unpack(lock.iv) }, key, unpack(lock.data))));
  } catch {
    throw new Error('That passphrase doesn’t open Money');
  }
  return deviceKey(lock.id, lock.pub, jwk);
}

// ---- this device ----

// The browser's own store can hold a key without showing it to the page.
function shelf(mode, run) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('lifeman', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const did = run(db.transaction('keys', mode).objectStore('keys'));
      did.onsuccess = () => { resolve(did.result); db.close(); };
      did.onerror = () => { reject(did.error); db.close(); };
    };
  });
}

let held = null; // this device's key, once it's been looked up

export const hasLock = () => Boolean(loadSettings().lock);
export function isLocked() {
  const { lock, lockKey } = loadSettings();
  return Boolean(lock) && lock.id !== lockKey;
}

export async function deviceHas() {
  const { lock, lockKey } = loadSettings();
  if (!lock || lock.id !== lockKey) return null;
  if (held?.id === lock.id) return held;
  const found = await shelf('readonly', (s) => s.get('money')).catch(() => null);
  held = found?.id === lock.id ? found : null;
  if (!held) saveSettings({ lockKey: '' }); // the browser cleared it: ask again
  return held;
}

export async function keepKey(lock, key) {
  held = key;
  await shelf('readwrite', (s) => s.put(key, 'money')).catch(() => {}); // then it's only good until the page closes
  saveSettings({ lock, lockKey: key.id });
}

// `all` forgets that there's a lock too, for signing out.
export async function dropKey({ all = false } = {}) {
  held = null;
  saveSettings({ lockKey: '', ...(all && { lock: null }) });
  await shelf('readwrite', (s) => s.delete('money')).catch(() => {});
}

// The lock as it is on GitHub. A missing one is ignored: taking the file away
// must never be enough to have Money saved in the open again. Returns whether
// this device needs the passphrase now and didn't before.
export function learnLock(lock) {
  if (!lock?.id || !lock.pub) return false;
  const before = isLocked();
  if (loadSettings().lock?.id !== lock.id) saveSettings({ lock });
  return isLocked() && !before;
}

// ---- Money's own files ----

const MARK = 'locked '; // an older copy of the app can't read this, so it can't overwrite it either
export const isSealed = (text) => text.startsWith(MARK);

export async function sealMoney(doc) {
  const key = await deviceHas();
  if (!key) throw new Error('Money is locked on this device');
  return MARK + JSON.stringify(await seal(key, 'money', doc));
}

// null when this device can't open it.
export async function openBox(label, box) {
  const key = await deviceHas();
  return key && box?.to === key.id ? open(key, label, box) : null;
}
export const openMoney = (text) => openBox('money', JSON.parse(text.slice(MARK.length)));
