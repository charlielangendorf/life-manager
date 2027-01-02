// GitHub sync, one JSON file per kind of thing (tasks.json, habits.json, …;
// see DATA_FILES in store.js). Each file has its own sha, so a write only
// conflicts with edits to the same file, and each commit message says what
// changed: the data repo's history doubles as a changelog.
//
// A repo still holding a single old data.json is read once, merged and pushed
// again as separate files. The old file is left where it is.
import { store, loadSettings, DATA_FILES, LEGACY_FILE } from './store.js';
import { CALENDAR_FILE, ASK_FILE, setGoogle } from './google.js';
import { BANK_FILE, BANK_ASK } from './bank.js';
import { hasLock, isLocked, isSealed, learnLock, openBox, openMoney, sealMoney } from './lock.js';
import { debounce } from './utils.js';

const API = 'https://api.github.com';
const PUSH_DELAY = 5000;    // wait for a pause in typing before committing
const RETRY_DELAY = 30000;
const CALENDAR_AGE = 10 * 60000;
const ASK_AGE = 30 * 60000;  // how old the copy of Google Calendar may get while the app is in use
const ASK_WAITS = [30000, 45000, 90000]; // when to look for the new one
const MONEY_FILE = 'finance.json';   // scrambled, once there's a passphrase: see lock.js
export const LOCK_FILE = 'money-lock.json';
const KEEPALIVE_MAX = 60000; // browsers refuse larger requests from a closing page

function encodeBase64(str) {
  let bin = '';
  for (const b of new TextEncoder().encode(str)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function decodeBase64(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const VERBS = { add: 'Add', update: 'Update', delete: 'Delete', restore: 'Restore' };

class GitHubSync {
  constructor() {
    this.status = 'local'; // local | syncing | saved | offline | error
    this.statusDetail = '';
    this.statusListeners = new Set();
    this.shas = {};    // file -> sha of the last version we saw
    this.waiting = {}; // file -> Map(item id -> { verb, text }) not pushed yet
    this.pushing = null; // the running push, if any
    this.pulling = null; // the running pull, if any
    this.lastPullAt = 0;
    this.calendarAt = 0;
    this.askedAt = 0;    // when a fresh copy of Google Calendar was last asked for
    this.asking = null;
    this.askTimer = null;
    this.bankAt = 0;
    this.renew = null;   // looks for a newer token, if there's a login (login.js)
    this.retryTimer = null;
    this.pushSoon = debounce(() => this.push(), PUSH_DELAY);

    window.addEventListener('online', () => this.refresh(0));
    window.addEventListener('offline', () => {
      if (this.configured()) this.setStatus('offline');
    });
  }

  get dirty() {
    return Object.keys(this.waiting).length > 0;
  }

  config() {
    const s = loadSettings();
    // Older settings stored a file path ('some/dir/data.json'); keep its folder.
    const dir = s.dir ?? (s.path?.includes('/') ? s.path.slice(0, s.path.lastIndexOf('/')) : '');
    return {
      token: s.token || '',
      owner: s.owner || '',
      repo: s.repo || '',
      branch: s.branch || '',
      dir: String(dir).replace(/^\/+|\/+$/g, ''),
    };
  }

  configured() {
    const { token, owner, repo } = this.config();
    return Boolean(token && owner && repo);
  }

  onStatus(fn) {
    this.statusListeners.add(fn);
    fn(this.status, this.statusDetail);
    return () => this.statusListeners.delete(fn);
  }

  setStatus(status, detail = '') {
    this.status = status;
    this.statusDetail = detail;
    for (const fn of this.statusListeners) fn(status, detail);
  }

  headers() {
    return {
      Authorization: `Bearer ${this.config().token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  fileUrl(file, withRef = true) {
    const { owner, repo, branch, dir } = this.config();
    const path = (dir ? `${dir}/${file}` : file).split('/').map(encodeURIComponent).join('/');
    const ref = withRef && branch ? `?ref=${encodeURIComponent(branch)}` : '';
    return `${API}/repos/${owner}/${repo}/contents/${path}${ref}`;
  }

  // A page of the data repo on GitHub.
  page(path) {
    const { owner, repo } = this.config();
    return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${path}`;
  }

  resetConnection() {
    this.pushSoon.cancel();
    clearTimeout(this.retryTimer);
    this.shas = {};
    this.waiting = {};
    this.lastPullAt = 0;
    this.calendarAt = 0;
    this.askedAt = 0;
    this.bankAt = 0;
    clearTimeout(this.askTimer);
    this.setStatus(this.configured() ? 'syncing' : 'local');
  }

  // ---- what's waiting to go up ----

  noteChange({ verb, entity }) {
    const file = store.fileForEntity(entity);
    const earlier = this.waiting[file]?.get(entity.id);
    // Typing makes many small updates: keep one line per item, and call a new
    // item new even if it was edited before the first push.
    const word = verb === 'update' && earlier?.verb === 'Add' ? 'Add' : VERBS[verb] || 'Change';
    const title = (entity.title || '').slice(0, 40);
    this.markDirty(file, `${word} ${entity.type}${title ? ` "${title}"` : ''}`, entity.id, word);
  }

  markDirty(file, text, key = text, verb = '') {
    if (!this.configured()) return;
    (this.waiting[file] ||= new Map()).set(key, { verb, text });
    this.setStatus('syncing');
    this.pushSoon();
  }

  markAllDirty(text) {
    for (const file of store.filesWithContent()) this.markDirty(file, text);
  }

  commitMessage(changes, file) {
    if (file === MONEY_FILE && hasLock()) return 'Update money'; // names of bills and cards stay out of it
    const lines = [...changes.values()].map((c) => c.text);
    if (lines.length === 1) return lines[0];
    return `${lines.length} changes: ${lines.slice(0, 3).join('; ')}${lines.length > 3 ? '…' : ''}`;
  }

  // ---- down ----

  async fetchFile(file) {
    let res;
    try {
      // GitHub lets browsers reuse a copy for a minute; always ask again.
      res = await fetch(this.fileUrl(file), { headers: this.headers(), cache: 'no-store' });
    } catch {
      return { status: 0, doc: null };
    }
    if (!res.ok) return { status: res.status, doc: null };
    try {
      const json = await res.json();
      const text = decodeBase64(json.content);
      const sealed = isSealed(text);
      const doc = sealed ? await openMoney(text) : JSON.parse(text);
      this.shas[file] = json.sha;
      return { status: 200, doc, sealed }; // sealed without a doc: this device can't open it
    } catch {
      return { status: -1, doc: null }; // there, but unreadable
    }
  }

  // Whether there's now a different token to try.
  async renewed() {
    return Boolean(await this.renew?.().catch(() => false));
  }

  // Send anything waiting, then fetch if the last look was a while ago.
  async refresh(maxAge = 60000) {
    if (!this.configured() || this.pulling) return;
    if (this.dirty) await this.flush();
    if (this.dirty || Date.now() - this.lastPullAt < maxAge) return;
    await this.pull();
  }

  pull() {
    this.pulling ||= this.doPull().finally(() => { this.pulling = null; });
    return this.pulling;
  }

  async doPull() {
    if (!this.configured()) {
      this.setStatus('local');
      return false;
    }
    if (this.pushing) await this.pushing;
    this.setStatus('syncing');

    const results = await Promise.all([LOCK_FILE, ...DATA_FILES].map(async (file) => ({ file, ...(await this.fetchFile(file)) })));
    const has = (...codes) => results.some((r) => codes.includes(r.status));
    if (has(0)) return this.fail('Couldn’t reach GitHub');
    if (has(401)) return (await this.renewed()) ? this.doPull() : this.fail('GitHub didn’t accept the token');
    if (has(-1)) return this.fail('A data file on GitHub can’t be read');
    const odd = results.find((r) => r.status !== 200 && r.status !== 404);
    if (odd) return this.fail(`GitHub answered with error ${odd.status}`);

    this.takeLock(results.shift());
    const found = results.filter((r) => r.status === 200);
    if (!found.length && !(await this.firstConnection())) return false;

    // Merge everything first, then send up any file where this device has
    // something GitHub doesn't, such as edits made offline.
    store.batch(() => found.forEach((r) => r.doc && store.mergeRemote(r.doc)));
    for (const { file, status, doc, sealed } of results) {
      if (this.waiting[file] || (file === MONEY_FILE && isLocked())) continue;
      // Money still in the open, or under an older passphrase, goes up again.
      if (file === MONEY_FILE && status === 200 && hasLock() && !(sealed && doc)) {
        if (store.filesWithContent().includes(file)) this.markDirty(file, 'Lock money');
      } else if (status === 200 ? !store.matchesFile(file, doc) : found.length && store.filesWithContent().includes(file)) {
        this.markDirty(file, 'Sync changes made on this device');
      }
    }
    this.lastPullAt = Date.now();
    this.pullCalendar();
    this.pullBank();
    if (!this.dirty) this.setStatus('saved');
    return true;
  }

  // Google's events are an extra: if they can't be fetched the last copy stays,
  // and the planner's own sync carries on as if nothing happened.
  async pullCalendar() {
    if (Date.now() - this.calendarAt < CALENDAR_AGE) return;
    this.calendarAt = Date.now();
    const { status, doc } = await this.fetchFile(CALENDAR_FILE);
    if (status === 200 && Array.isArray(doc?.events) && Array.isArray(doc.calendars)) {
      setGoogle(doc);
      this.onCalendar?.();
      this.askCalendar();
    } else if (status === 404) setGoogle(null);
    else this.calendarAt = 0;
  }

  // GitHub starts scheduled jobs hours late, so the app asks for a new copy of
  // the calendar itself: saving a small file sets the job off. Whichever device
  // asked last counts for all of them. Returns whether a new copy is coming.
  askCalendar(maxAge = ASK_AGE) {
    if (Date.now() - this.askedAt < maxAge) return Promise.resolve(true);
    this.asking ||= this.doAsk(maxAge).catch(() => false).finally(() => { this.asking = null; });
    return this.asking;
  }

  async doAsk(maxAge) {
    const { status, doc } = await this.fetchFile(ASK_FILE);
    if (status !== 200 && status !== 404) return false;
    const last = Date.parse(doc?.at) || 0;
    if (Date.now() - last < maxAge) {
      this.askedAt = last;
      return true;
    }
    const at = new Date();
    if (!await this.putSmall(ASK_FILE, { at: at.toISOString() }, 'Ask for new events from Google Calendar')) return false;
    this.askedAt = at.getTime();
    this.watchCalendar();
    return true;
  }

  // A file that isn't part of the planner's data. fetchFile has to go first, for its sha.
  async putSmall(file, doc, message) {
    if (this.pushing) await this.pushing; // two saves at once would trip over each other
    const { branch } = this.config();
    const res = await fetch(this.fileUrl(file, false), {
      method: 'PUT',
      headers: this.headers(),
      body: JSON.stringify({
        message, content: encodeBase64(JSON.stringify(doc)), ...(this.shas[file] && { sha: this.shas[file] }), ...(branch && { branch }),
      }),
    });
    if (res.ok) this.shas[file] = (await res.json()).content.sha;
    return res.ok;
  }

  // ---- money's lock and the bank ----

  takeLock({ status, doc }) {
    if (status === 200 && learnLock(doc)) this.onLock?.();
  }

  // The lock as it is now, or null; false if GitHub can't say.
  async readLock() {
    const found = await this.fetchFile(LOCK_FILE);
    if (found.status === 404) return null;
    this.takeLock(found);
    return found.status === 200 ? found.doc : false;
  }

  // Balances are an extra, like the calendar. Returns whether there was a copy.
  async pullBank(maxAge = CALENDAR_AGE) {
    if (!hasLock() || isLocked() || Date.now() - this.bankAt < maxAge) return false;
    this.bankAt = Date.now();
    const { status, doc } = await this.fetchFile(BANK_FILE);
    const copy = status === 200 && await openBox('bank', doc?.box).catch(() => null);
    if (copy) this.onBank?.(copy);
    else if (status !== 200 && status !== 404) this.bankAt = 0;
    return Boolean(copy);
  }

  // Returns when it was asked, which the job repeats in its answer.
  async askBank(want, link) {
    const { status } = await this.fetchFile(BANK_ASK);
    if (status !== 200 && status !== 404) return '';
    const at = new Date().toISOString();
    return await this.putSmall(BANK_ASK, { at, want, ...(link && { link }) }, 'Ask the bank job').catch(() => false) ? at : '';
  }

  // The job takes a little while. Nothing says when it's done, so look a few times.
  watchCalendar([wait, ...rest] = ASK_WAITS) {
    clearTimeout(this.askTimer);
    if (!wait) return;
    this.askTimer = setTimeout(async () => {
      this.calendarAt = 0;
      await this.pullCalendar();
      this.watchCalendar(rest);
    }, wait);
    this.askTimer.unref?.(); // don't keep the tests waiting
  }

  // No data files yet: the repo is new, wrong, or still has the old data.json.
  async firstConnection() {
    const { owner, repo } = this.config();
    const res = await fetch(`${API}/repos/${owner}/${repo}`, { headers: this.headers() }).catch(() => null);
    if (!res?.ok) return this.fail('That repo wasn’t found, or the token can’t open it');
    const legacy = await this.fetchFile(LEGACY_FILE);
    if (legacy.status !== 200 && legacy.status !== 404) return this.fail('The old data file can’t be read');
    if (legacy.doc) store.mergeRemote(legacy.doc);
    delete this.shas[LEGACY_FILE]; // never written again
    this.markAllDirty(legacy.doc ? 'Split data into separate files' : 'Start data files');
    return true;
  }

  fail(message) {
    this.setStatus(navigator.onLine ? 'error' : 'offline', message);
    return false;
  }

  // ---- up ----

  push() {
    this.pushing ||= this.doPush().finally(() => { this.pushing = null; });
    return this.pushing;
  }

  async doPush() {
    if (this.pulling) await this.pulling;
    if (!this.configured() || !this.dirty) return;
    if (!navigator.onLine) {
      this.setStatus('offline');
      return;
    }
    clearTimeout(this.retryTimer);
    this.setStatus('syncing');
    for (const file of Object.keys(this.waiting)) {
      // Take this file's changes now. Anything edited while the request is on
      // its way starts a new list, so it can't be mistaken for already sent.
      const changes = this.waiting[file];
      delete this.waiting[file];
      if (file === MONEY_FILE && isLocked()) continue; // kept here, and compared again once it's unlocked
      try {
        await this.putFile(file, this.commitMessage(changes, file));
      } catch (err) {
        this.waiting[file] = new Map([...changes, ...(this.waiting[file] || [])]);
        this.fail(err instanceof TypeError ? 'Couldn’t reach GitHub' : err.message);
        this.retryTimer = setTimeout(() => this.push(), RETRY_DELAY);
        return;
      }
    }
    if (this.dirty) this.pushSoon();
    else this.setStatus('saved');
  }

  async putFile(file, message) {
    const { branch } = this.config();
    for (let attempt = 0; ; attempt += 1) {
      const doc = store.docForFile(file);
      const body = JSON.stringify({
        message,
        content: encodeBase64(file === MONEY_FILE && hasLock() ? await sealMoney(doc) : JSON.stringify(doc, null, 2)),
        ...(this.shas[file] && { sha: this.shas[file] }),
        ...(branch && { branch }),
      });
      const leaving = globalThis.document?.visibilityState === 'hidden';
      const res = await fetch(this.fileUrl(file, false), {
        method: 'PUT',
        headers: this.headers(),
        body,
        keepalive: leaving && body.length < KEEPALIVE_MAX,
      });
      if ((res.status === 409 || res.status === 422) && attempt === 0) {
        // Another device wrote this file first: take theirs, merge, try again.
        const fresh = await this.fetchFile(file);
        if (fresh.doc) store.mergeRemote(fresh.doc);
        else if (fresh.sealed) {
          // Locked on another device since the last look.
          await this.readLock();
          if (isLocked()) return;
        }
        continue;
      }
      if (res.status === 401 && attempt === 0 && await this.renewed()) continue;
      if (!res.ok) {
        const reason = await res.json().then((j) => j.message).catch(() => '');
        throw new Error(reason || `GitHub answered with error ${res.status}`);
      }
      this.shas[file] = (await res.json()).content.sha;
      return;
    }
  }

  // Send now instead of waiting, for when the page is being left.
  flush() {
    this.pushSoon.cancel();
    return this.push();
  }
}

export const sync = new GitHubSync();
