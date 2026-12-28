// Questions about the plan: what's on a day, what's late, which projects
// exist. Pure functions over a list of entities, so they can be tested alone.
import { addDays, addMonths, daysBetween, dateKey, timeOf, todayKey } from './utils.js';

export const isItem = (e) => e.type === 'task' || e.type === 'event';
export const isPaper = (e) => e.type === 'note' || e.type === 'checklist'; // these live on a project's page
export const isOpen = (e) => e.status !== 'done';
export const isStar = (e) => e.type === 'task' && e.priority === 'high';
export const whenOf = (e) => (e.type === 'event' ? e.date : e.dueDate) || '';
export const dayOf = (e) => whenOf(e).slice(0, 10);
// The day a task has to be finished by, which can be later than the day it's planned for.
export const deadlineOf = (e) => (e.type === 'task' && e.extra?.deadline) || '';
export const repeats = (e) => Boolean(e.extra?.recurrence?.freq);

// The local day something was finished. completedAt is stored in UTC, so its
// text can't be compared with a local date directly.
export const doneDay = (e) => (isOpen(e) ? '' : dateKey(new Date(e.extra?.completedAt || e.updatedAt)));

// Does a repeat that starts on `base` land on `day`?
export function repeatHits(rec, base, day) {
  if (!rec?.freq || day < base) return false;
  const n = Math.max(1, rec.interval || 1);
  const diff = daysBetween(base, day);
  if (rec.freq === 'daily') return diff % n === 0;
  if (rec.freq === 'weekly') return diff % (7 * n) === 0;
  if (rec.freq !== 'monthly') return false;
  const [y1, m1] = base.split('-').map(Number);
  const [y2, m2] = day.split('-').map(Number);
  const months = (y2 - y1) * 12 + (m2 - m1);
  return months % n === 0 && addMonths(base, months) === day;
}

// How many extra days an event runs for (0 = one day).
export function spanOf(e) {
  const end = e.type === 'event' ? (e.dueDate || '').slice(0, 10) : '';
  return end && end > dayOf(e) ? daysBetween(dayOf(e), end) : 0;
}

// An event that is over and won't come round again.
export const isPast = (e, today = todayKey()) => Boolean(e.type === 'event' && dayOf(e) && !repeats(e)
  && addDays(dayOf(e), spanOf(e)) < today);

// The first day of whichever occurrence covers `day`, or ''.
export function occurrenceOn(e, day) {
  const base = dayOf(e);
  if (!base || day < base) return '';
  const span = spanOf(e);
  if (!repeats(e) || !isOpen(e)) return day <= addDays(base, span) ? base : '';
  for (let back = 0; back <= span; back += 1) {
    const start = addDays(day, -back);
    if (start < base) break;
    if (repeatHits(e.extra.recurrence, base, start)) return start;
  }
  return '';
}

// Timed things first, in order; then important; then the order they were added.
export function byTime(a, b) {
  const at = (p, day) => (p.start < day ? '00' : timeOf(p.due ? deadlineOf(p.e) : whenOf(p.e)) || '99');
  return at(a, a.day).localeCompare(at(b, b.day)) || isStar(b.e) - isStar(a.e);
}

// Everything on one day as { e, day, start, ghost }. A ghost is a coming
// repeat of a task: it shows where it will land but can't be crossed off yet.
// `due` marks a task that is here because of its deadline, not its own day.
export function itemsOn(entities, day, today = todayKey()) {
  const out = [];
  for (const e of entities) {
    if (!isItem(e)) continue;
    const start = occurrenceOn(e, day);
    if (e.type === 'task' && !isOpen(e)) {
      if (start || (day === today && doneDay(e) === today)) out.push({ e, day, start: day, ghost: false });
      continue;
    }
    const due = deadlineOf(e).slice(0, 10);
    if (due && !start && (due === day || (day === today && due < today && !dayOf(e)))) {
      out.push({ e, day, start: day, ghost: false, due: true });
      continue;
    }
    if (!start) continue;
    const later = e.type === 'task' && start !== dayOf(e);
    if (later && day < today) continue; // a missed repeat isn't listed on every past day
    out.push({ e, day, start, ghost: later && day > today });
  }
  return out.sort(byTime);
}

// Open tasks from before today. A repeating task that also lands today is
// simply today's, not late.
export function lateItems(entities, today = todayKey()) {
  return entities
    .filter((e) => e.type === 'task' && isOpen(e) && dayOf(e) && dayOf(e) < today
      && !(repeats(e) && repeatHits(e.extra.recurrence, dayOf(e), today)))
    .sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
}

export const undated = (entities) => entities.filter((e) => isItem(e) && isOpen(e) && !dayOf(e));

// A few tasks without a date to choose from, taking the projects in turn.
// `page` moves on to the next few. Ones already on Today's list, because their
// deadline has come, are left out.
export function nextUp(entities, names, page = 0, size = 4, today = todayKey()) {
  const pool = undated(entities).filter((e) => e.type === 'task' && !(deadlineOf(e) && deadlineOf(e).slice(0, 10) <= today));
  const first = (a, b) => (deadlineOf(a) || '9').localeCompare(deadlineOf(b) || '9') || isStar(b) - isStar(a);
  const lines = [...names, ''].map((name) => pool.filter((e) => (name ? inProject(e, name) : !e.project)).sort(first));
  const all = [];
  for (let n = 0; lines.some((l) => l[n]); n += 1) for (const l of lines) if (l[n]) all.push(l[n]);
  const from = (page % Math.max(1, Math.ceil(all.length / size))) * size;
  return { list: all.slice(from, from + size), count: all.length };
}

export const doneSince = (entities, from) => entities
  .filter((e) => e.type === 'task' && !isOpen(e) && doneDay(e) >= from)
  .sort((a, b) => doneDay(b).localeCompare(doneDay(a)));

// What to change so an item happens on `day` (null clears it). Longer events
// keep their length, and the time stays unless a new one is given.
export function moveTo(e, day, time = timeOf(whenOf(e))) {
  const stamp = day ? day + (time ? `T${time}` : '') : null;
  if (e.type !== 'event') return { dueDate: stamp };
  return { date: stamp, dueDate: day && spanOf(e) ? addDays(day, spanOf(e)) : null };
}

// ---- projects ----

export const slug = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, '-');

// Project names, oldest first, so each keeps its colour as new ones arrive.
export function projectNames(entities) {
  const first = new Map();
  const spelled = new Map(); // a project's own entry decides how it's written
  for (const e of entities) {
    const name = e.type === 'project' ? e.title : e.project;
    const key = slug(name);
    if (!key) continue;
    if (e.type === 'project') spelled.set(key, name.trim());
    const seen = first.get(key);
    if (!seen || (e.createdAt || '') < seen.at) first.set(key, { key, name: name.trim(), at: e.createdAt || '' });
  }
  return [...first.values()]
    .sort((a, b) => a.at.localeCompare(b.at) || a.name.localeCompare(b.name))
    .map((p) => spelled.get(p.key) || p.name);
}

// Names in the order they've been put in (`saved` holds their slugs). Any that
// haven't been placed yet go last, by name.
export function inPlace(names, saved = []) {
  const at = (name) => (saved.indexOf(slug(name)) + 1) || saved.length + 1;
  return [...names].sort((a, b) => at(a) - at(b) || a.localeCompare(b));
}

export const inProject = (e, name) => Boolean(e.project && name) && slug(e.project) === slug(name);

// "#job-search" means the existing "Job search"; anything new is kept as typed.
export const matchProject = (names, raw) => names.find((n) => slug(n) === slug(raw)) || String(raw || '').trim() || null;
