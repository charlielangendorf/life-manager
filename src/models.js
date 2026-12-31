// One flexible shape for everything the planner stores (tasks, events, habits,
// goals, journal entries, …), plus how repeating things step forward.
import { uid, addDays, addMonths, daysBetween, todayKey } from './utils.js';

export function createEntity(partial = {}) {
  const now = new Date().toISOString();
  return {
    id: uid(),
    type: 'task',
    title: '',
    notes: '',
    date: null,      // events: when it happens
    dueDate: null,   // tasks: the day you plan to do it. events: last day of a longer event
    tags: [],
    project: null,
    priority: null,  // 'high' means important; older items may say medium or low
    status: 'todo',  // 'todo' | 'done' (reading also uses 'in-progress')
    linkedTo: [],
    createdAt: now,
    updatedAt: now,
    extra: {},       // type-specific: { recurrence, subtasks, deadline, section, … }
    ...partial,
  };
}

export function repeatLabel(rec) {
  const unit = { daily: 'day', weekly: 'week', monthly: 'month' }[rec?.freq];
  if (!unit) return '';
  const n = Math.max(1, rec.interval || 1);
  return n === 1 ? `every ${unit}` : `every ${n} ${unit}s`;
}

// The nth occurrence after `base`. Counting from the base keeps "the 31st"
// on the 31st after a short month.
export function stepRepeat(rec, base, n = 1) {
  const every = Math.max(1, rec.interval || 1) * n;
  if (rec.freq === 'daily') return addDays(base, every);
  if (rec.freq === 'weekly') return addDays(base, 7 * every);
  if (rec.freq === 'monthly') return addMonths(base, every);
  return null;
}

// The next date for a repeating item: always after today, so finishing
// something late never brings it back already late.
export function nextOccurrence(entity, today = todayKey()) {
  const rec = entity.extra?.recurrence;
  if (!rec?.freq || !stepRepeat(rec, today)) return null;
  const from = (entity.type === 'event' ? entity.date : entity.dueDate) || today;
  const base = from.slice(0, 10);
  let n = 1;
  while (stepRepeat(rec, base, n) <= today) n += 1;
  return stepRepeat(rec, base, n) + from.slice(10);
}

// Finishing a repeating item leaves it done and carries on with a fresh copy.
export function spawnNext(entity, today = todayKey()) {
  const next = nextOccurrence(entity, today);
  if (!next) return null;
  const { id, createdAt, updatedAt, ...rest } = structuredClone(entity);
  const copy = createEntity({ ...rest, status: 'todo' });
  if (entity.type === 'event') copy.date = next;
  else copy.dueDate = next;
  if (copy.extra.deadline) {
    // The next one gets the same number of days to finish.
    const { deadline } = copy.extra;
    copy.extra.deadline = addDays(next, daysBetween((entity.dueDate || deadline).slice(0, 10), deadline.slice(0, 10))) + deadline.slice(10);
  }
  if (Array.isArray(copy.extra.subtasks)) {
    copy.extra.subtasks = copy.extra.subtasks.map((s) => ({ ...s, done: false }));
  }
  delete copy.extra.completedAt;
  delete copy.extra.nextId;
  delete copy.extra.next; // it was only that one's turn
  return copy;
}
