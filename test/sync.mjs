// Sync against a pretend GitHub that keeps files in memory. No network and no
// real token involved. Run: node test/sync.mjs
import assert from 'node:assert/strict';
import './stubs.mjs';

const files = new Map();  // name -> { sha, text }
const commits = [];
let down = false;         // pretend the network is out
let beforeReply = null;   // runs while a write is on its way
let count = 0;

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
const write = (name, doc) => files.set(name, { sha: `s${count += 1}`, text: JSON.stringify(doc) });
const remote = (name) => JSON.parse(files.get(name).text);

globalThis.fetch = async (url, options = {}) => {
  if (down) throw new TypeError('Failed to fetch');
  const { pathname } = new URL(url);
  const name = pathname.split('/contents/')[1];
  if (!name) return reply(200, {}); // the repo itself
  const file = files.get(name);
  if (options.method !== 'PUT') return file ? reply(200, { sha: file.sha, content: b64(file.text) }) : reply(404, {});
  const body = JSON.parse(options.body);
  if (beforeReply) { const run = beforeReply; beforeReply = null; await run(); }
  if ((files.get(name)?.sha) !== body.sha) return reply(409, { message: 'conflict' });
  write(name, JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')));
  commits.push(`${name}: ${body.message}`);
  return reply(200, { content: { sha: files.get(name).sha } });
};

const { store, saveSettings } = await import('../src/store.js');
const { sync } = await import('../src/github.js');
saveSettings({ token: 'pretend', owner: 'someone', repo: 'somewhere' });
store.subscribe((changes) => changes.forEach((c) => c.verb !== 'merge' && sync.noteChange(c)));
const wait = (ms = 5) => new Promise((r) => { setTimeout(r, ms); });
const titles = (name) => remote(name).entities.map((e) => e.title).sort();

// ---- an old single data.json is split up ----
write('data.json', { entities: [{ id: 'old', type: 'habit', title: 'From before', updatedAt: '2026-01-01T00:00:00.000Z' }] });
assert.equal(await sync.pull(), true);
await sync.flush();
assert.deepEqual(titles('habits.json'), ['From before']);
assert.equal(sync.status, 'saved');

// ---- typing makes one tidy line, and stays "Add" ----
commits.length = 0;
const essay = store.add({ title: 'Ess' });
store.update(essay.id, { title: 'Essay ü' });
await sync.flush();
assert.deepEqual(commits, ['tasks.json: Add task "Essay ü"']);
assert.deepEqual(titles('tasks.json'), ['Essay ü']);

// ---- an edit made while a save is on its way isn't lost ----
commits.length = 0;
store.update(essay.id, { notes: 'one' });
beforeReply = async () => { await wait(); store.update(essay.id, { notes: 'two' }); };
await sync.flush();
assert.equal(sync.dirty, true);
assert.equal(sync.status, 'syncing');
await sync.flush();
assert.equal(remote('tasks.json').entities[0].notes, 'two');
assert.equal(commits.length, 2);
assert.equal(sync.status, 'saved');

// ---- two devices write the same file: both changes are kept ----
await wait();
const theirs = remote('tasks.json');
theirs.entities.push({ id: 'phone', type: 'task', title: 'From phone', updatedAt: new Date().toISOString() });
write('tasks.json', theirs);
store.add({ title: 'From laptop' });
await sync.flush();
assert.deepEqual(titles('tasks.json'), ['Essay ü', 'From laptop', 'From phone']);
assert.ok(store.get('phone'));

// ---- nothing new, nothing committed (old tombstones included) ----
commits.length = 0;
store.deleted.ancient = '2020-01-01T00:00:00.000Z';
await sync.pull();
await sync.flush();
assert.deepEqual(commits, []);
assert.equal(store.deleted.ancient, undefined);

// ---- offline: changes wait, say so, and go up later ----
down = true;
store.remove('old'); // the only habit
await sync.flush();
assert.equal(sync.status, 'error');
assert.equal(sync.statusDetail, 'Couldn’t reach GitHub');
assert.equal(sync.dirty, true);
sync.resetConnection(); // as if the page had been closed meanwhile
down = false;
await sync.pull();
await sync.flush();
assert.deepEqual(titles('habits.json'), []);
assert.equal(sync.status, 'saved');

// ---- coming back to the page fetches what changed elsewhere ----
await wait();
const newer = remote('tasks.json');
newer.entities.find((e) => e.id === 'phone').title = 'Renamed on phone';
newer.entities.find((e) => e.id === 'phone').updatedAt = new Date().toISOString();
write('tasks.json', newer);
await sync.refresh();
assert.equal(store.get('phone').title, 'From phone'); // looked moments ago
sync.lastPullAt = 0;
await sync.refresh();
assert.equal(store.get('phone').title, 'Renamed on phone');

// ---- a damaged file is reported, never overwritten ----
files.set('goals.json', { sha: 'bad', text: '{oops' });
assert.equal(await sync.pull(), false);
assert.equal(sync.status, 'error');
assert.equal(files.get('goals.json').text, '{oops');

// ---- Google's events are shown, but never written or allowed to get in the way ----
files.delete('goals.json');
const { googleOn, calendars } = await import('../src/google.js');
const events = [{ title: 'Dentist', start: '2026-12-28T20:00Z', end: '2026-12-28T21:00Z' }];
files.set('calendar.json', { sha: 'cal', text: JSON.stringify({ version: 1, calendars: [{ name: 'Personal', google: true }], events }) });
commits.length = 0;
sync.calendarAt = 0;
await sync.pull();
await wait();
assert.equal(googleOn('2026-12-28')[0].e.title, 'Dentist');
assert.equal(store.all().some((e) => e.title === 'Dentist'), false);
sync.markAllDirty('Everything');
await sync.flush();
assert.equal(commits.some((c) => c.startsWith('calendar.json')), false);

// ---- a fresh copy of the calendar is asked for, but not over and over ----
const asked = () => commits.filter((c) => c.startsWith('calendar-ask.json')).length;
await sync.asking;
assert.equal(asked(), 1);
assert.equal(sync.status, 'saved');
sync.calendarAt = 0;
await sync.pullCalendar();
await sync.asking;
assert.equal(asked(), 1);
sync.askedAt = 0; // another device: it sees that this one asked just now
assert.equal(await sync.askCalendar(), true);
assert.equal(asked(), 1);
write('calendar-ask.json', { at: new Date(Date.now() - 31 * 60000).toISOString() });
sync.askedAt = 0;
assert.equal(await sync.askCalendar(), true);
assert.equal(asked(), 2);
write('calendar-ask.json', { at: 'nonsense' });
sync.askedAt = 0;
beforeReply = () => write('calendar-ask.json', { at: 'someone else got there first' });
assert.equal(await sync.askCalendar(), false);
assert.equal(sync.status, 'saved'); // never shown as trouble with saving
files.set('calendar.json', { sha: 'bad', text: '{oops' });
sync.calendarAt = 0;
assert.equal(await sync.pull(), true);
await wait();
assert.equal(sync.status, 'saved');
assert.equal(googleOn('2026-12-28').length, 1); // the last good copy stays
files.delete('calendar.json');
sync.calendarAt = 0;
await sync.pull();
await wait();
assert.equal(calendars(), null);

console.log('All sync tests passed.');
process.exit(0); // leave any waiting timers behind
