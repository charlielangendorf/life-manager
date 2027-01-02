// Local-first data store. Everything lives in memory and localStorage; the
// GitHub sync (github.js) reads and writes the same shape. Deletes leave
// timestamped tombstones so they survive a merge.
import { createEntity, spawnNext } from './models.js';

const DATA_KEY = 'lifeman.data.v1';
const SETTINGS_KEY = 'lifeman.settings.v1';
const DAY_MS = 1000 * 60 * 60 * 24;
// How long a deletion is remembered. Canvas goes on listing an assignment until
// it's over, so a deleted one is remembered for longer, or it would come back.
const keepFor = (id) => (id.startsWith('canvas-') ? 400 : 60) * DAY_MS;

// type -> remote file. Tasks and events share one, since both sit on the
// calendar; every other kind gets its own.
const FILE_OF = {
  task: 'tasks.json',
  event: 'tasks.json',
  habit: 'habits.json',
  goal: 'goals.json',
  journal: 'journal.json',
  contact: 'contacts.json',
  reading: 'reading.json',
  finance: 'finance.json',
  bookmark: 'bookmarks.json',
  trip: 'trips.json',
  project: 'projects.json',
  note: 'projects.json',
  checklist: 'projects.json',
  order: 'projects.json',
};

export const DATA_FILES = [...new Set(Object.values(FILE_OF)), 'misc.json'];
export const LEGACY_FILE = 'data.json';

export function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  } catch {
    return {};
  }
}

export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// What `before` held in each place where `after` differs: enough to undo the
// change later without touching anything else on the same item.
export function undoStep(before, after) {
  const was = {};
  const extra = {};
  for (const k of Object.keys(after)) {
    if (k !== 'extra' && k !== 'updatedAt' && !same(before[k], after[k])) was[k] = structuredClone(before[k]);
  }
  if (after.extra) {
    for (const k of new Set([...Object.keys(before.extra || {}), ...Object.keys(after.extra)])) {
      if (!same(before.extra?.[k], after.extra[k])) extra[k] = structuredClone(before.extra?.[k]);
    }
  }
  return { id: before.id, was, extra };
}

class Store {
  constructor() {
    this.entities = [];
    this.deleted = {}; // id -> ISO timestamp of deletion
    this.listeners = new Set();
    this.queue = null; // changes held back while a batch runs
    this.log = null;   // undo steps collected while recording
    this.load();
  }

  load() {
    try {
      const doc = JSON.parse(localStorage.getItem(DATA_KEY)) || {};
      this.entities = Array.isArray(doc.entities) ? doc.entities : [];
      this.deleted = doc.deleted || {};
    } catch {
      this.entities = [];
      this.deleted = {};
    }
  }

  persist() {
    localStorage.setItem(DATA_KEY, JSON.stringify({ entities: this.entities, deleted: this.deleted }));
  }

  // Listeners get a list of { verb, entity, quiet }.
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(change) {
    if (this.queue) {
      this.queue.push(change);
      return;
    }
    this.persist();
    for (const fn of this.listeners) fn([change]);
  }

  // Run several changes and announce them once.
  batch(fn) {
    if (this.queue) return fn();
    this.queue = [];
    try {
      return fn();
    } finally {
      const changes = this.queue;
      this.queue = null;
      if (changes.length) {
        this.persist();
        for (const listener of this.listeners) listener(changes);
      }
    }
  }

  // Run changes and return the steps that would undo them.
  record(fn) {
    const log = [];
    this.log = log;
    try {
      this.batch(fn);
    } finally {
      this.log = null;
    }
    return log;
  }

  revert(log) {
    this.batch(() => {
      for (const step of [...log].reverse()) {
        if (step.added) {
          this.remove(step.id);
        } else if (step.gone) {
          this.restore(step.gone);
        } else {
          const e = this.get(step.id);
          if (!e) continue;
          const extra = { ...e.extra, ...step.extra };
          for (const k of Object.keys(step.extra)) if (step.extra[k] === undefined) delete extra[k];
          this.update(step.id, { ...step.was, extra });
        }
      }
    });
  }

  all(type) {
    return type ? this.entities.filter((e) => e.type === type) : this.entities;
  }

  get(id) {
    return this.entities.find((e) => e.id === id);
  }

  // `quiet` changes are saved and synced, but the page isn't redrawn: used
  // while someone is typing into the page itself.
  add(partial, { quiet = false } = {}) {
    const e = createEntity(partial);
    this.entities.push(e);
    this.log?.push({ id: e.id, added: true });
    this.emit({ verb: 'add', entity: e, quiet });
    return e;
  }

  update(id, patch, { quiet = false } = {}) {
    const e = this.get(id);
    if (!e) return null;
    this.log?.push(undoStep(e, patch));
    Object.assign(e, patch, { updatedAt: new Date().toISOString() });
    this.emit({ verb: 'update', entity: e, quiet });
    return e;
  }

  remove(id) {
    const i = this.entities.findIndex((e) => e.id === id);
    if (i === -1) return null;
    const [e] = this.entities.splice(i, 1);
    this.deleted[id] = new Date().toISOString();
    this.log?.push({ id, gone: structuredClone(e) });
    this.emit({ verb: 'delete', entity: e });
    return e;
  }

  restore(entity) {
    if (this.get(entity.id)) return;
    const e = { ...structuredClone(entity), updatedAt: new Date().toISOString() };
    delete this.deleted[e.id];
    this.entities.push(e);
    this.log?.push({ id: e.id, added: true });
    this.emit({ verb: 'restore', entity: e });
  }

  // Cross something off or put it back. A repeating item carries on as a new
  // copy; putting it back takes that copy away again unless it was changed.
  // Returns the new copy, if there is one.
  toggleComplete(id, today) {
    const e = this.get(id);
    if (!e) return null;
    let next = null;
    this.batch(() => {
      const { completedAt, nextId, ...extra } = e.extra || {};
      if (e.status === 'done') {
        const copy = this.followUp(e);
        this.update(id, { status: 'todo', extra });
        if (copy) this.remove(copy.id);
        return;
      }
      next = spawnNext(e, today);
      extra.completedAt = new Date().toISOString();
      if (next) extra.nextId = next.id;
      this.update(id, { status: 'done', extra });
      if (next) this.add(next);
    });
    return next;
  }

  followUp(e) {
    const { nextId, completedAt, recurrence } = e.extra || {};
    if (!recurrence) return null;
    const copy = nextId ? this.get(nextId) : this.entities.find((c) => c.id !== e.id
      && c.type === e.type && c.title === e.title && c.extra?.recurrence
      && Math.abs(Date.parse(c.createdAt) - Date.parse(completedAt)) < 5000); // finished before nextId existed
    return copy && copy.status !== 'done' && copy.createdAt === copy.updatedAt ? copy : null;
  }

  // ---- sync support ----

  // A detached copy of everything, for export.
  exportDoc() {
    return structuredClone({
      version: 1,
      updatedAt: new Date().toISOString(),
      entities: this.entities,
      deleted: this.deleted,
    });
  }

  fileForEntity(entity) {
    return FILE_OF[entity?.type] || 'misc.json';
  }

  // One remote file's contents. Tombstones are tiny and go in every file, so
  // a deletion merges correctly whichever file another device reads first.
  docForFile(file) {
    return structuredClone({
      version: 2,
      updatedAt: new Date().toISOString(),
      entities: this.entities.filter((e) => this.fileForEntity(e) === file),
      deleted: this.deleted,
    });
  }

  // True when the remote file already holds the same items. Tombstones are
  // left out: a deletion that hasn't arrived shows up as an extra item over
  // there, and tidying old ones away isn't worth a commit.
  matchesFile(file, doc) {
    const sig = (list) => JSON.stringify((list || []).map((e) => `${e.id} ${e.updatedAt}`).sort());
    return sig(this.entities.filter((e) => this.fileForEntity(e) === file)) === sig(doc?.entities);
  }

  filesWithContent() {
    const used = new Set(this.entities.map((e) => this.fileForEntity(e)));
    return DATA_FILES.filter((f) => used.has(f));
  }

  // Newest version of each item wins. A tombstone beats anything older than
  // it, in both directions. Returns whether anything here changed.
  mergeRemote(doc) {
    const byId = new Map(this.entities.map((e) => [e.id, e]));
    let changed = false;

    for (const [id, ts] of Object.entries(doc.deleted || {})) {
      const local = byId.get(id);
      if (local && (local.updatedAt || '') <= ts) {
        byId.delete(id);
        changed = true;
      }
      if (!byId.has(id) && (!this.deleted[id] || this.deleted[id] < ts)) this.deleted[id] = ts;
    }
    for (const r of Array.isArray(doc.entities) ? doc.entities : []) {
      if (!r?.id) continue;
      if (this.deleted[r.id] && this.deleted[r.id] >= (r.updatedAt || '')) continue;
      const local = byId.get(r.id);
      if (!local || (local.updatedAt || '') < (r.updatedAt || '')) {
        byId.set(r.id, r);
        delete this.deleted[r.id];
        changed = true;
      }
    }

    this.entities = [...byId.values()];
    this.pruneTombstones();
    if (changed) this.emit({ verb: 'merge' });
    else this.persist();
    return changed;
  }

  pruneTombstones() {
    for (const [id, ts] of Object.entries(this.deleted)) {
      if (ts < new Date(Date.now() - keepFor(id)).toISOString()) delete this.deleted[id];
    }
  }

  // Takes one kind of thing off this device. Nothing is deleted anywhere else.
  forget(type) {
    this.entities = this.entities.filter((e) => e.type !== type);
    this.emit({ verb: 'merge' });
  }

  // Clears this browser's copy only.
  clearLocal() {
    this.entities = [];
    this.deleted = {};
    this.emit({ verb: 'merge' });
  }
}

export const store = new Store();
