// The passphrase on Money, alone and while syncing with a pretend GitHub.
// Run: node test/lock.mjs
import assert from 'node:assert/strict';
import './stubs.mjs';

const files = new Map(); // name -> { sha, text }
const commits = [];
let count = 0;
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
const put = (name, text) => files.set(name, { sha: `s${count += 1}`, text });
const text = (name) => files.get(name)?.text || '';

globalThis.fetch = async (url, options = {}) => {
  const name = new URL(url).pathname.split('/contents/')[1];
  if (!name) return reply(200, {});
  const file = files.get(name);
  if (options.method !== 'PUT') return file ? reply(200, { sha: file.sha, content: b64(file.text) }) : reply(404, {});
  const body = JSON.parse(options.body);
  if (file?.sha !== body.sha) return reply(409, { message: 'conflict' });
  put(name, Buffer.from(body.content, 'base64').toString('utf8'));
  commits.push(`${name}: ${body.message}`);
  return reply(200, { content: { sha: files.get(name).sha } });
};

const { store, saveSettings, loadSettings } = await import('../src/store.js');
const { sync, LOCK_FILE } = await import('../src/github.js');
const { makeLock, useLock, keepKey, dropKey, hasLock, isLocked, seal, open, learnLock } = await import('../src/lock.js');

// ---- the scrambling itself ----
const PHRASE = 'correct horse battery staple';
const { lock, key } = await makeLock(PHRASE);
const box = await seal(lock, 'money', { rent: 1450, note: 'für später' });
assert.deepEqual(await open(key, 'money', box), { rent: 1450, note: 'für später' });
assert.ok(!JSON.stringify(box).includes('1450'));
assert.notEqual((await seal(lock, 'money', 1)).data, (await seal(lock, 'money', 1)).data);
await assert.rejects(open(key, 'bank', box)); // one kind of file can't be passed off as another
const bent = { ...box, data: `${box.data[0] === 'A' ? 'B' : 'A'}${box.data.slice(1)}` };
await assert.rejects(open(key, 'money', bent)); // nor changed
await assert.rejects(useLock(lock, 'correct horse battery stapl'), /doesn’t open/);
const again = await useLock(lock, ` ${PHRASE} `); // spaces around it don't matter
assert.deepEqual(await open(again, 'money', box), { rent: 1450, note: 'für später' });
assert.equal(again.priv.extractable, false);
await assert.rejects(crypto.subtle.exportKey('jwk', again.priv));
assert.ok(!JSON.stringify(lock).includes(PHRASE));

// ---- a device that has Money in the open, then locks it ----
saveSettings({ token: 'pretend', owner: 'someone', repo: 'somewhere' });
store.subscribe((changes) => changes.forEach((c) => c.verb !== 'merge' && sync.noteChange(c)));
const rent = store.add({ type: 'finance', title: 'Rent', extra: { kind: 'bill', amount: 1450, dueDay: 1 } });
store.add({ title: 'Essay' });
await sync.pull();
await sync.flush();
assert.ok(text('finance.json').includes('1450'));

await sync.putSmall(LOCK_FILE, lock, 'Lock money');
await keepKey(lock, key);
sync.markDirty('finance.json', 'Lock money');
await sync.flush();
assert.ok(text('finance.json').startsWith('locked '));
assert.ok(!/1450|Rent/.test(text('finance.json')));
assert.throws(() => JSON.parse(text('finance.json'))); // so an older copy of the app stops instead of overwriting it
assert.ok(text('tasks.json').includes('Essay')); // nothing else is touched

// ---- names stay out of the history ----
commits.length = 0;
store.update(rent.id, { title: 'Rent on Elm Street' });
await sync.flush();
assert.deepEqual(commits, ['finance.json: Update money']);

// ---- nothing changed, nothing saved ----
commits.length = 0;
await sync.pull();
await sync.flush();
assert.deepEqual(commits, []);
assert.equal(sync.status, 'saved');

// ---- a new device: no Money until it has the passphrase, and the rest works ----
const first = { entities: structuredClone(store.entities), shas: { ...sync.shas } };
let told = 0;
sync.onLock = () => { told += 1; };
const become = (entities) => { store.entities = structuredClone(entities); sync.resetConnection(); };
await dropKey({ all: true });
become([]);
await sync.pull();
assert.equal(told, 1);
assert.equal(isLocked(), true);
assert.deepEqual(store.entities.map((e) => e.title), ['Essay']);
await sync.pull();
assert.equal(told, 1); // said once

// Whatever it does, the locked file isn't written over.
const was = text('finance.json');
commits.length = 0;
store.add({ type: 'finance', title: 'Phone', extra: { kind: 'bill', amount: 40, dueDay: 5 } });
store.add({ title: 'Laundry' });
await sync.flush();
await sync.pull();
await sync.flush();
assert.equal(text('finance.json'), was);
assert.deepEqual(commits, ['tasks.json: Add task "Laundry"']);
assert.equal(sync.status, 'saved');

// Unlocking brings Money in, and sends up what was added meanwhile.
await keepKey(loadSettings().lock, await useLock(loadSettings().lock, PHRASE));
await sync.pull();
await sync.flush();
assert.deepEqual(store.all('finance').map((e) => e.title).sort(), ['Phone', 'Rent on Elm Street']);
assert.notEqual(text('finance.json'), was);
assert.ok(text('finance.json').startsWith('locked '));

// ---- a device that hadn't heard about the lock changes a bill ----
const both = structuredClone(store.entities);
await dropKey({ all: true });
become(both);
sync.shas = { ...first.shas, 'finance.json': 'old' };
const sealedNow = text('finance.json');
store.update(rent.id, { title: 'Rent, new flat' });
await sync.flush();
assert.equal(text('finance.json'), sealedNow);
assert.equal(isLocked(), true);
assert.equal(store.get(rent.id).title, 'Rent, new flat'); // kept here
await keepKey(lock, key);
await sync.pull();
await sync.flush();
assert.ok(text('finance.json').startsWith('locked ') && text('finance.json') !== sealedNow);

// ---- Money found in the open again (an old tab saved it) is taken in and locked ----
const mine = store.docForFile('finance.json');
mine.entities.push({ id: 'tab', type: 'finance', title: 'Gym', extra: { kind: 'bill', amount: 30 }, updatedAt: new Date().toISOString() });
put('finance.json', JSON.stringify(mine));
await sync.pull();
await sync.flush();
assert.ok(store.get('tab'));
assert.ok(text('finance.json').startsWith('locked '));

// ---- a new passphrase shuts out the old one ----
const next = await makeLock('something else entirely');
await sync.putSmall(LOCK_FILE, next.lock, 'Lock money');
await sync.pull();
assert.equal(isLocked(), true);
assert.ok(store.get('tab')); // still on this device
const old = text('finance.json');
await keepKey(next.lock, next.key); // here the file is still under the old one
await sync.pull();
await sync.flush();
assert.notEqual(text('finance.json'), old);
assert.equal(JSON.parse(text('finance.json').slice(7)).to, next.lock.id);
await assert.rejects(useLock(next.lock, PHRASE));

// A new device that has nothing yet doesn't save nothing over an older lock.
put('finance.json', old);
become([]);
store.deleted = {};
await sync.pull();
await sync.flush();
assert.equal(text('finance.json'), old);

// ---- taking the lock's file away doesn't open Money up ----
files.delete(LOCK_FILE);
await sync.pull();
assert.equal(hasLock(), true);
assert.equal(learnLock(null), false);

console.log('All lock tests passed.');
process.exit(0);
