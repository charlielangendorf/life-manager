// Events copied from Google Calendar by the job in calendar-job/. They are
// only ever shown: kept apart from the planner's own items, so nothing here can
// edit them, sync them back or count them as things to do.
import { addDays, dateKey, pad, timeOf } from './utils.js';

export const CALENDAR_FILE = 'calendar.json';
export const ASK_FILE = 'calendar-ask.json'; // saving this one makes the job run
const KEY = 'lifeman.google.v1'; // the last copy, for when there's no connection

let doc = null;
let days = null; // 'YYYY-MM-DD' -> what's on that day
const listeners = new Set();
try { doc = JSON.parse(localStorage.getItem(KEY)); } catch { /* start without one */ }

export const onGoogle = (fn) => listeners.add(fn);
export const calendars = () => doc?.calendars || null;
export const assignments = () => doc?.due || null; // from Canvas: see canvas.js

export function setGoogle(next) {
  if (JSON.stringify(next) === JSON.stringify(doc)) return;
  doc = next;
  days = null;
  try {
    if (doc) localStorage.setItem(KEY, JSON.stringify(doc));
    else localStorage.removeItem(KEY);
  } catch { /* no room: it still shows until the page is closed */ }
  for (const fn of listeners) fn();
}

// Times are stored as exact moments and shown in this device's time zone.
export function localTime(stamp) {
  if (!stamp.includes('T')) return stamp;
  const d = new Date(stamp);
  return `${dateKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function index() {
  days = new Map();
  for (const x of doc?.events || []) {
    const date = localTime(x.start);
    const end = localTime(x.end);
    const first = date.slice(0, 10);
    let last = end.slice(0, 10);
    if (last > first && timeOf(end) === '00:00') last = addDays(last, -1); // ends as that day begins
    const cal = doc.calendars[x.in || 0] || {};
    // The same shape as the planner's own events, so they sort together.
    const e = {
      type: 'event', title: x.title, date, dueDate: last > first ? last : null, google: { at: x.start, end, where: x.where || '', cal },
    };
    for (let day = first; day <= last; day = addDays(day, 1)) {
      if (!days.has(day)) days.set(day, []);
      days.get(day).push({ e, day, start: first, ghost: false });
    }
  }
}

export function googleOn(day) {
  if (!days) index();
  return days.get(day) || [];
}

// How many times something with this name is on the same calendar.
export const googleTimes = (e) => (doc?.events || []).filter((x) => x.title === e.title && doc.calendars[x.in || 0] === e.google.cal).length;

// The next time each event matching `q` comes up, for search.
export function findGoogle(q, today) {
  if (!days) index();
  const found = new Map();
  for (const day of [...days.keys()].filter((d) => d >= today).sort()) {
    for (const { e } of days.get(day)) {
      if (!found.has(e.title) && `${e.title} ${e.google.where}`.toLowerCase().includes(q)) found.set(e.title, { e, day });
    }
  }
  return [...found.values()];
}
